import { NextRequest, NextResponse } from 'next/server'
import { ambassadorAdmin, dbMessage } from '@/lib/ambassador/server'

export const dynamic = 'force-dynamic'

const FLAG_LABEL: Record<string, string> = {
  shared_card: 'Paid with a card the ambassador has used',
  shared_address: 'Delivered to the ambassador’s address',
  velocity: 'Unusually many new customers in 24 hours',
}

/**
 * GET  /api/admin/ambassadors/review          held commissions awaiting a decision
 * POST /api/admin/ambassadors/review { entry_id, approve, note }
 * Admin or general manager only: this decides whether money is paid.
 */
export async function GET() {
  const ctx = await ambassadorAdmin()
  if (!ctx) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  if (!ctx.access.money) return NextResponse.json({ error: 'Only an admin or general manager can review commissions.' }, { status: 403 })
  const { data, error } = await ctx.svc.from('dd_commission_ledger')
    .select('id, kind, amount_cents, created_at, risk_flags, order_id, ambassador_id, ambassador:dd_ambassadors(name, email, city), order:dd_orders(short_code, total, delivery_city, created_at)')
    .eq('held', true).order('created_at').limit(200)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ items: data ?? [], flag_labels: FLAG_LABEL })
}

export async function POST(req: NextRequest) {
  const ctx = await ambassadorAdmin()
  if (!ctx) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  if (!ctx.access.money) return NextResponse.json({ error: 'Only an admin or general manager can review commissions.' }, { status: 403 })
  let body: Record<string, unknown>
  try { body = await req.json() } catch { return NextResponse.json({ error: 'Invalid request' }, { status: 400 }) }
  const { data, error } = await ctx.svc.rpc('dd_amb_review_hold', {
    p_entry: String(body.entry_id ?? ''), p_actor: ctx.adminId, p_approve: body.approve === true,
    p_note: typeof body.note === 'string' ? body.note.slice(0, 500) : null,
  })
  if (error) return NextResponse.json({ error: dbMessage(error) }, { status: 400 })
  return NextResponse.json({ ok: true, entry: data })
}
