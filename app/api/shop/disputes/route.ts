import { NextResponse } from 'next/server'
import { fetchAllRows } from '@/lib/supabase/fetch-all'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { resolveOwnerShop as getActiveShop } from '@/lib/shop-auth'

export async function GET() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const svc = createServiceClient()
  const { data: ddUser } = await svc.from('dd_users').select('id, role').eq('auth_id', user.id).single()
  if (!ddUser || (ddUser.role !== 'shop_owner' && ddUser.role !== 'admin')) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const shop = await getActiveShop(svc, ddUser.id)
  if (!shop) return NextResponse.json({ error: 'No shop' }, { status: 404 })

  // Filter to this shop in the SQL query, not in JS — the previous
  // pattern fetched EVERY dispute in the system (across all shops) and
  // post-filtered, which both wasted bandwidth and risked cross-shop
  // PII leakage if any future logging dumped the raw response.
  //
  // Filtered through an inner join on the order's shop rather than
  // `.in('order_id', every order id of the shop)`: a POS shop has
  // thousands of orders, which both stopped at 1,000 and overflowed the
  // request URL.
  let disputes: unknown[] = []
  let error: { message: string } | null = null
  try {
    disputes = await fetchAllRows<unknown>((a, b) => svc
      .from('dd_disputes')
      .select(`
        *,
        customer:dd_users!customer_id(name, email, phone),
        order:dd_orders!order_id!inner(id, shop_id, subtotal, total, delivery_address, created_at, status,
          items:dd_order_items(name, quantity, price),
          delivery:dd_deliveries(delivery_photo_url)
        )
      `)
      .eq('order.shop_id', shop.id)
      .order('created_at', { ascending: false })
      .order('id')
      .range(a, b))
  } catch (e) {
    error = { message: (e as Error).message }
  }

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  return NextResponse.json({ disputes })
}
