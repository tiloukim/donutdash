import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { resolveOwnerShop as getActiveShop } from '@/lib/shop-auth'
import { DROP_COLUMNS, shopLocalToISO, shopToday, shopTomorrow } from '@/lib/surprise-boxes'
import { applySurpriseAction, type SurpriseSettings } from '@/lib/surprise-boxes-server'

// Shop portal: post and manage Surprise Box drops for the active shop.
//   GET    → recent drops + the box orders on each
//   POST   → post a new drop { price, worth?, quantity, day: 'today' | 'tomorrow', start: 'HH:MM', end: 'HH:MM', note?, repeat? }
//            repeat: true also saves it as the shop's daily drop (dd_surprise_settings)
//   PATCH  → { id, action: 'quantity', quantity } | { id, action: 'close' } | { id, action: 'cancel' }
//            | { id, action: 'window', start: 'HH:MM', end: 'HH:MM' } | { action: 'daily_on' | 'daily_off' }
//            (rules live in applySurpriseAction, shared with the admin page)

async function getShop() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return null
  const svc = createServiceClient()
  const { data: ddUser } = await svc.from('dd_users').select('id, role').eq('auth_id', user.id).single()
  if (!ddUser || (ddUser.role !== 'shop_owner' && ddUser.role !== 'admin')) return null
  const shop = await getActiveShop(svc, ddUser.id)
  return shop ? { shop, svc, userId: ddUser.id as string } : null
}

const money = (v: unknown) => Math.round(Number(v) * 100) / 100

export async function GET() {
  const ctx = await getShop()
  if (!ctx) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const since = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000).toISOString()

  const { data: drops, error } = await ctx.svc
    .from('dd_surprise_drops')
    .select(DROP_COLUMNS)
    .eq('shop_id', ctx.shop.id)
    .gte('created_at', since)
    .order('created_at', { ascending: false })
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  const ids = (drops || []).map((d) => d.id)
  const { data: orders } = ids.length
    ? await ctx.svc
        .from('dd_orders')
        .select('id, short_code, surprise_drop_id, status, customer_name, customer_phone, subtotal, refund_amount, created_at, dd_order_items(quantity)')
        .in('surprise_drop_id', ids)
        .neq('status', 'pending')
        .order('created_at', { ascending: true })
    : { data: [] }

  const { data: settings } = await ctx.svc
    .from('dd_surprise_settings')
    .select('*')
    .eq('shop_id', ctx.shop.id)
    .maybeSingle()

  return NextResponse.json({
    settings: settings ?? null,
    shop: { id: ctx.shop.id, name: ctx.shop.name, timezone: ctx.shop.timezone ?? null },
    today: shopToday(ctx.shop.timezone),
    drops: drops || [],
    // The shop sees box prices only: the customer's total (with DonutDash's
    // service fee) isn't selected, and a refund shows at most the box price.
    orders: (orders || []).map((o) => ({
      ...o,
      refund_amount: o.refund_amount == null ? null : Math.min(Number(o.refund_amount), Number(o.subtotal)),
    })),
  })
}

export async function POST(req: NextRequest) {
  const ctx = await getShop()
  if (!ctx) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const body = await req.json().catch(() => ({}))

  const price = money(body.price)
  const worth = body.worth == null || body.worth === '' ? null : money(body.worth)
  const quantity = Math.floor(Number(body.quantity))
  const note = typeof body.note === 'string' && body.note.trim() ? body.note.trim().slice(0, 200) : null

  if (!(price >= 1 && price <= 200)) return NextResponse.json({ error: 'Box price must be between $1 and $200.' }, { status: 400 })
  if (worth != null && !(worth > price)) return NextResponse.json({ error: '"Worth about" should be more than the box price.' }, { status: 400 })
  if (!(quantity >= 1 && quantity <= 100)) return NextResponse.json({ error: 'Number of boxes must be between 1 and 100.' }, { status: 400 })
  if (!/^\d{2}:\d{2}$/.test(body.start ?? '') || !/^\d{2}:\d{2}$/.test(body.end ?? '')) {
    return NextResponse.json({ error: 'Choose a pickup start and end time.' }, { status: 400 })
  }

  // Tomorrow lets a shop that closes early post its leftovers at closing for
  // pickup when it opens the next morning.
  const pickupDay = body.day === 'tomorrow' ? shopTomorrow(ctx.shop.timezone) : shopToday(ctx.shop.timezone)
  const pickupStart = shopLocalToISO(pickupDay, body.start, ctx.shop.timezone)
  const pickupEnd = shopLocalToISO(pickupDay, body.end, ctx.shop.timezone)
  if (new Date(pickupEnd) <= new Date(pickupStart)) {
    return NextResponse.json({ error: 'Pickup must end after it starts.' }, { status: 400 })
  }
  if (new Date(pickupEnd).getTime() <= Date.now() + 15 * 60 * 1000) {
    return NextResponse.json({ error: 'The pickup window must end at least 15 minutes from now.' }, { status: 400 })
  }

  // Repeat every day: save it as the standing drop the cron re-posts. Turning
  // repeat off on a one-off post turns daily boxes off.
  const settings: SurpriseSettings = {
    shop_id: ctx.shop.id, enabled: !!body.repeat, daily_quantity: quantity, price, worth,
    start_time: `${body.start}:00`, end_time: `${body.end}:00`, note,
  }
  if (body.repeat) {
    const { error: setErr } = await ctx.svc
      .from('dd_surprise_settings')
      .upsert({ ...settings, updated_at: new Date().toISOString() }, { onConflict: 'shop_id' })
    if (setErr) return NextResponse.json({ error: setErr.message }, { status: 500 })
  } else {
    await ctx.svc.from('dd_surprise_settings').update({ enabled: false, updated_at: new Date().toISOString() }).eq('shop_id', ctx.shop.id)
  }

  // One drop on sale at a time keeps the listing and the register simple.
  const { data: live } = await ctx.svc
    .from('dd_surprise_drops')
    .select('id')
    .eq('shop_id', ctx.shop.id)
    .eq('status', 'live')
    .gt('pickup_end', new Date().toISOString())
    .limit(1)
  if (live && live.length) {
    if (body.repeat) return NextResponse.json({ ok: true, savedOnly: true })
    return NextResponse.json({ error: 'You already have Surprise Boxes on sale. Change or close that drop first.' }, { status: 400 })
  }

  const { data, error } = await ctx.svc
    .from('dd_surprise_drops')
    .insert({
      shop_id: ctx.shop.id, price, worth, quantity, note,
      pickup_start: pickupStart, pickup_end: pickupEnd, created_by: ctx.userId,
    })
    .select(DROP_COLUMNS)
    .single()
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ drop: data })
}

export async function PATCH(req: NextRequest) {
  const ctx = await getShop()
  if (!ctx) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const body = await req.json().catch(() => ({}))
  const r = await applySurpriseAction(ctx.svc, ctx.shop as { id: string; timezone?: string | null }, body)
  return NextResponse.json(r.body, { status: r.status })
}

