import { NextRequest, NextResponse } from 'next/server'
import { checkRateLimit } from '@/lib/rate-limit'
import { validateApplication } from '@/lib/ambassador/core'
import { currentUser } from '@/lib/ambassador/server'
import { AGREEMENT_VERSION } from '@/lib/ambassador/agreement'

export const dynamic = 'force-dynamic'

/**
 * POST /api/ambassador/apply — submit (or, after a rejection, resubmit) an
 * ambassador application for the signed-in account. Guests must create an
 * account first: payouts need a person we can reach and verify.
 */
export async function POST(req: NextRequest) {
  const ctx = await currentUser()
  if (!ctx) return NextResponse.json({ error: 'Please sign in to apply.' }, { status: 401 })
  const { svc, user } = ctx

  const { allowed } = await checkRateLimit(`amb-apply:${user.id}`, 5, 3600_000)
  if (!allowed) return NextResponse.json({ error: 'Too many attempts. Please try again later.' }, { status: 429 })

  let body: Record<string, unknown>
  try { body = await req.json() } catch { return NextResponse.json({ error: 'Invalid request' }, { status: 400 }) }
  const v = validateApplication(body)
  if (!v.ok) return NextResponse.json({ error: v.error, field: v.field }, { status: 400 })
  if (body.agreement_version !== AGREEMENT_VERSION) {
    return NextResponse.json({ error: 'Please read and accept the ambassador agreement.', field: 'agreement' }, { status: 400 })
  }

  const { data: existing } = await svc
    .from('dd_ambassadors')
    .select('id, status')
    .eq('user_id', user.id)
    .maybeSingle()

  if (existing && existing.status !== 'rejected') {
    return NextResponse.json({ error: 'You have already applied.', status: existing.status }, { status: 409 })
  }

  const now = new Date().toISOString()
  const fields = {
    ...v.value, status: 'pending', status_reason: null, applied_at: now, updated_at: now,
    agreement_version: AGREEMENT_VERSION, agreement_accepted_at: now,
  }
  const { data, error } = existing
    ? await svc.from('dd_ambassadors').update(fields).eq('id', existing.id).eq('status', 'rejected').select('id, status').single()
    : await svc.from('dd_ambassadors').insert({ ...fields, user_id: user.id }).select('id, status').single()

  if (error || !data) {
    if (error?.code === '23505') return NextResponse.json({ error: 'You have already applied.' }, { status: 409 })
    console.error('[ambassador] apply failed', error?.message)
    return NextResponse.json({ error: 'Could not submit your application. Please try again.' }, { status: 500 })
  }

  await svc.rpc('dd_amb_audit', {
    p_actor: user.id, p_ambassador: data.id, p_action: existing ? 'reapplied' : 'applied', p_details: { city: v.value.city, agreement_version: AGREEMENT_VERSION },
  })
  return NextResponse.json({ ok: true, status: data.status })
}
