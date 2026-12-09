// Server-only: keeps a shop's daily Surprise Boxes on sale.

import type { createServiceClient } from '@/lib/supabase/server'
import { DROP_COLUMNS, shopLocalToISO, shopToday, shopTomorrow } from '@/lib/surprise-boxes'
import { refundSquareOrder } from '@/lib/square-refund'
import { DEFAULT_SHOP_TIMEZONE } from '@/lib/time-format'

type Svc = ReturnType<typeof createServiceClient>

export interface SurpriseSettings {
  shop_id: string
  enabled: boolean
  daily_quantity: number
  price: number
  worth: number | null
  start_time: string // 'HH:MM:SS'
  end_time: string
  note: string | null
}

/**
 * Post the shop's next daily drop if it has none: today's window while it is
 * still ahead, otherwise tomorrow's. A day that already has a drop — even one
 * the owner stopped or cancelled — is left alone, so "stop for today" sticks.
 * Returns true when a drop was posted.
 */
export async function ensureDailyDrop(svc: Svc, s: SurpriseSettings, timeZone: string | null): Promise<boolean> {
  if (!s.enabled) return false
  const now = Date.now()

  const { data: live } = await svc
    .from('dd_surprise_drops')
    .select('id')
    .eq('shop_id', s.shop_id)
    .eq('status', 'live')
    .gt('pickup_end', new Date(now).toISOString())
    .limit(1)
  if (live && live.length) return false

  for (const day of [shopToday(timeZone), shopTomorrow(timeZone)]) {
    const pickupStart = shopLocalToISO(day, s.start_time.slice(0, 5), timeZone)
    const pickupEnd = shopLocalToISO(day, s.end_time.slice(0, 5), timeZone)
    if (new Date(pickupEnd).getTime() <= now + 15 * 60 * 1000) continue

    const [y, m, d] = day.split('-').map(Number)
    const nextDay = new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10)
    const { data: existing } = await svc
      .from('dd_surprise_drops')
      .select('id')
      .eq('shop_id', s.shop_id)
      .gte('pickup_start', shopLocalToISO(day, '00:00', timeZone))
      .lt('pickup_start', shopLocalToISO(nextDay, '00:00', timeZone))
      .limit(1)
    if (existing && existing.length) return false

    const { error } = await svc.from('dd_surprise_drops').insert({
      shop_id: s.shop_id,
      price: s.price,
      worth: s.worth,
      quantity: s.daily_quantity,
      note: s.note,
      pickup_start: pickupStart,
      pickup_end: pickupEnd,
    })
    if (error) {
      console.error('[surprise-boxes] daily post failed', s.shop_id, error.message)
      return false
    }
    return true
  }
  return false
}

const ACTIVE_STATUSES = ['pending', 'confirmed', 'preparing', 'ready_for_pickup']
const money = (v: unknown) => Math.round(Number(v) * 100) / 100
const res = (body: Record<string, unknown>, status = 200) => ({ body, status })

/**
 * Every change to a shop's Surprise Boxes after they are posted, shared by the
 * shop portal, the register and the admin page so they follow one set of rules:
 *   { action: 'daily_on' | 'daily_off' }
 *   { id, action: 'quantity', quantity } — never below what is sold
 *   { id, action: 'window', start, end } — same day, only before any sale
 *   { id, action: 'close' }  — stop selling, sold boxes still get picked up
 *   { id, action: 'cancel' } — stop selling and refund every buyer
 * `shop` must already be authorized for the caller.
 */
export async function applySurpriseAction(
  svc: Svc,
  shop: { id: string; timezone?: string | null },
  body: any,
): Promise<{ body: Record<string, unknown>; status: number }> {
  const now = new Date().toISOString()

  if (body.action === 'daily_off') {
    await svc.from('dd_surprise_settings').update({ enabled: false, updated_at: now }).eq('shop_id', shop.id)
    return res({ ok: true })
  }
  if (body.action === 'daily_on') {
    const { data: s } = await svc
      .from('dd_surprise_settings')
      .update({ enabled: true, updated_at: now })
      .eq('shop_id', shop.id)
      .select('*')
      .maybeSingle()
    if (!s) return res({ error: 'Post boxes once with "Repeat every day" ticked first.' }, 400)
    await ensureDailyDrop(svc, s as SurpriseSettings, shop.timezone ?? null)
    return res({ ok: true })
  }

  const { data: drop } = await svc
    .from('dd_surprise_drops')
    .select(DROP_COLUMNS)
    .eq('id', body.id ?? '')
    .eq('shop_id', shop.id)
    .maybeSingle()
  if (!drop) return res({ error: 'Drop not found' }, 404)

  if (body.action === 'quantity') {
    const quantity = Math.floor(Number(body.quantity))
    if (drop.status !== 'live') return res({ error: 'This drop is no longer on sale.' }, 400)
    if (!(quantity >= 1 && quantity <= 100)) return res({ error: 'Number of boxes must be between 1 and 100.' }, 400)
    // Guarded on sold so a sale landing between read and write can't be undercut.
    const { data, error } = await svc
      .from('dd_surprise_drops')
      .update({ quantity, updated_at: now })
      .eq('id', drop.id)
      .lte('sold', quantity)
      .select(DROP_COLUMNS)
      .maybeSingle()
    if (error) return res({ error: error.message }, 500)
    if (!data) return res({ error: `${drop.sold} boxes are already sold — you can't go below that.` }, 400)
    return res({ drop: data })
  }

  if (body.action === 'window') {
    // Move the pickup window, same day. Refused once boxes are sold — those
    // customers paid for the time they were shown. With daily boxes on, the
    // new time becomes the daily time too.
    if (drop.status !== 'live') return res({ error: 'This drop is no longer on sale.' }, 400)
    if (!/^\d{2}:\d{2}$/.test(body.start ?? '') || !/^\d{2}:\d{2}$/.test(body.end ?? '')) {
      return res({ error: 'Choose a pickup start and end time.' }, 400)
    }
    const tz = shop.timezone ?? null
    const day = new Date(drop.pickup_start).toLocaleDateString('en-CA', { timeZone: tz || DEFAULT_SHOP_TIMEZONE })
    const pickupStart = shopLocalToISO(day, body.start, tz)
    const pickupEnd = shopLocalToISO(day, body.end, tz)
    if (new Date(pickupEnd) <= new Date(pickupStart)) {
      return res({ error: 'Pickup must end after it starts.' }, 400)
    }
    if (new Date(pickupEnd).getTime() <= Date.now() + 15 * 60 * 1000) {
      return res({ error: 'The pickup window must end at least 15 minutes from now.' }, 400)
    }
    const { data, error } = await svc
      .from('dd_surprise_drops')
      .update({ pickup_start: pickupStart, pickup_end: pickupEnd, updated_at: now })
      .eq('id', drop.id)
      .eq('sold', 0)
      .select(DROP_COLUMNS)
      .maybeSingle()
    if (error) return res({ error: error.message }, 500)
    if (!data) {
      return res({
        error: 'Boxes are already reserved for this pickup time, so it can\'t be moved. Stop this day and post new boxes instead.',
      }, 400)
    }
    await svc
      .from('dd_surprise_settings')
      .update({ start_time: `${body.start}:00`, end_time: `${body.end}:00`, updated_at: now })
      .eq('shop_id', shop.id)
      .eq('enabled', true)
    return res({ drop: data })
  }

  if (body.action === 'close') {
    // Stop selling; boxes already sold stay sold and get picked up as normal.
    const { data, error } = await svc
      .from('dd_surprise_drops')
      .update({ status: 'closed', updated_at: now })
      .eq('id', drop.id)
      .eq('status', 'live')
      .select(DROP_COLUMNS)
      .maybeSingle()
    if (error) return res({ error: error.message }, 500)
    return res({ drop: data ?? drop })
  }

  if (body.action === 'cancel') {
    // Stop selling AND refund every buyer in full.
    await svc.from('dd_surprise_drops').update({ status: 'cancelled', updated_at: now }).eq('id', drop.id)

    const { data: orders } = await svc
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
      await svc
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
      return res({
        error: `Cancelled, but ${failed.length} refund${failed.length > 1 ? 's' : ''} did not go through. Tap Cancel again to retry, or contact DonutDash support.`,
      }, 502)
    }
    return res({ ok: true, refunded: (orders || []).length })
  }

  return res({ error: 'Unknown action' }, 400)
}
