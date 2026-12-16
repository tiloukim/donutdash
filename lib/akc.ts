// AngkorCoin (AKC) rewards — Phase 1 (off-chain points).
//
// Earning, refund clawback and restoring AKC on cancelled orders all happen
// in the database (trigger dd_akc_order_sync, supabase/akc-rewards.sql). This
// file only covers what the app needs: reading a balance and working out how
// much AKC an online checkout may spend.
//
// Keep the rates in sync with supabase/akc-rewards.sql.

import type { SupabaseClient } from '@supabase/supabase-js'

/** AKC earned per $1 of order subtotal. */
export const AKC_EARN_PER_DOLLAR = 10
/** AKC needed for $1.00 off. */
export const AKC_PER_DOLLAR = 1000
/** AKC needed for 1 cent off. */
export const AKC_PER_CENT = AKC_PER_DOLLAR / 100

export async function getAkcBalance(svc: SupabaseClient, customerId: string): Promise<{
  balance: number
  lifetime_earned: number
  lifetime_redeemed: number
}> {
  const { data } = await svc
    .from('dd_akc_accounts')
    .select('balance, lifetime_earned, lifetime_redeemed')
    .eq('customer_id', customerId)
    .maybeSingle()
  return {
    balance: Number(data?.balance ?? 0),
    lifetime_earned: Number(data?.lifetime_earned ?? 0),
    lifetime_redeemed: Number(data?.lifetime_redeemed ?? 0),
  }
}

/**
 * How much AKC an order may spend, and what it takes off.
 *
 * AKC only covers DonutDash's own fees (delivery + service fee) minus any
 * promo already applied, so the discount always comes out of the platform's
 * share and never out of the shop's payout or the driver's pay. Used by both
 * the checkout page (display) and the checkout route (the real charge), so the
 * two cannot disagree.
 */
export function quoteAkcCredit(opts: {
  /** AKC the customer asked to use (the most they agreed to). */
  requested: number
  balance: number
  deliveryFee: number
  serviceFee: number
  promoDiscount: number
}): { akc: number; discount: number } {
  const capCents = Math.max(
    0,
    Math.round((opts.deliveryFee + opts.serviceFee - opts.promoDiscount) * 100),
  )
  const usableAkc = Math.max(0, Math.min(Math.floor(opts.requested), Math.floor(opts.balance)))
  const cents = Math.min(Math.floor(usableAkc / AKC_PER_CENT), capCents)
  return { akc: cents * AKC_PER_CENT, discount: cents / 100 }
}

export const formatAkc = (n: number) => `${Math.round(n).toLocaleString('en-US')} AKC`

/** What a completed sale earned, in the `{ earned, balance, tier }` shape the
 *  register app already reads for its old loyalty points. */
export interface AkcEarnResult {
  earned: number
  balance: number
  tier: 'AKC'
}

export async function readAkcEarn(
  svc: SupabaseClient,
  orderId: string,
  customerId: string,
): Promise<AkcEarnResult | null> {
  const { data: row } = await svc
    .from('dd_akc_ledger')
    .select('amount, customer_id')
    .eq('idempotency_key', `earn:${orderId}`)
    .maybeSingle()
  // Earned by a different customer (re-attached sale): nothing for this one.
  if (!row || row.customer_id !== customerId) return null
  const { balance } = await getAkcBalance(svc, customerId)
  return { earned: Number(row.amount), balance, tier: 'AKC' }
}
