import type { SupabaseClient } from '@supabase/supabase-js'
import { BASE_DELIVERY_PAY, PER_MILE_PAY } from '@/lib/constants'
import { fetchAllRows } from '@/lib/supabase/fetch-all'

// One source of truth for a driver's earnings and what has already left
// (or is reserved to leave) for them. Used by the earnings page AND the
// cash-out check, so the balance a driver sees is the balance they can
// withdraw — and money paid by a weekly batch can't be withdrawn again.

/* eslint-disable @typescript-eslint/no-explicit-any */
type Svc = SupabaseClient<any, any, any>

/** Stored driver_earnings (what the driver was promised at offer time);
 *  recomputed only for legacy rows that never got one. */
export function deliveryEarnings(d: { driver_earnings?: number | null; base_pay?: number | null; distance_miles?: number | null; order?: unknown }): number {
  const stored = Number(d.driver_earnings) || 0
  if (stored > 0) return stored
  const basePay = Number(d.base_pay) || BASE_DELIVERY_PAY
  const tip = Number((d.order as { tip?: number } | null)?.tip) || 0
  const miles = Number(d.distance_miles) || 0
  return Math.round((basePay + miles * PER_MILE_PAY + tip) * 100) / 100
}

/** Instant-payout requests that are pending, approved or paid, plus weekly
 *  batch items that are pending or paid — a batch item that is generated
 *  but not yet paid is already promised to the driver, so it is reserved
 *  exactly like a pending request (otherwise the driver could cash out the
 *  same money before the admin pays the batch). */
export async function driverPaidOut(svc: Svc, driverId: string): Promise<{ requests: number; batches: number; total: number }> {
  const [requests, items] = await Promise.all([
    fetchAllRows<{ amount: number }>((a, b) => svc.from('dd_payout_requests')
      .select('id, amount, status')
      .eq('user_id', driverId)
      .in('status', ['pending', 'approved', 'paid'])
      .order('id').range(a, b)),
    fetchAllRows<{ amount: number }>((a, b) => svc.from('dd_payout_items')
      .select('id, amount, status')
      .eq('user_id', driverId)
      .eq('user_type', 'driver')
      .in('status', ['pending', 'paid'])
      .order('id').range(a, b)),
  ])
  const r = requests.reduce((s, p) => s + Number(p.amount || 0), 0)
  const bt = items.reduce((s, p) => s + Number(p.amount || 0), 0)
  return { requests: r, batches: bt, total: r + bt }
}

/** Lifetime earnings from delivered runs, optionally only up to `until`. */
export async function driverLifetimeEarned(svc: Svc, driverId: string, until?: Date): Promise<number> {
  type Row = { driver_earnings: number | null; base_pay: number | null; distance_miles: number | null; order: unknown }
  const rows = await fetchAllRows<Row>((a, b) => {
    let q = svc.from('dd_deliveries')
      .select('id, driver_earnings, base_pay, distance_miles, order:dd_orders(tip)')
      .eq('driver_id', driverId)
      .eq('status', 'delivered')
    if (until) q = q.lte('delivered_at', until.toISOString())
    return q.order('id').range(a, b)
  })
  return rows.reduce((s, d) => s + deliveryEarnings(d), 0)
}

/**
 * Caps each driver's weekly batch amount at what they are still owed:
 * lifetime earnings up to the end of the batch week, minus everything
 * already paid or reserved (instant cash-outs and earlier batch items).
 * Without this, a driver who cashed out mid-week was paid the same money
 * again by Monday's batch. Mutates `amounts` and returns what was held back.
 */
export async function capDriverBatchAmounts(
  svc: Svc,
  amounts: Map<string, { amount: number }>,
  weekEnd: Date,
): Promise<{ driverId: string; week: number; capped: number }[]> {
  const held: { driverId: string; week: number; capped: number }[] = []
  for (const [driverId, entry] of amounts) {
    const [earned, paid] = await Promise.all([
      driverLifetimeEarned(svc, driverId, weekEnd),
      driverPaidOut(svc, driverId),
    ])
    const owed = Math.max(0, Math.round((earned - paid.total) * 100) / 100)
    if (entry.amount > owed) {
      held.push({ driverId, week: Math.round(entry.amount * 100) / 100, capped: owed })
      entry.amount = owed
    }
  }
  return held
}
