import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { resolveCommissionRate, SHOP_PAYABLE_ORDER_FILTER } from '@/lib/constants'
import { resolveOwnerShop as getActiveShop } from '@/lib/shop-auth'
import { fetchAllRows } from '@/lib/supabase/fetch-all'
import { timeZoneForState, zonedParts, zonedYearRange } from '@/lib/timezone'

export async function GET(req: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const svc = createServiceClient()
  const { data: ddUser } = await svc.from('dd_users').select('id, name, email, role').eq('auth_id', user.id).single()
  if (!ddUser || (ddUser.role !== 'shop_owner' && ddUser.role !== 'admin')) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })

  const shop = await getActiveShop(svc, ddUser.id)
  if (!shop) return NextResponse.json({ error: 'No shop found' }, { status: 404 })

  const { searchParams } = new URL(req.url)
  const year = parseInt(searchParams.get('year') || new Date().getFullYear().toString())

  const tz: string = shop.timezone || timeZoneForState(shop.state)
  const yr = zonedYearRange(year, tz)

  // Every completed DonutDash order for this shop in the year — the same
  // "completed" rule payouts use, so customer-pickup orders (which finish
  // at picked_up, never delivered) are counted. Paged: one select stops
  // at 1,000 rows. Walk-ins never pass through the platform, so they are
  // not part of the platform's 1099.
  type Row = { id: string; total: number; subtotal: number; status: string; created_at: string; commission_pct: number | null; refund_amount: number | null }
  let allOrders: Row[]
  try {
    allOrders = await fetchAllRows<Row>((a, b) => svc.from('dd_orders')
      .select('id, total, subtotal, status, created_at, commission_pct, refund_amount')
      .eq('shop_id', shop.id)
      .or(SHOP_PAYABLE_ORDER_FILTER)
      .in('order_type', ['delivery', 'pickup'])
      .gte('created_at', yr.start)
      .lt('created_at', yr.end)
      .order('id')
      .range(a, b))
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 })
  }

  // Monthly breakdown
  const monthly: number[] = Array(12).fill(0)
  let grossAmount = 0
  let platformFees = 0
  let transactionCount = 0

  for (const o of allOrders) {
    const m = zonedParts(o.created_at, tz).month - 1
    monthly[m] += Number(o.total || 0)
    grossAmount += Number(o.total || 0)
    // Gross stays gross (a 1099-K reports gross), but the platform's fee is
    // only charged on what the shop kept — net of refunds, as in payouts.
    const t = Number(o.total || 0), r = Number(o.refund_amount || 0)
    const keep = r > 0 && t > 0 ? Math.max(0, 1 - Math.min(r / t, 1)) : 1
    platformFees += Number(o.subtotal || 0) * keep * resolveCommissionRate(o)
    transactionCount++
  }

  return NextResponse.json({
    year,
    shop: { name: shop.name, address: shop.address, city: shop.city, state: shop.state, zip: shop.zip, phone: shop.phone, tax_id: shop.tax_id },
    owner: { name: ddUser.name, email: ddUser.email },
    grossAmount,
    platformFees,
    netAmount: grossAmount - platformFees,
    transactionCount,
    monthly,
    // 1099-K threshold: IRS requires filing if gross > $600 (as of 2024+)
    meetsThreshold: grossAmount >= 600,
  })
}
