import { NextRequest, NextResponse } from 'next/server'
import { fetchAllRows } from '@/lib/supabase/fetch-all'
import { DEFAULT_TIMEZONE, zonedMidnightUtc, zonedParts } from '@/lib/timezone'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { POS_CARD_TRANSACTION_FEE } from '@/lib/constants'

// GET /api/pos/card-fees/daily?date=YYYY-MM-DD[&shop_id=uuid]
//
// Billing pull for the POS card-transaction fee. Returns, for a single day
// (UTC), each shop's card-fee total owed — the amount the processor/billing
// backend charges the shop owner at end of day. Reads the dd_pos_card_fees
// ledger (service role). Money is NOT moved here — this only reports totals.
//
// Auth (either):
//   • machine: header `x-billing-key: <POS_BILLING_KEY>` (env) — for the
//     processor backend's automated pull, and
//   • human: an admin / general_manager / field_manager session.
//
// `date` defaults to today (UTC). Omit shop_id for the whole fleet.

export const dynamic = 'force-dynamic'

async function authorize(req: NextRequest): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  const key = process.env.POS_BILLING_KEY
  const provided = req.headers.get('x-billing-key')
  if (key && provided && provided === key) return { ok: true }

  const auth = await createClient()
  const { data: { user }, error } = await auth.auth.getUser()
  if (error || !user) return { ok: false, status: 401, error: 'Unauthorized' }
  const svc = createServiceClient()
  const { data: caller } = await svc.from('dd_users').select('role').eq('auth_id', user.id).single()
  if (!caller || !['admin', 'general_manager', 'field_manager'].includes(caller.role)) {
    return { ok: false, status: 403, error: 'Admin only' }
  }
  return { ok: true }
}

// YYYY-MM-DD → [start, end) covering that whole day in Central time (the
// shops' day; a UTC day put every sale after ~6pm on the next day).
function dayBounds(date: string): { from: string; to: string } | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null
  const [y, m, d] = date.split('-').map(Number)
  const start = zonedMidnightUtc(y, m, d, DEFAULT_TIMEZONE)
  if (Number.isNaN(start.getTime())) return null
  return { from: start.toISOString(), to: zonedMidnightUtc(y, m, d + 1, DEFAULT_TIMEZONE).toISOString() }
}

export async function GET(req: NextRequest) {
  const a = await authorize(req)
  if (!a.ok) return NextResponse.json({ error: a.error }, { status: a.status })

  const dateParam = req.nextUrl.searchParams.get('date') || zonedParts(new Date(), DEFAULT_TIMEZONE).ymd
  const bounds = dayBounds(dateParam)
  if (!bounds) return NextResponse.json({ error: 'date must be YYYY-MM-DD' }, { status: 400 })
  const shopId = req.nextUrl.searchParams.get('shop_id')

  const svc = createServiceClient()
  // Paged: platform-wide, a busy day passes 1,000 card sales.
  let data: unknown[]
  try {
    data = await fetchAllRows<unknown>((a, b) => {
      let q = svc
        .from('dd_pos_card_fees')
        .select('shop_id, amount, fee_flat, fee_pct, base_amount')
        .gte('created_at', bounds.from)
        .lt('created_at', bounds.to)
      if (shopId) q = q.eq('shop_id', shopId)
      return q.order('id').range(a, b)
    })
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 })
  }

  // Aggregate per shop. Flat and percentage halves are kept apart as well as
  // summed — they're negotiated separately, and a single blended number can't
  // be checked against a processor statement that itemises them.
  type Agg = { count: number; total: number; flat: number; pct: number; incomplete: number }
  const byShop = new Map<string, Agg>()
  for (const r of (data ?? []) as Array<{
    shop_id: string; amount: number | null
    fee_flat: number | null; fee_pct: number | null; base_amount: number | null
  }>) {
    const agg = byShop.get(r.shop_id) ?? { count: 0, total: 0, flat: 0, pct: 0, incomplete: 0 }
    agg.count += 1
    agg.total += Number(r.amount ?? 0)
    if (r.fee_flat == null) {
      // Written before supabase/card-fee-pct.sql — `amount` is the flat fee
      // only and the percentage half was never recorded. Counted so the
      // caller can tell an understated day from a complete one instead of
      // quietly reconciling against a number that's short.
      agg.incomplete += 1
      agg.flat += Number(r.amount ?? 0)
    } else {
      agg.flat += Number(r.fee_flat)
      agg.pct += Number(r.amount ?? 0) - Number(r.fee_flat)
    }
    byShop.set(r.shop_id, agg)
  }

  // Attach shop names.
  const ids = [...byShop.keys()]
  const names = new Map<string, string>()
  if (ids.length) {
    const { data: shops } = await svc.from('dd_shops').select('id, name').in('id', ids)
    for (const s of shops ?? []) names.set(s.id, s.name)
  }

  const shops = [...byShop.entries()]
    .map(([id, agg]) => ({
      shop_id: id,
      shop_name: names.get(id) ?? null,
      card_txn_count: agg.count,
      total_owed: Math.round(agg.total * 100) / 100,
      flat_owed: Math.round(agg.flat * 100) / 100,
      pct_owed: Math.round(agg.pct * 100) / 100,
      // > 0 means this shop's figure is known to be short: that many rows
      // predate the percentage half being recorded.
      incomplete_rows: agg.incomplete,
    }))
    .sort((x, y) => y.total_owed - x.total_owed)

  const grandTotal = Math.round(shops.reduce((s, x) => s + x.total_owed, 0) * 100) / 100

  return NextResponse.json({
    date: dateParam,
    // Default flat fee only. The real charge is per-shop and has a
    // percentage half too (dd_shops.pos_card_fee / pos_card_fee_pct); read
    // flat_owed + pct_owed per shop rather than multiplying this by count.
    default_fee_per_txn: POS_CARD_TRANSACTION_FEE,
    grand_total: grandTotal,
    incomplete_rows: shops.reduce((s, x) => s + x.incomplete_rows, 0),
    shops,
  })
}
