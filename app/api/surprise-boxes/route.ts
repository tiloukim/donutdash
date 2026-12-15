import { NextRequest, NextResponse } from 'next/server'
import { createServiceClient } from '@/lib/supabase/server'
import { DROP_COLUMNS, isOnSale, type PublicSurpriseDrop } from '@/lib/surprise-boxes'
import { getPayConfig } from '@/lib/pay-config'

// GET /api/surprise-boxes[?shop_id=<uuid>|?id=<uuid>]
// Public: Surprise Box drops still on sale right now, soonest pickup first.
export async function GET(req: NextRequest) {
  const shopId = req.nextUrl.searchParams.get('shop_id')
  const id = req.nextUrl.searchParams.get('id')
  const svc = createServiceClient()

  let q = svc
    .from('dd_surprise_drops')
    .select(`${DROP_COLUMNS}, shop:dd_shops!inner(id, name, slug, city, state, zip, address, image_url, timezone, tax_rate, lat, lng, paused)`)
    .eq('status', 'live')
    .gt('pickup_end', new Date().toISOString())
    .order('pickup_start', { ascending: true })
    .limit(50)
  if (shopId) q = q.eq('shop_id', shopId)
  if (id) q = q.eq('id', id)

  const { data, error } = await q
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  const drops: PublicSurpriseDrop[] = (data || [])
    .filter((d: any) => isOnSale(d) && !d.shop?.paused)
    .map((d: any) => {
      const { paused: _paused, ...shop } = d.shop
      return { ...d, price: Number(d.price), worth: d.worth == null ? null : Number(d.worth), left: d.quantity - d.sold, shop }
    })

  const cfg = await getPayConfig()
  return NextResponse.json(
    { drops, fee: cfg.surpriseBoxFee, processor: { pct: cfg.processorPct, flat: cfg.processorFlat }, taxable: cfg.surpriseBoxTaxable },
    { headers: { 'Cache-Control': 'no-store' } },
  )
}
