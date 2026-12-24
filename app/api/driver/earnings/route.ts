import { NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { DRIVER_OFFER_ORDER_FIELDS } from '@/lib/driver-order-fields'
import { fetchAllRows } from '@/lib/supabase/fetch-all'
import { deliveryEarnings, driverPaidOut } from '@/lib/driver-balance'
import { DEFAULT_TIMEZONE, zonedMidnightUtc, zonedParts } from '@/lib/timezone'

export async function GET() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const svc = createServiceClient()
  const { data: ddUser } = await svc.from('dd_users').select('*').eq('auth_id', user.id).single()
  if (!ddUser || (ddUser.role !== 'driver' && ddUser.role !== 'admin')) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })

  // Every delivered run, paged (one select stops at 1,000 rows).
  type Delivery = Record<string, any> & { delivered_at: string | null; driver_earnings: number }
  const deliveries = await fetchAllRows<Delivery>((a, b) => svc.from('dd_deliveries')
    // Completed runs are a payout history, not a contact list — the
    // narrower set, so a driver's earnings page doesn't hand back the
    // phone number of every customer they've ever delivered to.
    .select(`*, order:dd_orders(${DRIVER_OFFER_ORDER_FIELDS}, shop:dd_shops(name))`)
    .eq('driver_id', ddUser.id)
    .eq('status', 'delivered')
    .order('delivered_at', { ascending: false })
    .order('id')
    .range(a, b) as unknown as PromiseLike<{ data: Delivery[] | null; error: { message: string } | null }>)

  // Today / this week start at midnight Central — the server runs in UTC.
  const z = zonedParts(new Date(), DEFAULT_TIMEZONE)
  const todayStart = zonedMidnightUtc(z.year, z.month, z.day, DEFAULT_TIMEZONE).toISOString()
  const weekStart = zonedMidnightUtc(z.year, z.month, z.day - z.weekday, DEFAULT_TIMEZONE).toISOString()

  // Trust the stored driver_earnings — that's the figure the weekly payout cron will pay.
  // Only recompute when stored is missing/zero (so the UI always agrees with what hits the bank).
  const all = deliveries.map(d => ({ ...d, driver_earnings: deliveryEarnings(d) }))

  const today = all.filter(d => d.delivered_at && d.delivered_at >= todayStart).reduce((sum, d) => sum + d.driver_earnings, 0)
  const thisWeek = all.filter(d => d.delivered_at && d.delivered_at >= weekStart).reduce((sum, d) => sum + d.driver_earnings, 0)
  const allTime = all.reduce((sum, d) => sum + d.driver_earnings, 0)

  // Money already paid (or reserved) for this driver comes via TWO paths — both
  // must be subtracted from earnings, or the driver keeps seeing paid money as
  // "available":
  //  1) dd_payout_requests — on-demand instant-payout requests (reserve
  //     pending/approved, and count paid).
  //  2) dd_payout_items — the WEEKLY BATCH payouts. This is the main way drivers
  //     get paid; it was previously ignored here, so a batch-paid driver still
  //     saw their full lifetime earnings as available balance.
  const { total: totalPaidOut } = await driverPaidOut(svc, ddUser.id)
  const availableBalance = Math.max(0, Math.round((allTime - totalPaidOut) * 100) / 100)

  // Get referral credit
  const referralCredit = Number(ddUser.referral_credit) || 0

  return NextResponse.json({ today, thisWeek, allTime, availableBalance, referralCredit, deliveries: all })
}
