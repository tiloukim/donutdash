import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { canAccessAdminPortal } from '@/lib/admin-auth'
import { BASE_DELIVERY_PAY, PER_MILE_PAY, resolveCommissionRate, SHOP_PAYABLE_ORDER_FILTER } from '@/lib/constants'
import { fetchAllRows } from '@/lib/supabase/fetch-all'
import { DEFAULT_TIMEZONE, zonedMidnightUtc, zonedParts } from '@/lib/timezone'

export async function GET(req: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const svc = createServiceClient()
  const { data: ddUser } = await svc.from('dd_users').select('*').eq('auth_id', user.id).single()
  if (!ddUser || !canAccessAdminPortal(ddUser.role)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })

  const { searchParams } = new URL(req.url)
  const period = searchParams.get('period') || 'week' // week, month, all

  // Calculate date range — Sunday / the 1st at midnight Central (the
  // server runs in UTC).
  const z = zonedParts(new Date(), DEFAULT_TIMEZONE)
  let startDate: string | null = null
  if (period === 'week') {
    startDate = zonedMidnightUtc(z.year, z.month, z.day - z.weekday, DEFAULT_TIMEZONE).toISOString()
  } else if (period === 'month') {
    startDate = zonedMidnightUtc(z.year, z.month, 1, DEFAULT_TIMEZONE).toISOString()
  }

  // Fetch delivered orders with shop info. Filter to delivery + pickup
  // only — POS walk-ins don't have a platform commission (shop keeps
  // 100%) and shouldn't appear in shop payout calculations. Paged: the
  // "all" period passes 1,000 rows.
  /* eslint-disable @typescript-eslint/no-explicit-any */
  const orders = await fetchAllRows<any>((a, b) => {
    let q = svc.from('dd_orders')
      .select('id, subtotal, delivery_fee, service_fee, tip, total, commission_pct, refund_amount, shop_id, created_at, shop:dd_shops!shop_id(id, name)')
      .or(SHOP_PAYABLE_ORDER_FILTER)
      .in('order_type', ['delivery', 'pickup'])
    if (startDate) q = q.gte('created_at', startDate)
    return q.order('id').range(a, b)
  })

  // Fetch completed deliveries with driver info
  const deliveries = await fetchAllRows<any>((a, b) => {
    let q = svc.from('dd_deliveries')
      .select('id, order_id, driver_id, driver_earnings, base_pay, distance_miles, delivered_at, driver:dd_users!driver_id(id, name, phone, email)')
      .eq('status', 'delivered')
    if (startDate) q = q.gte('delivered_at', startDate)
    return q.order('id').range(a, b)
  })
  /* eslint-enable @typescript-eslint/no-explicit-any */
  const ordersById = new Map(orders.map(o => [o.id, o]))

  // Aggregate shop payouts. Refunds are applied proportionally: if R/T
  // of the order was refunded, the shop's effective subtotal drops by
  // the same ratio (the refund is shared across all line items rather
  // than coming entirely out of platform commission or shop).
  const shopMap = new Map<string, { name: string; orders: number; subtotal: number; commission: number; payout: number }>()
  for (const order of orders || []) {
    const shopId = order.shop_id
    const shopName = (order.shop as any)?.name || 'Unknown Shop'
    const subtotal = Number(order.subtotal || 0)
    const total = Number(order.total || 0)
    const refund = Number(order.refund_amount || 0)
    const refundRatio = refund > 0 && total > 0 ? Math.min(refund / total, 1) : 0
    const effSub = Math.max(0, subtotal * (1 - refundRatio))
    const existing = shopMap.get(shopId) || { name: shopName, orders: 0, subtotal: 0, commission: 0, payout: 0 }
    existing.orders += 1
    existing.subtotal += effSub
    const commission = effSub * resolveCommissionRate(order)
    existing.commission += commission
    existing.payout += effSub - commission
    shopMap.set(shopId, existing)
  }

  // Aggregate driver payouts (same calculation as driver earnings API)
  const driverMap = new Map<string, { name: string; phone: string; email: string; deliveries: number; earnings: number; tips: number; basePay: number }>()
  for (const del of deliveries || []) {
    const driverId = del.driver_id
    if (!driverId) continue
    const driver = del.driver as any
    const existing = driverMap.get(driverId) || { name: driver?.name || 'Unknown', phone: driver?.phone || '', email: driver?.email || '', deliveries: 0, earnings: 0, tips: 0, basePay: 0 }
    existing.deliveries += 1
    // Trust stored earnings; only recompute when missing (one-way + current constants).
    const order = ordersById.get(del.order_id)
    const tip = Number(order?.tip || 0)
    const stored = Number(del.driver_earnings) || 0
    const basePay = Number(del.base_pay) || BASE_DELIVERY_PAY
    const distanceMiles = Number(del.distance_miles) || 0
    const actualEarnings = stored > 0
      ? stored
      : Math.round((basePay + distanceMiles * PER_MILE_PAY + tip) * 100) / 100
    existing.earnings += actualEarnings
    existing.basePay += basePay
    existing.tips += tip
    driverMap.set(driverId, existing)
  }

  const shopPayouts = Array.from(shopMap.entries()).map(([id, data]) => ({ id, ...data }))
    .sort((a, b) => b.payout - a.payout)

  const driverPayouts = Array.from(driverMap.entries()).map(([id, data]) => ({ id, ...data }))
    .sort((a, b) => b.earnings - a.earnings)

  const totalShopPayouts = shopPayouts.reduce((sum, s) => sum + s.payout, 0)
  const totalDriverPayouts = driverPayouts.reduce((sum, d) => sum + d.earnings, 0)
  const totalRevenue = (orders || []).reduce((sum, o) => sum + Number(o.total || 0), 0)
  const totalCommissions = shopPayouts.reduce((sum, s) => sum + s.commission, 0)
  const totalServiceFees = (orders || []).reduce((sum, o) => sum + Number(o.service_fee || 0), 0)
  const totalDeliveryFees = (orders || []).reduce((sum, o) => sum + Number(o.delivery_fee || 0), 0)
  const platformProfit = totalCommissions + totalServiceFees + totalDeliveryFees - totalDriverPayouts

  return NextResponse.json({
    period,
    startDate,
    summary: {
      totalRevenue,
      totalShopPayouts,
      totalDriverPayouts,
      totalCommissions,
      totalServiceFees,
      totalDeliveryFees,
      platformProfit,
      totalOrders: (orders || []).length,
    },
    shopPayouts,
    driverPayouts,
  })
}
