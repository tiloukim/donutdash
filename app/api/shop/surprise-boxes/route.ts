import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { resolveOwnerShop as getActiveShop } from '@/lib/shop-auth'
import { refundSquareOrder } from '@/lib/square-refund'
import { DROP_COLUMNS, shopLocalToISO, shopToday, shopTomorrow } from '@/lib/surprise-boxes'
import { ensureDailyDrop, type SurpriseSettings } from '@/lib/surprise-boxes-server'
import { DEFAULT_SHOP_TIMEZONE } from '@/lib/time-format'

// Shop portal: post and manage Surprise Box drops for the active shop.
//   GET    → recent drops + the box orders on each
//   POST   → post a new drop { price, worth?, quantity, day: 'today' | 'tomorrow', start: 'HH:MM', end: 'HH:MM', note?, repeat? }
//            repeat: true also saves it as the shop's daily drop (dd_surprise_settings)
//   PATCH  → { id, action: 'quantity', quantity } | { id, action: 'close' } | { id, action: 'cancel' }
//            | { id, action: 'window', start: 'HH:MM', end: 'HH:MM' } | { action: 'daily_on' | 'daily_off' }

const ACTIVE_STATUSES = ['pending', 'confirmed', 'preparing', 'ready_for_pickup']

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
        .select('id, short_code, surprise_drop_id, status, customer_name, customer_phone, subtotal, total, refund_amount, created_at, dd_order_items(quantity)')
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
    orders: orders || [],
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
  const now = new Date().toISOString()

  if (body.action === 'daily_off') {
    await ctx.svc.from('dd_surprise_settings').update({ enabled: false, updated_at: now }).eq('shop_id', ctx.shop.id)
    return NextResponse.json({ ok: true })
  }
  if (body.action === 'daily_on') {
    const { data: s } = await ctx.svc
      .from('dd_surprise_settings')
      .update({ enabled: true, updated_at: now })
      .eq('shop_id', ctx.shop.id)
      .select('*')
      .maybeSingle()
    if (!s) return NextResponse.json({ error: 'Post boxes once with "Repeat every day" ticked first.' }, { status: 400 })
    await ensureDailyDrop(ctx.svc, s as SurpriseSettings, ctx.shop.timezone ?? null)
    return NextResponse.json({ ok: true })
  }

  const { data: drop } = await ctx.svc
    .from('dd_surprise_drops')
    .select(DROP_COLUMNS)
    .eq('id', body.id)
    .eq('shop_id', ctx.shop.id)
    .maybeSingle()
  if (!drop) return NextResponse.json({ error: 'Drop not found' }, { status: 404 })

  if (body.action === 'quantity') {
    const quantity = Math.floor(Number(body.quantity))
    if (drop.status !== 'live') return NextResponse.json({ error: 'This drop is no longer on sale.' }, { status: 400 })
    if (!(quantity >= 1 && quantity <= 100)) return NextResponse.json({ error: 'Number of boxes must be between 1 and 100.' }, { status: 400 })
    // Guarded on sold so a sale landing between read and write can't be undercut.
    const { data, error } = await ctx.svc
      .from('dd_surprise_drops')
      .update({ quantity, updated_at: now })
      .eq('id', drop.id)
      .lte('sold', quantity)
      .select(DROP_COLUMNS)
      .maybeSingle()
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    if (!data) return NextResponse.json({ error: `${drop.sold} boxes are already sold — you can't go below that.` }, { status: 400 })
    return NextResponse.json({ drop: data })
  }

  if (body.action === 'window') {
    // Move the pickup window, same day. Refused once boxes are sold — those
    // customers paid for the time they were shown. With daily boxes on, the
    // new time becomes the daily time too.
    if (drop.status !== 'live') return NextResponse.json({ error: 'This drop is no longer on sale.' }, { status: 400 })
    if (!/^\d{2}:\d{2}$/.test(body.start ?? '') || !/^\d{2}:\d{2}$/.test(body.end ?? '')) {
      return NextResponse.json({ error: 'Choose a pickup start and end time.' }, { status: 400 })
    }
    const tz = ctx.shop.timezone ?? null
    const day = new Date(drop.pickup_start).toLocaleDateString('en-CA', { timeZone: tz || DEFAULT_SHOP_TIMEZONE })
    const pickupStart = shopLocalToISO(day, body.start, tz)
    const pickupEnd = shopLocalToISO(day, body.end, tz)
    if (new Date(pickupEnd) <= new Date(pickupStart)) {
      return NextResponse.json({ error: 'Pickup must end after it starts.' }, { status: 400 })
    }
    if (new Date(pickupEnd).getTime() <= Date.now() + 15 * 60 * 1000) {
      return NextResponse.json({ error: 'The pickup window must end at least 15 minutes from now.' }, { status: 400 })
    }
    const { data, error } = await ctx.svc
      .from('dd_surprise_drops')
      .update({ pickup_start: pickupStart, pickup_end: pickupEnd, updated_at: now })
      .eq('id', drop.id)
      .eq('sold', 0)
      .select(DROP_COLUMNS)
      .maybeSingle()
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    if (!data) {
      return NextResponse.json({
        error: 'Boxes are already reserved for this pickup time, so it can\'t be moved. Stop this day and post new boxes instead.',
      }, { status: 400 })
    }
    await ctx.svc
      .from('dd_surprise_settings')
      .update({ start_time: `${body.start}:00`, end_time: `${body.end}:00`, updated_at: now })
      .eq('shop_id', ctx.shop.id)
      .eq('enabled', true)
    return NextResponse.json({ drop: data })
  }

  if (body.action === 'close') {
    // Stop selling; boxes already sold stay sold and get picked up as normal.
    const { data, error } = await ctx.svc
      .from('dd_surprise_drops')
      .update({ status: 'closed', updated_at: now })
      .eq('id', drop.id)
      .eq('status', 'live')
      .select(DROP_COLUMNS)
      .maybeSingle()
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    return NextResponse.json({ drop: data ?? drop })
  }

  if (body.action === 'cancel') {
    // Stop selling AND refund every buyer in full.
    await ctx.svc.from('dd_surprise_drops').update({ status: 'cancelled', updated_at: now }).eq('id', drop.id)

    const { data: orders } = await ctx.svc
      .from('dd_orders')
      .select('id, total, refund_amount, payment_id, payment_method')
      .eq('surprise_drop_id', drop.id)
      .in('status', ACTIVE_STATUSES)

    const failed: string[] = []
    for (const o of orders || []) {
      const refundable = money(Number(o.total || 0) - Number(o.refund_amount || 0))
      if (refundable > 0 && o.payment_id && o.payment_method === 'square') {
        const r = await refundSquareOrder({
          orderId: o.id,
          paymentId: o.payment_id,
          amountCents: Math.round(refundable * 100),
          reason: 'Surprise Boxes cancelled by the shop',
          idempotencyKey: `surprise-cancel-${o.id}`,
        })
        if (!r.success) { failed.push(o.id); continue }
      }
      await ctx.svc
        .from('dd_orders')
        .update({
          status: 'cancelled',
          cancellation_reason: 'Surprise Boxes cancelled by the shop',
          refund_amount: money(Number(o.refund_amount || 0) + Math.max(refundable, 0)),
          refunded_at: now,
          updated_at: now,
        })
        .eq('id', o.id)
    }
    if (failed.length) {
      console.error('[surprise-boxes] refund failed on cancel', { dropId: drop.id, failed })
      return NextResponse.json({
        error: `Cancelled, but ${failed.length} refund${failed.length > 1 ? 's' : ''} did not go through. Tap Cancel again to retry, or contact DonutDash support.`,
      }, { status: 502 })
    }
    return NextResponse.json({ ok: true, refunded: (orders || []).length })
  }

  return NextResponse.json({ error: 'Unknown action' }, { status: 400 })
}
