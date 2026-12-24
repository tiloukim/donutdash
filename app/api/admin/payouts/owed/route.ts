import { NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { canAccessAdminPortal, isAdmin } from '@/lib/admin-auth'
import { BASE_DELIVERY_PAY, PER_MILE_PAY, SHOP_PAYABLE_ORDER_FILTER, resolveCommissionRate, taxAfterRefund } from '@/lib/constants'
import { fetchAllRows } from '@/lib/supabase/fetch-all'
import { DEFAULT_TIMEZONE, zonedParts } from '@/lib/timezone'

export const dynamic = 'force-dynamic'

// GET /api/admin/payouts/owed
//
// Reconciliation view: what the platform currently owes out — to drivers,
// to shops, and for tax remittance. Returns a single struct the UI can
// render as cards. Payments run through Square, so the platform's cash
// position lives in the Square dashboard (not polled here); this endpoint
// reports the obligations side of the ledger only.

export async function GET() {
  const auth = await createClient()
  const { data: { user } } = await auth.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const svc = createServiceClient()
  const { data: ddUser } = await svc.from('dd_users').select('role').eq('auth_id', user.id).maybeSingle()
  // Sensitive financial reconciliation — admin + general only. Field
  // and marketing managers shouldn't see platform cash position.
  if (!ddUser || !canAccessAdminPortal(ddUser.role) || !(isAdmin(ddUser.role) || ddUser.role === 'general_manager')) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  // Driver owed — sum delivered driver_earnings minus already-paid
  // payout_items (user_type='driver', status='paid') minus already-paid
  // payout_requests (status='paid').
  //
  // All of these are all-time sums, so every read is paged — a single
  // select stops at 1,000 rows and would understate what is owed.
  const taxYear = zonedParts(new Date(), DEFAULT_TIMEZONE).year
  type Delivery = { id: string; driver_id: string | null; driver_earnings: number | null; base_pay: number | null; distance_miles: number | null; order: { tip?: number } | null }
  const [deliveries, driverItems, paidRequests] = await Promise.all([
    fetchAllRows<Delivery>((a, b) => svc.from('dd_deliveries')
      .select('id, driver_id, driver_earnings, base_pay, distance_miles, order:dd_orders(tip)')
      .eq('status', 'delivered')
      .order('id').range(a, b) as unknown as PromiseLike<{ data: Delivery[] | null; error: { message: string } | null }>),
    fetchAllRows<{ amount: number }>((a, b) => svc.from('dd_payout_items')
      .select('id, amount, user_type, status')
      .eq('user_type', 'driver')
      .eq('status', 'paid')
      .order('id').range(a, b)),
    fetchAllRows<{ amount: number; role: string }>((a, b) => svc.from('dd_payout_requests')
      .select('id, amount, role, status')
      .eq('status', 'paid')
      .order('id').range(a, b)),
  ])

  const totalDriverEarned = deliveries.reduce((sum, d) => {
    const stored = Number(d.driver_earnings) || 0
    if (stored > 0) return sum + stored
    // Legacy fallback for rows that never got snapshotted earnings
    const basePay = Number(d.base_pay) || BASE_DELIVERY_PAY
    const tip = Number(d.order?.tip || 0)
    const miles = Number(d.distance_miles) || 0
    return sum + +(basePay + miles * PER_MILE_PAY + tip).toFixed(2)
  }, 0)
  const totalDriverPaidViaBatches = driverItems.reduce((s, p) => s + Number(p.amount), 0)
  const totalDriverPaidViaInstant = paidRequests
    .filter(p => p.role === 'driver')
    .reduce((s, p) => s + Number(p.amount), 0)
  const driverOwed = Math.max(0, +(totalDriverEarned - totalDriverPaidViaBatches - totalDriverPaidViaInstant).toFixed(2))

  // 3) Sales tax collected, all time (delivery+pickup only — walk-ins remit
  // their own tax directly via the shop's POS records). Refund-
  // proportional adjustment to match the rest of the accounting code.
  const ordersForTax = await fetchAllRows<{ tax: number | null; total: number | null; refund_amount: number | null }>((a, b) => svc.from('dd_orders')
    .select('id, tax, total, refund_amount')
    .neq('status', 'cancelled')
    .in('order_type', ['delivery', 'pickup'])
    .order('id').range(a, b))
  const totalTaxCollected = ordersForTax.reduce((sum, o) => sum + taxAfterRefund(o), 0)
  // Less everything already moved to the tax account (the Tax Center's
  // Transfer button). All-time on both sides, the same rule as the weekly
  // set-aside reminder: a January transfer for December's tax must offset
  // December, which a this-year-only window would get wrong.
  const taxMoved = (await fetchAllRows<{ amount: number }>((a, b) => svc.from('dd_tax_transfers')
    .select('id, amount').order('id').range(a, b)))
    .reduce((s, t) => s + Number(t.amount || 0), 0)
  const taxOwed = Math.max(0, +(totalTaxCollected - taxMoved).toFixed(2))

  // 4) Shop owed — what shops haven't been paid out yet (similar
  // pattern, shop_owner side of the same payout tables).
  const ordersForShop = await fetchAllRows<{ subtotal: number | null; total: number | null; refund_amount: number | null; commission_pct: number | null; shop_id: string }>((a, b) => svc.from('dd_orders')
    .select('id, subtotal, total, refund_amount, commission_pct, shop_id')
    .or(SHOP_PAYABLE_ORDER_FILTER)
    .in('order_type', ['delivery', 'pickup'])
    .order('id').range(a, b))
  const totalShopEarned = ordersForShop.reduce((sum, o) => {
    const subtotal = Number(o.subtotal || 0)
    const total = Number(o.total || 0)
    const refund = Number(o.refund_amount || 0)
    const refundRatio = refund > 0 && total > 0 ? Math.min(refund / total, 1) : 0
    const effSub = Math.max(0, subtotal * (1 - refundRatio))
    // Same rate rule as payouts and shop earnings (order snapshot, else default).
    return sum + effSub * (1 - resolveCommissionRate(o))
  }, 0)
  const totalShopPaidViaBatches = (await fetchAllRows<{ amount: number }>((a, b) => svc.from('dd_payout_items')
    .select('id, amount')
    .eq('user_type', 'shop_owner')
    .eq('status', 'paid')
    .order('id').range(a, b)))
    .reduce((s, p) => s + Number(p.amount), 0)
  // Payments run through Square (no auto-transfer to shops), so shops are
  // paid via the batch payout system: shop_owed = earned − paid-via-batches.
  const shopOwed = Math.max(0, +(totalShopEarned - totalShopPaidViaBatches).toFixed(2))

  const totalObligations = +(driverOwed + taxOwed + shopOwed).toFixed(2)

  return NextResponse.json({
    obligations: {
      driver_owed: driverOwed,
      driver_total_earned: +totalDriverEarned.toFixed(2),
      driver_paid_via_batches: +totalDriverPaidViaBatches.toFixed(2),
      driver_paid_via_instant: +totalDriverPaidViaInstant.toFixed(2),
      tax_owed: taxOwed,
      tax_collected: +totalTaxCollected.toFixed(2),
      tax_moved: +taxMoved.toFixed(2),
      tax_year: taxYear,
      shop_owed: shopOwed, // Should be ~$0 for Connect-enabled shops
    },
    net_position: {
      total_obligations: totalObligations,
      note: 'Total earmarked against platform cash (driver payouts + tax remittance + shop payouts). Live platform cash is held in the Square account — check the Square dashboard for the balance.',
    },
  })
}
