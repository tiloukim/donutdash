import { createServiceClient } from '@/lib/supabase/server'
import { sendPushToUser } from '@/lib/push-server'

/**
 * Cancel the delivery attached to an order, and tell the driver.
 *
 * Five paths cancel an order — shop decline, customer cancel, POS decline,
 * the stale-order cron, and the phone IVR's press-2 — and every one of them
 * wrote `dd_deliveries.status = 'cancelled'` directly. None told the driver.
 *
 * So a driver with the order on their screen kept driving to the shop. The
 * delivery silently vanished from /api/driver/active on their next poll, with
 * no explanation and no idea they should stop.
 *
 * Returns the drivers notified, so callers can log it.
 */
export async function cancelDeliveryForOrder(
  orderId: string,
  opts: { reason?: string | null; shopName?: string | null } = {},
): Promise<{ cancelled: number; notified: string[] }> {
  const svc = createServiceClient()

  // Only cancel work that hasn't been completed — a delivered order's row is
  // history, not something to retract.
  // dd_deliveries has no updated_at column. Writing one made PostgREST reject
  // the whole update, and the error was never checked, so from Sept 12 every
  // order cancel left its delivery open: still offered to drivers, still
  // acceptable, and no driver was ever told. Check the error from now on.
  const { data: rows, error } = await svc
    .from('dd_deliveries')
    .update({ status: 'cancelled' })
    .eq('order_id', orderId)
    .neq('status', 'delivered')
    .neq('status', 'cancelled')
    .select('id, driver_id')

  if (error) {
    console.error('[cancelDeliveryForOrder] failed to cancel delivery', orderId, error.message)
  }

  // Withdraw offers still waiting on a driver's screen, so nobody can accept
  // a run that no longer exists.
  const ids = (rows || []).map((r) => r.id)
  if (ids.length) {
    await svc.from('dd_delivery_offers')
      .update({ status: 'expired' })
      .in('delivery_id', ids)
      .eq('status', 'pending')
  }

  const cancelled = rows?.length ?? 0
  const notified: string[] = []

  for (const r of rows || []) {
    if (!r.driver_id) continue
    notified.push(r.driver_id)
    const where = opts.shopName ? ` at ${opts.shopName}` : ''
    sendPushToUser(r.driver_id, {
      title: 'Delivery cancelled',
      body: opts.reason
        ? `The order${where} was cancelled: ${opts.reason}. Don't collect it.`
        : `The order${where} was cancelled. Don't collect it.`,
      url: '/driver',
      tag: `delivery-cancelled-${r.id}`,
    }).catch(() => {})
  }

  return { cancelled, notified }
}
