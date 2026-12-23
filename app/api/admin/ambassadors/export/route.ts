import { NextRequest, NextResponse } from 'next/server'
import { toCsv } from '@/lib/ambassador/core'
import { ambassadorAdmin } from '@/lib/ambassador/server'

export const dynamic = 'force-dynamic'

const MAX_ROWS = 20000

// Form 1099-NEC reporting threshold for payments made in a calendar year.
// $600 through 2025; raised to $2,000 for payments made from 2026 on.
// Confirm with your accountant — this only flags rows in the report.
const NEC_THRESHOLD_CENTS = (year: number) => (year >= 2026 ? 200_000 : 60_000)

/**
 * GET /api/admin/ambassadors/export?type=earnings|payouts&from=YYYY-MM-DD&to=YYYY-MM-DD
 * GET /api/admin/ambassadors/export?type=1099&year=YYYY
 * GET /api/admin/ambassadors/export?type=sheet — open (unpaid) payouts with
 *     who to pay, how and where, for paying them by hand or bulk upload.
 * CSV download. The 1099 report totals what was actually paid to each
 * ambassador in the calendar year, with their W-9 status (never the tax ID:
 * file 1099s from /admin/tax or your tax software). Amounts are in dollars with cents (and in cents, for
 * spreadsheets that should not round). Admin or general manager.
 */
export async function GET(req: NextRequest) {
  const ctx = await ambassadorAdmin()
  if (!ctx) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  if (!ctx.access.money) return NextResponse.json({ error: 'Only an admin or general manager can export earnings.' }, { status: 403 })
  const sp = req.nextUrl.searchParams
  const rawType = sp.get('type')
  const type = rawType === 'payouts' || rawType === '1099' || rawType === 'sheet' ? rawType : 'earnings'
  const year = /^\d{4}$/.test(sp.get('year') ?? '') ? Number(sp.get('year')) : new Date().getFullYear() - 1
  const from = /^\d{4}-\d{2}-\d{2}$/.test(sp.get('from') ?? '') ? `${sp.get('from')}T00:00:00-06:00` : null
  const to = /^\d{4}-\d{2}-\d{2}$/.test(sp.get('to') ?? '') ? `${sp.get('to')}T23:59:59.999-06:00` : null

  let csv: string
  if (type === 'earnings') {
    let q = ctx.svc.from('dd_commission_ledger')
      .select('id, created_at, available_at, kind, amount_cents, status, description, order_id, shop_id, payout_id, reversed_at, reversal_reason, ambassador:dd_ambassadors(name, email)')
      .order('created_at').limit(MAX_ROWS)
    if (from) q = q.gte('created_at', from)
    if (to) q = q.lte('created_at', to)
    const { data, error } = await q
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    csv = toCsv(
      ['entry_id', 'created_at', 'available_at', 'ambassador', 'ambassador_email', 'kind', 'status', 'amount_usd', 'amount_cents', 'description', 'order_id', 'shop_id', 'payout_id', 'reversed_at', 'reversal_reason'],
      (data ?? []).map((r) => {
        const a = r.ambassador as unknown as { name: string; email: string } | null
        return [r.id, r.created_at, r.available_at, a?.name, a?.email, r.kind, r.status, (Number(r.amount_cents) / 100).toFixed(2), Number(r.amount_cents), r.description, r.order_id, r.shop_id, r.payout_id, r.reversed_at, r.reversal_reason]
      }))
  } else if (type === 'sheet') {
    const { data, error } = await ctx.svc.from('dd_ambassador_payouts')
      .select('id, created_at, method, amount_cents, entry_count, ambassador:dd_ambassadors(name, email, payout_method, payout_details)')
      .eq('status', 'approved').order('created_at').limit(MAX_ROWS)
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    csv = toCsv(
      ['payout_id', 'created_at', 'ambassador', 'email', 'method', 'send_to', 'amount_usd', 'amount_cents', 'entries', 'note'],
      (data ?? []).map((r) => {
        const a = r.ambassador as unknown as { name: string; email: string; payout_method: string | null; payout_details: string | null } | null
        return [r.id, r.created_at, a?.name, a?.email, r.method, a?.payout_details, (Number(r.amount_cents) / 100).toFixed(2), Number(r.amount_cents), r.entry_count,
          `DonutDash ambassador payout ${r.id.slice(0, 8)}`]
      }))
  } else if (type === '1099') {
    const { data, error } = await ctx.svc.from('dd_ambassador_payouts')
      .select('ambassador_id, amount_cents, ambassador:dd_ambassadors(name, email, user:dd_users!dd_ambassadors_user_id_fkey(w9_legal_name, w9_business_name, w9_address, w9_city, w9_state, w9_zip, w9_tax_id_type, w9_submitted_at))')
      .eq('status', 'paid')
      .gte('paid_at', `${year}-01-01T00:00:00-06:00`)
      .lt('paid_at', `${year + 1}-01-01T00:00:00-06:00`)
      .limit(MAX_ROWS)
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    type W9 = { w9_legal_name: string | null; w9_business_name: string | null; w9_address: string | null; w9_city: string | null; w9_state: string | null; w9_zip: string | null; w9_tax_id_type: string | null; w9_submitted_at: string | null }
    const totals = new Map<string, { cents: number; count: number; a: { name: string; email: string; user: W9 | null } | null }>()
    for (const r of data ?? []) {
      const t = totals.get(r.ambassador_id) ?? { cents: 0, count: 0, a: r.ambassador as unknown as { name: string; email: string; user: W9 | null } | null }
      t.cents += Number(r.amount_cents); t.count += 1
      totals.set(r.ambassador_id, t)
    }
    const threshold = NEC_THRESHOLD_CENTS(year)
    csv = toCsv(
      ['ambassador_id', 'name', 'email', 'w9_legal_name', 'w9_business_name', 'w9_address', 'w9_city', 'w9_state', 'w9_zip', 'tax_id_type', 'w9_status', 'payouts', 'total_paid_usd', 'total_paid_cents', `over_${(threshold / 100).toFixed(0)}_threshold`],
      [...totals.entries()].sort((x, y) => y[1].cents - x[1].cents).map(([id, t]) => {
        const u = t.a?.user ?? null
        return [id, t.a?.name ?? '(account deleted — see /admin/tax archive)', t.a?.email, u?.w9_legal_name, u?.w9_business_name, u?.w9_address, u?.w9_city, u?.w9_state, u?.w9_zip, u?.w9_tax_id_type,
          u?.w9_submitted_at ? 'ON FILE' : 'MISSING', t.count, (t.cents / 100).toFixed(2), t.cents, t.cents >= threshold ? 'YES' : 'NO']
      }))
  } else {
    let q = ctx.svc.from('dd_ambassador_payouts')
      .select('id, created_at, paid_at, cancelled_at, status, method, reference, amount_cents, entry_count, notes, ambassador:dd_ambassadors(name, email)')
      .order('created_at').limit(MAX_ROWS)
    if (from) q = q.gte('created_at', from)
    if (to) q = q.lte('created_at', to)
    const { data, error } = await q
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    csv = toCsv(
      ['payout_id', 'created_at', 'paid_at', 'cancelled_at', 'ambassador', 'ambassador_email', 'status', 'method', 'reference', 'amount_usd', 'amount_cents', 'entries', 'notes'],
      (data ?? []).map((r) => {
        const a = r.ambassador as unknown as { name: string; email: string } | null
        return [r.id, r.created_at, r.paid_at, r.cancelled_at, a?.name, a?.email, r.status, r.method, r.reference, (Number(r.amount_cents) / 100).toFixed(2), Number(r.amount_cents), r.entry_count, r.notes]
      }))
  }

  await ctx.svc.rpc('dd_amb_audit', { p_actor: ctx.adminId, p_ambassador: null, p_action: 'export', p_details: { type, from: sp.get('from'), to: sp.get('to'), year: type === '1099' ? year : undefined } })
  const name = type === '1099' ? `ambassador-1099-${year}.csv` : type === 'sheet' ? `ambassador-payout-sheet-${new Date().toISOString().slice(0, 10)}.csv` : `ambassador-${type}-${new Date().toISOString().slice(0, 10)}.csv`
  return new NextResponse(csv, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${name}"`,
      'Cache-Control': 'no-store',
    },
  })
}
