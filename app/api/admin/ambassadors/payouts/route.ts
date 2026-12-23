import { NextRequest, NextResponse } from 'next/server'
import { getPayoutProvider, isPayoutMethod } from '@/lib/ambassador/payouts'
import { ambassadorAdmin, dbMessage } from '@/lib/ambassador/server'

export const dynamic = 'force-dynamic'

/**
 * GET — who is owed money, payouts awaiting payment, and recent payouts.
 * Admin or general manager.
 */
export async function GET() {
  const ctx = await ambassadorAdmin()
  if (!ctx) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  if (!ctx.access.money) return NextResponse.json({ error: 'Only an admin or general manager can see payouts.' }, { status: 403 })
  const { svc } = ctx

  const [{ data: payable }, minCents] = await Promise.all([svc.rpc('dd_amb_payable_detail'), minPayoutCents(svc)])
  const ids = (payable ?? []).map((p: { ambassador_id: string }) => p.ambassador_id)
  const { data: people } = ids.length
    ? await svc.from('dd_ambassadors').select('id, name, email, status, payout_method, payout_details, agreement_accepted_at, user:dd_users!dd_ambassadors_user_id_fkey(w9_submitted_at)').in('id', ids)
    : { data: [] }
  // Whether a W-9 is on file (never the form itself) and the agreement is
  // accepted: dd_amb_create_payout refuses without both.
  const byId = new Map((people ?? []).map((p) => {
    const { user, ...rest } = p as typeof p & { user: { w9_submitted_at: string | null } | null }
    return [p.id, { ...rest, w9_on_file: !!user?.w9_submitted_at, agreement_accepted: !!p.agreement_accepted_at }]
  }))

  const [open, recent] = await Promise.all([
    svc.from('dd_ambassador_payouts').select('*, ambassador:dd_ambassadors(name, email, payout_method, payout_details)').eq('status', 'approved').order('created_at'),
    svc.from('dd_ambassador_payouts').select('*, ambassador:dd_ambassadors(name)').neq('status', 'approved').order('created_at', { ascending: false }).limit(50),
  ])

  return NextResponse.json({
    payable: (payable ?? []).map((p: { ambassador_id: string }) => ({ ...p, ambassador: byId.get(p.ambassador_id) ?? null })),
    open: open.data ?? [],
    recent: recent.data ?? [],
    min_payout_cents: minCents,
  })
}

async function minPayoutCents(svc: NonNullable<Awaited<ReturnType<typeof ambassadorAdmin>>>['svc']): Promise<number> {
  const { data } = await svc.from('dd_platform_settings').select('value').eq('key', 'ambassador_min_payout_cents').maybeSingle()
  return data?.value && /^\d{1,9}$/.test(data.value) ? Number(data.value) : 2500
}

/**
 * POST
 *   { action: 'create', ambassador_id, method, notes?, idempotency_key }
 *       Locks every available commission into one payout. Nothing is sent:
 *       the admin pays outside DonutDash, then records it with mark_paid.
 *       Below the minimum payout this is refused unless { force: true }.
 *   { action: 'bulk_create', method, batch_key }
 *       One payout for every eligible ambassador at or above the minimum.
 *   { action: 'mark_paid', payout_id, reference }
 *   { action: 'cancel', payout_id, reason }
 */
export async function POST(req: NextRequest) {
  const ctx = await ambassadorAdmin()
  if (!ctx) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  if (!ctx.access.money) return NextResponse.json({ error: 'Only an admin or general manager can manage payouts.' }, { status: 403 })
  const { svc, adminId } = ctx
  let body: Record<string, unknown>
  try { body = await req.json() } catch { return NextResponse.json({ error: 'Invalid request' }, { status: 400 }) }

  if (body.action === 'create') {
    const method = isPayoutMethod(body.method) ? body.method : 'manual'
    const provider = getPayoutProvider(method)
    if (!provider.isManual) {
      const r = await provider.send({ payoutId: '', ambassadorId: String(body.ambassador_id), amountCents: 0, destination: null })
      if (r.kind === 'refused') return NextResponse.json({ error: r.reason }, { status: 400 })
    }
    const key = String(body.idempotency_key ?? '').slice(0, 100)
    if (key.length < 8) return NextResponse.json({ error: 'Missing idempotency key' }, { status: 400 })
    if (body.force !== true) {
      const [{ data: rows }, min] = await Promise.all([svc.rpc('dd_amb_payable_detail'), minPayoutCents(svc)])
      const row = (rows ?? []).find((r: { ambassador_id: string }) => r.ambassador_id === String(body.ambassador_id ?? ''))
      if (row && Number(row.available_cents) < min) {
        return NextResponse.json({ error: `Below the $${(min / 100).toFixed(2)} minimum payout. Pay anyway?`, below_minimum: true }, { status: 409 })
      }
    }
    const { data, error } = await svc.rpc('dd_amb_create_payout', {
      p_ambassador: String(body.ambassador_id ?? ''), p_actor: adminId, p_key: key, p_method: method,
      p_notes: typeof body.notes === 'string' ? body.notes.slice(0, 2000) : null,
    })
    if (error) return NextResponse.json({ error: dbMessage(error, 'Could not create the payout') }, { status: 400 })
    return NextResponse.json({ ok: true, payout: data })
  }

  if (body.action === 'bulk_create') {
    const method = isPayoutMethod(body.method) && body.method !== 'stripe_connect' ? body.method : 'manual'
    const batch = String(body.batch_key ?? '').slice(0, 60)
    if (batch.length < 8) return NextResponse.json({ error: 'Missing batch key' }, { status: 400 })
    const { data: rows } = await svc.rpc('dd_amb_payable_detail')
    const due = (rows ?? []).filter((r: { eligible: boolean; meets_minimum: boolean }) => r.eligible && r.meets_minimum)
    const created: string[] = []
    const failed: { ambassador_id: string; error: string }[] = []
    for (const r of due as { ambassador_id: string }[]) {
      const { data, error } = await svc.rpc('dd_amb_create_payout', {
        p_ambassador: r.ambassador_id, p_actor: adminId, p_key: `bulk:${batch}:${r.ambassador_id}`, p_method: method, p_notes: `Batch ${batch}`,
      })
      if (error) failed.push({ ambassador_id: r.ambassador_id, error: dbMessage(error) })
      else created.push((data as { id: string }).id)
    }
    return NextResponse.json({ ok: true, created: created.length, failed })
  }

  if (body.action === 'mark_paid') {
    const reference = String(body.reference ?? '').trim().slice(0, 200)
    if (!reference) return NextResponse.json({ error: 'Enter the payment reference (transaction id, check number…).' }, { status: 400 })
    const { data, error } = await svc.rpc('dd_amb_mark_payout_paid', { p_payout: String(body.payout_id ?? ''), p_actor: adminId, p_reference: reference })
    if (error) return NextResponse.json({ error: dbMessage(error, 'Could not record the payout') }, { status: 400 })
    return NextResponse.json({ ok: true, payout: data })
  }

  if (body.action === 'cancel') {
    const { data, error } = await svc.rpc('dd_amb_cancel_payout', {
      p_payout: String(body.payout_id ?? ''), p_actor: adminId, p_reason: String(body.reason ?? '').slice(0, 500),
    })
    if (error) return NextResponse.json({ error: dbMessage(error, 'Could not cancel the payout') }, { status: 400 })
    return NextResponse.json({ ok: true, payout: data })
  }

  return NextResponse.json({ error: 'Unknown action' }, { status: 400 })
}
