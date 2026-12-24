import { NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { resolveCommissionRate, SHOP_COMMISSION_RATE } from '@/lib/constants'
import { resolveOwnerShop as getActiveShop } from '@/lib/shop-auth'
import { fetchAllRows } from '@/lib/supabase/fetch-all'
import { timeZoneForState, zonedMidnightUtc, zonedParts } from '@/lib/timezone'

export async function GET() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const svc = createServiceClient()
  const { data: ddUser } = await svc.from('dd_users').select('*').eq('auth_id', user.id).single()
  if (!ddUser || (ddUser.role !== 'shop_owner' && ddUser.role !== 'admin')) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })

  const shop = await getActiveShop(svc, ddUser.id)
  if (!shop) return NextResponse.json({ error: 'No shop found' }, { status: 404 })

  const shopCommissionPct = shop.commission_pct ?? SHOP_COMMISSION_RATE * 100

  // Date boundaries — midnight in the SHOP's timezone. The server runs in
  // UTC, where setHours(0) would start "today" at 6pm the evening before.
  const tz: string = shop.timezone || timeZoneForState(shop.state)
  const z = zonedParts(new Date(), tz)
  const todayStart = zonedMidnightUtc(z.year, z.month, z.day, tz)
  const weekStart = zonedMidnightUtc(z.year, z.month, z.day - z.weekday, tz) // Sunday start
  const monthStart = zonedMidnightUtc(z.year, z.month, 1, tz)

  // Dashboard stats reflect the DonutDash delivery/pickup business only.
  // POS walk-in sales (order_type='pos_walkin') don't go through the
  // platform's payment split — the shop keeps 100% — so they shouldn't
  // be included in commission calculations or recent-order timelines.
  // Walk-in totals live on the POS device's "Today's Sales" view and in
  // /api/shop/bookkeeping (which is the authoritative all-sales view).
  type Row = { id: string; total: number; subtotal: number; status: string; created_at: string; commission_pct: number | null; refund_amount: number | null }
  let orders: Row[]
  try {
    orders = await fetchAllRows<Row>((a, b) => svc
      .from('dd_orders')
      .select('id, total, subtotal, status, created_at, commission_pct, refund_amount')
      .eq('shop_id', shop.id)
      .in('order_type', ['delivery', 'pickup'])
      .order('id')
      .range(a, b))
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 })
  }


  // Net of refunds, shared proportionally across the order — the same
  // treatment as /api/shop/earnings, so the dashboard and the earnings page
  // agree on what the shop made.
  const keepShare = (o: Row) => {
    const t = Number(o.total || 0), r = Number(o.refund_amount || 0)
    return r > 0 && t > 0 ? Math.max(0, 1 - Math.min(r / t, 1)) : 1
  }
  function calcPeriod(filtered: typeof orders) {
    const active = filtered.filter(o => o.status !== 'cancelled')
    const totalSales = active.reduce((s, o) => s + Math.max(0, Number(o.total || 0) - Number(o.refund_amount || 0)), 0)
    // Commission applies to food subtotal only, at each order's frozen rate.
    const effSub = (o: Row) => Number(o.subtotal || 0) * keepShare(o)
    const commission = active.reduce((s, o) => s + effSub(o) * resolveCommissionRate(o), 0)
    const subtotalSum = active.reduce((s, o) => s + effSub(o), 0)
    return {
      orderCount: filtered.length,
      totalSales,
      commission,
      shopEarnings: subtotalSum - commission,
    }
  }

  const todayOrders = orders.filter(o => new Date(o.created_at) >= todayStart)
  const weekOrders = orders.filter(o => new Date(o.created_at) >= weekStart)
  const monthOrders = orders.filter(o => new Date(o.created_at) >= monthStart)

  const pendingOrders = orders.filter(o => o.status === 'pending').length

  const { data: recentOrders } = await svc
    .from('dd_orders')
    .select('*, dd_order_items(*), customer:dd_users!customer_id(name, email)')
    .eq('shop_id', shop.id)
    .in('order_type', ['delivery', 'pickup'])
    .order('created_at', { ascending: false })
    .limit(10)

  return NextResponse.json({
    commissionPct: shopCommissionPct,
    // Legacy fields for backwards compat
    todayOrders: todayOrders.length,
    todayRevenue: todayOrders.filter(o => o.status !== 'cancelled').reduce((s, o) => s + Math.max(0, Number(o.total || 0) - Number(o.refund_amount || 0)), 0),
    pendingOrders,
    totalOrders: orders.length,
    // Period breakdowns
    today: calcPeriod(todayOrders),
    thisWeek: calcPeriod(weekOrders),
    thisMonth: calcPeriod(monthOrders),
    allTime: calcPeriod(orders),
    recentOrders: (recentOrders || []).map(o => ({ ...o, items: o.dd_order_items })),
  })
}
