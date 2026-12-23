// Payout providers.
//
// Today every payout is manual: an admin pays the ambassador outside
// DonutDash (Zelle, PayPal, check…) and then records it here. The database
// side (dd_amb_create_payout / dd_amb_mark_payout_paid) is the source of
// truth; a provider only decides how the money leaves.
//
// To add Stripe Connect later: implement StripeConnectProvider.send() with a
// Transfer to the ambassador's connected account (dd_ambassadors.stripe_account_id),
// store the transfer id in dd_ambassador_payouts.provider_payload, and call
// dd_amb_mark_payout_paid from the transfer.paid webhook — never from the
// request that created the transfer. Until then send() refuses, so nothing
// can initiate a real payment by accident.

export type PayoutMethod = 'manual' | 'paypal' | 'zelle' | 'check' | 'stripe_connect'

export const PAYOUT_METHODS: readonly PayoutMethod[] = ['manual', 'paypal', 'zelle', 'check', 'stripe_connect']

export interface PayoutRequest {
  payoutId: string
  ambassadorId: string
  amountCents: number
  destination: string | null
}

export type PayoutSendResult =
  | { kind: 'recorded_externally' }                       // admin already paid; just record it
  | { kind: 'submitted'; providerRef: string }            // async; wait for webhook
  | { kind: 'refused'; reason: string }

export interface PayoutProvider {
  readonly method: PayoutMethod
  /** True when the admin pays outside DonutDash and records a reference. */
  readonly isManual: boolean
  send(req: PayoutRequest): Promise<PayoutSendResult>
}

class ManualProvider implements PayoutProvider {
  readonly isManual = true
  readonly method: PayoutMethod
  constructor(method: PayoutMethod) { this.method = method }
  async send(): Promise<PayoutSendResult> {
    return { kind: 'recorded_externally' }
  }
}

class StripeConnectProvider implements PayoutProvider {
  readonly method = 'stripe_connect' as const
  readonly isManual = false
  async send(): Promise<PayoutSendResult> {
    return { kind: 'refused', reason: 'Stripe Connect payouts are not enabled yet. Pay manually and record the payout.' }
  }
}

export function isPayoutMethod(v: unknown): v is PayoutMethod {
  return typeof v === 'string' && (PAYOUT_METHODS as readonly string[]).includes(v)
}

export function getPayoutProvider(method: PayoutMethod): PayoutProvider {
  return method === 'stripe_connect' ? new StripeConnectProvider() : new ManualProvider(method)
}
