import { NextRequest, NextResponse } from 'next/server'
import { ambassadorAdmin } from '@/lib/ambassador/server'

export const dynamic = 'force-dynamic'

/**
 * GET /api/admin/ambassadors/overview?days=30 — program KPIs, top
 * ambassadors, campaigns, channels and the weekly trend. Money figures are
 * left out for managers without money access.
 */
export async function GET(req: NextRequest) {
  const ctx = await ambassadorAdmin()
  if (!ctx) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  const days = Math.min(365, Math.max(1, Number(req.nextUrl.searchParams.get('days')) || 30))
  const from = new Date(Date.now() - days * 86400_000).toISOString()
  const [overview, channels] = await Promise.all([
    ctx.svc.rpc('dd_amb_program_overview', { p_from: from, p_to: new Date(Date.now() + 60_000).toISOString() }),
    ctx.svc.rpc('dd_amb_channels', { p_ambassador: null }),
  ])
  if (overview.error) return NextResponse.json({ error: overview.error.message }, { status: 500 })
  const o = overview.data as Record<string, unknown>
  if (!ctx.access.money) {
    for (const k of ['earned_cents', 'paid_cents', 'owed_cents', 'held_cents', 'cost_per_new_customer_cents']) delete o[k]
  }
  return NextResponse.json({ days, overview: o, channels: channels.data ?? [], money: ctx.access.money })
}
