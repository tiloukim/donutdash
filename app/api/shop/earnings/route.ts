import { NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { resolveCommissionRate } from '@/lib/constants'
import { resolveOwnerShop as getActiveShop } from '@/lib/shop-auth'
import { fetchAllRows } from '@/lib/supabase/fetch-all'
import { timeZoneForState, zonedMidnightUtc, zonedParts } from '@/lib/timezone'

export async function GET() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const svc = createServiceClient()
  const { data: ddUser } = await svc.from('dd_users').select('*').eq('auth_id', user.id).single()
  if (!ddUser || (ddUser.role !== 'shop_owner' && ddUser.role !== 'admin'))
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })

  const shop = await getActiveShop(svc, ddUser.id)
  if (!shop) return NextResponse.json({ error: 'No shop' }, { status: 404 })

  const now = new Date()

  // Day/week/month boundaries are midnight in the SHOP's timezone. The
  // server runs in UTC, where "today" would start at 6pm the day before.
  const tz: string = shop.timezone || timeZoneForState(shop.state)
  const z = zonedParts(now, tz)
  const todayStart = zonedMidnightUtc(z.year, z.month, z.day, tz).toISOString()
  const weekStartStr = zonedMidnightUtc(z.year, z.month, z.day - z.weekday, tz).toISOString() // Sunday
  const monthStart = zonedMidnightUtc(z.year, z.month, 1, tz).toISOString()

  // Fetch window covers this month even on the 31st (30 days back would
  // miss the 1st) and the last 4 weeks.
  const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000).toISOString()
  const fetchFrom = monthStart < thirtyDaysAgo ? monthStart : thirtyDaysAgo

  // Fetch all non-cancelled delivery+pickup orders from last 30 days.
  // POS walk-ins (order_type='pos_walkin') don't pass through platform
  // commission — shop already kept 100% at the register — so they
  // belong in /api/shop/bookkeeping (all-sales view) but NOT here
  // (this view drives the "platform owes you X" payout estimate).
  type Row = { id: string; created_at: string; status: string; subtotal: number | null; total: number | null; commission_pct: number | null; refund_amount: number | null; dd_order_items: { id: string }[] | null }
  let allOrders: Row[]
  try {
    allOrders = await fetchAllRows<Row>((a, b) => svc
      .from('dd_orders')
      .select('id, created_at, status, subtotal, total, commission_pct, refund_amount, dd_order_items(id)')
      .eq('shop_id', shop.id)
      .neq('status', 'cancelled')
      .in('order_type', ['delivery', 'pickup'])
      .gte('created_at', fetchFrom)
      .order('created_at', { ascending: false })
      .order('id')
      .range(a, b))
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 })
  }

  // Effective subtotal after partial refunds (disputes, etc.). The refund is
  // applied proportionally — if the customer was refunded R out of total T,
  // we treat the shop's effective subtotal as subtotal × (1 - R/T). This
  // mirrors the refund being shared across all line items.
  const effectiveSubtotal = (o: { subtotal: number | null; total: number | null; refund_amount?: number | null }) => {
    const subtotal = Number(o.subtotal || 0)
    const total = Number(o.total || 0)
    const refund = Number(o.refund_amount || 0)
    if (refund <= 0 || total <= 0) return subtotal
    const refundRatio = Math.min(refund / total, 1)
    return Math.max(0, subtotal * (1 - refundRatio))
  }

  // Helpers
  const sumSubtotals = (list: typeof allOrders) =>
    list.reduce((sum, o) => sum + effectiveSubtotal(o), 0)
  // Per-order earnings = effective subtotal × (1 - that order's commission rate).
  // Summing these respects historical rates frozen on each order.
  const sumEarnings = (list: typeof allOrders) =>
    list.reduce((sum, o) => sum + effectiveSubtotal(o) * (1 - resolveCommissionRate(o)), 0)

  // Today
  const todayOrders = allOrders.filter(o => o.created_at >= todayStart)
  const todaySales = sumSubtotals(todayOrders)

  // This week
  const weekOrders = allOrders.filter(o => o.created_at >= weekStartStr)
  const weekSales = sumSubtotals(weekOrders)

  // This month
  const monthOrders = allOrders.filter(o => o.created_at >= monthStart)
  const monthSales = sumSubtotals(monthOrders)

  // Recent orders (last 30, with item count)
  const recentOrders = allOrders.slice(0, 30).map(o => {
    const subtotal = Number(o.subtotal || 0)
    const refund = Number(o.refund_amount || 0)
    const effSub = effectiveSubtotal(o)
    const rate = resolveCommissionRate(o)
    const fee = Math.round(effSub * rate * 100) / 100
    const earnings = Math.round((effSub - fee) * 100) / 100
    return {
      id: o.id,
      created_at: o.created_at,
      status: o.status,
      subtotal,
      refund_amount: refund,
      fee,
      earnings,
      commission_pct: Math.round(rate * 10000) / 100,
      item_count: Array.isArray(o.dd_order_items) ? o.dd_order_items.length : 0,
    }
  })

  // Weekly totals (last 4 weeks)
  const weeklyTotals: { weekLabel: string; total: number; earnings: number }[] = []
  for (let w = 3; w >= 0; w--) {
    const wStart = new Date(now.getTime() - (w + 1) * 7 * 24 * 60 * 60 * 1000)
    const wEnd = new Date(now.getTime() - w * 7 * 24 * 60 * 60 * 1000)
    const wStartStr = wStart.toISOString()
    const wEndStr = wEnd.toISOString()
    const weekOrdersFiltered = allOrders.filter(o => o.created_at >= wStartStr && o.created_at < wEndStr)
    const total = sumSubtotals(weekOrdersFiltered)
    const earnings = Math.round(sumEarnings(weekOrdersFiltered) * 100) / 100
    const ws = zonedParts(wStart, tz)
    const label = `${ws.month}/${ws.day}`
    weeklyTotals.push({ weekLabel: label, total: Math.round(total * 100) / 100, earnings })
  }

  // Next payout estimate (pending/delivered orders not yet in a completed payout cycle)
  const pendingPayoutOrders = allOrders.filter(o =>
    ['confirmed', 'preparing', 'ready_for_pickup', 'delivered', 'completed'].includes(o.status)
  )
  const nextPayout = Math.round(sumEarnings(pendingPayoutOrders) * 100) / 100

  return NextResponse.json({
    today: {
      sales: Math.round(todaySales * 100) / 100,
      earnings: Math.round(sumEarnings(todayOrders) * 100) / 100,
      orderCount: todayOrders.length,
    },
    thisWeek: {
      sales: Math.round(weekSales * 100) / 100,
      earnings: Math.round(sumEarnings(weekOrders) * 100) / 100,
      orderCount: weekOrders.length,
    },
    thisMonth: {
      sales: Math.round(monthSales * 100) / 100,
      earnings: Math.round(sumEarnings(monthOrders) * 100) / 100,
      orderCount: monthOrders.length,
    },
    nextPayout,
    recentOrders,
    weeklyTotals,
  })
}
