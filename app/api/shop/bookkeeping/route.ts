import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { resolveCommissionRate } from '@/lib/constants'
import { resolveOwnerShop as getActiveShop } from '@/lib/shop-auth'
import { taxWorkspaceFor } from '@/lib/tax-workspace'
import { fetchAllRows } from '@/lib/supabase/fetch-all'
import { timeZoneForState, zonedParts, zonedYearRange } from '@/lib/timezone'

async function getShopId() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return null

  const svc = createServiceClient()
  const { data: ddUser } = await svc.from('dd_users').select('id, role').eq('auth_id', user.id).single()
  if (!ddUser || (ddUser.role !== 'shop_owner' && ddUser.role !== 'admin')) return null

  const shop = await getActiveShop(svc, ddUser.id)
  return shop?.id ? { id: shop.id as string, tz: (shop.timezone as string) || timeZoneForState(shop.state as string) } : null
}

// GET: Fetch bookkeeping entries with optional filters
export async function GET(req: NextRequest) {
  const shop = await getShopId()
  if (!shop) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const shopId = shop.id

  const { searchParams } = new URL(req.url)
  const year = searchParams.get('year') || new Date().getFullYear().toString()
  const month = searchParams.get('month') // optional, 0-indexed
  const type = searchParams.get('type') // 'income' or 'expense'

  const svc = createServiceClient()
  const m = month !== null && month !== undefined && month !== '' ? parseInt(month) + 1 : null
  const mStr = m ? m.toString().padStart(2, '0') : ''
  const daysInMonth = m ? new Date(parseInt(year), m, 0).getDate() : 0

  let data: Record<string, unknown>[]
  try {
    data = await fetchAllRows<Record<string, unknown>>((a, b) => {
      let q = svc.from('dd_bookkeeping')
        .select('*')
        .eq('shop_id', shopId)
        .gte('date', `${year}-01-01`)
        .lte('date', `${year}-12-31`)
      if (m) q = q.gte('date', `${year}-${mStr}-01`).lte('date', `${year}-${mStr}-${daysInMonth}`)
      if (type) q = q.eq('type', type)
      return q.order('date', { ascending: false }).order('id').range(a, b)
    })
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 })
  }

  // All-sales view: walk-ins + delivery/pickup. For each order type the
  // shop's effective income differs:
  //   - pos_walkin: shop kept 100% at the register, so shop income = total
  //                 (subtotal + tax). Net of any refund_amount.
  //   - delivery / pickup: shop only gets subtotal × (1 - commission_pct).
  //                        Net of refund_amount applied proportionally.
  //
  // Every order of the year, paged: a busy shop rings 1,000+ walk-ins a
  // month and a single select stops at 1,000. The year runs midnight to
  // midnight in the SHOP's timezone, not UTC.
  type OrderRow = { id: string; order_type: string | null; subtotal: number | null; total: number | null; tax: number | null; commission_pct: number | null; refund_amount: number | null; status: string; created_at: string }
  const yr = zonedYearRange(parseInt(year), shop.tz)
  let orders: OrderRow[]
  try {
    orders = await fetchAllRows<OrderRow>((a, b) => svc.from('dd_orders')
      .select('id, order_type, subtotal, total, tax, commission_pct, refund_amount, status, created_at')
      .eq('shop_id', shopId)
      .neq('status', 'cancelled')
      .gte('created_at', yr.start)
      .lt('created_at', yr.end)
      .order('id')
      .range(a, b))
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 })
  }

  const effSubtotal = (o: { subtotal: number | null; total: number | null; refund_amount?: number | null }) => {
    const s = Number(o.subtotal || 0); const t = Number(o.total || 0); const r = Number(o.refund_amount || 0)
    if (r <= 0 || t <= 0) return s
    return Math.max(0, s * (1 - Math.min(r / t, 1)))
  }
  const shopIncomeFor = (o: { order_type: string | null; subtotal: number | null; total: number | null; tax: number | null; commission_pct: number | null; refund_amount?: number | null }) => {
    const refund = Number(o.refund_amount || 0)
    const total = Number(o.total || 0)
    if (o.order_type === 'pos_walkin') {
      // Shop already pocketed everything; subtract any later refund
      return Math.max(0, total - refund)
    }
    // Delivery / pickup: subtotal × (1 - commission), refund-proportional
    return effSubtotal(o) * (1 - resolveCommissionRate(o))
  }

  // Aggregate by month + by channel (walk-in vs online) so the shop can
  // see where the year's income actually came from.
  const ordersByMonth: Record<number, { count: number; total: number }> = {}
  const byChannel = {
    walkin:   { count: 0, total: 0 },
    delivery: { count: 0, total: 0 },
    pickup:   { count: 0, total: 0 },
  }
  for (const o of orders) {
    const m = zonedParts(o.created_at, shop.tz).month - 1
    const income = Math.round(shopIncomeFor(o) * 100) / 100
    if (!ordersByMonth[m]) ordersByMonth[m] = { count: 0, total: 0 }
    ordersByMonth[m].count++
    ordersByMonth[m].total += income
    const channel = o.order_type === 'pos_walkin' ? 'walkin'
      : o.order_type === 'pickup' ? 'pickup'
      : 'delivery'
    byChannel[channel].count++
    byChannel[channel].total += income
  }

  // Null for every shop but the handful whose books live in the tax
  // workspace, so nobody else's page learns the workspace exists.
  const taxWorkspace = taxWorkspaceFor(shopId, year)

  return NextResponse.json({ entries: data || [], ordersByMonth, byChannel, taxWorkspace })
}

// POST: Add a new entry
export async function POST(req: NextRequest) {
  const shop = await getShopId()
  if (!shop) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const shopId = shop.id

  const body = await req.json()
  const { type, date, description, amount, category, source, notes } = body

  if (!type || !date || !description || !amount || !category) {
    return NextResponse.json({ error: 'Missing required fields' }, { status: 400 })
  }

  const svc = createServiceClient()
  const { data, error } = await svc.from('dd_bookkeeping').insert({
    shop_id: shopId, type, date, description,
    amount: parseFloat(amount), category,
    source: source || 'manual', notes,
  }).select().single()

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json(data)
}

// PATCH: Update an entry
export async function PATCH(req: NextRequest) {
  const shop = await getShopId()
  if (!shop) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const shopId = shop.id

  const body = await req.json()
  const { id } = body
  if (!id) return NextResponse.json({ error: 'Missing id' }, { status: 400 })

  // Only the entry's own fields — never shop_id, id or created_at, which
  // would let an owner move an entry into another shop's books.
  const EDITABLE = ['type', 'date', 'description', 'amount', 'category', 'source', 'notes'] as const
  const updates: Record<string, unknown> = {}
  for (const k of EDITABLE) if (k in body) updates[k] = body[k]
  // An empty amount means "unchanged" (as before), never NaN.
  if (updates.amount === '' || updates.amount === null) delete updates.amount
  else if (updates.amount !== undefined) {
    const n = parseFloat(String(updates.amount))
    if (!Number.isFinite(n)) return NextResponse.json({ error: 'Amount must be a number' }, { status: 400 })
    updates.amount = n
  }
  updates.updated_at = new Date().toISOString()

  const svc = createServiceClient()
  const { data, error } = await svc.from('dd_bookkeeping')
    .update(updates)
    .eq('id', id)
    .eq('shop_id', shopId)
    .select()
    .single()

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json(data)
}

// DELETE: Remove an entry
export async function DELETE(req: NextRequest) {
  const shop = await getShopId()
  if (!shop) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const shopId = shop.id

  const { searchParams } = new URL(req.url)
  const id = searchParams.get('id')
  if (!id) return NextResponse.json({ error: 'Missing id' }, { status: 400 })

  const svc = createServiceClient()
  const { error } = await svc.from('dd_bookkeeping')
    .delete()
    .eq('id', id)
    .eq('shop_id', shopId)

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ ok: true })
}
