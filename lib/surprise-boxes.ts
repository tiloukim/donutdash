// Surprise Boxes — shared types and helpers for the shop page, the public
// listing and checkout. See supabase/surprise-boxes.sql.

import { DEFAULT_SHOP_TIMEZONE } from '@/lib/time-format'

/** DonutDash's whole cut per box, paid by the customer as the service fee. */
export const SURPRISE_BOX_FEE = 1

/**
 * The service fee charged on a Surprise Box order, sized so DonutDash keeps
 * exactly `keepPerBox` per box after the card processor's cut.
 *
 * The processor takes pct% + flat off the whole charge (box + fee + tax), so
 * the fee is grossed up to cover that. It is one service fee that every
 * customer pays the same way whatever they pay with — NOT a separate card
 * fee line, which card-network rules treat as a surcharge (registration,
 * caps, no surcharging debit). Rounded up to the cent so the platform never
 * nets less than the setting.
 */
export function surpriseBoxServiceFee(input: {
  keepPerBox: number
  quantity: number
  subtotal: number
  taxRate: number                       // fraction, e.g. 0.0825
  processor: { pct: number; flat: number } // pct as a percent, e.g. 2.6
}): number {
  const { keepPerBox, quantity, subtotal, taxRate, processor } = input
  const target = keepPerBox * quantity
  if (!(target > 0)) return 0
  const p = processor.pct / 100
  const cents = (n: number) => Math.round(n * 100) / 100
  const net = (fee: number) => {
    const tax = cents((subtotal + fee) * taxRate)
    const total = cents(subtotal + fee + tax)
    return fee - cents(total * p + processor.flat)
  }
  // Closed form, then nudge up a cent at a time to absorb rounding.
  let fee = Math.ceil(((target + processor.flat + p * subtotal * (1 + taxRate)) / (1 - p * (1 + taxRate))) * 100) / 100
  while (net(fee) < target - 1e-9) fee = cents(fee + 0.01)
  return fee
}
/** Most boxes one customer can buy from a single drop. */
export const SURPRISE_BOX_MAX_PER_ORDER = 2

export interface SurpriseDrop {
  id: string
  shop_id: string
  price: number
  worth: number | null
  quantity: number
  sold: number
  pickup_start: string
  pickup_end: string
  note: string | null
  status: 'live' | 'closed' | 'cancelled'
  created_at: string
}

/** A live drop as the public listing returns it, with the shop it belongs to. */
export interface PublicSurpriseDrop extends SurpriseDrop {
  left: number
  shop: {
    id: string; name: string; slug: string; city: string | null; address: string | null
    state?: string | null; zip?: string | null
    image_url: string | null; timezone: string | null; tax_rate: number | null
    lat: number | null; lng: number | null
  }
}

/** Columns the public listing and checkout read. */
export const DROP_COLUMNS =
  'id, shop_id, price, worth, quantity, sold, pickup_start, pickup_end, note, status, created_at'

/** Still on sale: live, window not over, boxes left. */
export function isOnSale(d: Pick<SurpriseDrop, 'status' | 'pickup_end' | 'sold' | 'quantity'>, now = Date.now()): boolean {
  return d.status === 'live' && new Date(d.pickup_end).getTime() > now && d.sold < d.quantity
}

/** A wall-clock date + time at the shop, as a UTC ISO instant. */
export function shopLocalToISO(dateStr: string, timeStr: string, timeZone?: string | null): string {
  const tz = timeZone || DEFAULT_SHOP_TIMEZONE
  const [y, mo, d] = dateStr.split('-').map(Number)
  const [h, mi] = timeStr.split(':').map(Number)
  const asIfUTC = Date.UTC(y, mo - 1, d, h, mi)
  const probe = new Date(asIfUTC)
  const shopWall = new Date(probe.toLocaleString('en-US', { timeZone: tz }))
  const utcWall = new Date(probe.toLocaleString('en-US', { timeZone: 'UTC' }))
  return new Date(asIfUTC - (shopWall.getTime() - utcWall.getTime())).toISOString()
}

/** Today's date at the shop, as YYYY-MM-DD. */
export function shopToday(timeZone?: string | null): string {
  return new Date().toLocaleDateString('en-CA', { timeZone: timeZone || DEFAULT_SHOP_TIMEZONE })
}

/** Tomorrow's date at the shop, as YYYY-MM-DD. */
export function shopTomorrow(timeZone?: string | null): string {
  const [y, m, d] = shopToday(timeZone).split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10)
}

/** True when the pickup window starts on a later day than today, at the shop. */
export function isPickupLaterDay(startISO: string, timeZone?: string | null): boolean {
  const tz = timeZone || DEFAULT_SHOP_TIMEZONE
  return new Date(startISO).toLocaleDateString('en-CA', { timeZone: tz }) > shopToday(tz)
}

/** "Today 6:00 – 7:00 PM" / "Tomorrow 4:30 – 6:00 AM" label for a pickup window, in shop time. */
export function formatPickupWindow(startISO: string, endISO: string, timeZone?: string | null): string {
  const tz = timeZone || DEFAULT_SHOP_TIMEZONE
  const t = (iso: string) =>
    new Date(iso).toLocaleTimeString('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit' })
  const day = (iso: string) => new Date(iso).toLocaleDateString('en-CA', { timeZone: tz })
  const startDay = day(startISO)
  const today = shopToday(tz)
  const prefix = startDay === today
    ? 'Today'
    : startDay === shopTomorrow(tz)
    ? 'Tomorrow'
    : new Date(startISO).toLocaleDateString('en-US', { timeZone: tz, weekday: 'short', month: 'short', day: 'numeric' })
  return `${prefix} ${t(startISO)} – ${t(endISO)}`
}

/** localStorage key set by the "Join DonutDash" button on /surprise-boxes:
 *  the owner is joining only to sell Surprise Boxes. /partner-setup reads it
 *  to create a surprise_only shop, then clears it. */
export const JOIN_PLAN_KEY = 'dd_join_plan'
