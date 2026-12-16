import { NextResponse } from 'next/server'
import { akcCustomer } from '@/lib/akc-auth'
import { marketUsdPer1000, solscanTx, SOLANA_CLUSTER } from '@/lib/akc-chain'

export const dynamic = 'force-dynamic'

/**
 * Everything the Withdraw card on /rewards needs: whether withdrawals are open
 * to this customer, how much they may withdraw, their linked wallet, the
 * limits, and their withdrawal history with Solscan links.
 */
export async function GET() {
  const ctx = await akcCustomer()
  if (!ctx) return NextResponse.json({ error: 'Sign in.' }, { status: 401 })
  const { svc, user } = ctx

  const [{ data: s }, { data: invite }, { data: wallet }, { data: withdrawable }, { data: rows }, market] = await Promise.all([
    svc.from('dd_akc_settings').select('withdrawals_enabled, invite_only, min_amount, daily_cap_per_user, hold_days').eq('id', true).maybeSingle(),
    svc.from('dd_akc_withdraw_invites').select('customer_id').eq('customer_id', user.id).maybeSingle(),
    svc.from('dd_akc_wallets').select('address, linked_at, cooldown_until').eq('customer_id', user.id).maybeSingle(),
    svc.rpc('dd_akc_withdrawable', { p_customer: user.id }),
    svc.from('dd_akc_withdrawals')
      .select('id, amount, address, status, signature, error, created_at, confirmed_at')
      .eq('customer_id', user.id)
      .order('created_at', { ascending: false })
      .limit(20),
    marketUsdPer1000(),
  ])

  const open = !!s?.withdrawals_enabled && (!s.invite_only || !!invite)
  return NextResponse.json({
    open,
    withdrawable: Number(withdrawable ?? 0),
    min_amount: Number(s?.min_amount ?? 10000),
    daily_cap: Number(s?.daily_cap_per_user ?? 50000),
    hold_days: Number(s?.hold_days ?? 14),
    wallet: wallet ?? null,
    cluster: SOLANA_CLUSTER,
    in_app_usd_per_1000: 1,
    market_usd_per_1000: market,
    withdrawals: (rows ?? []).map((r) => ({
      ...r,
      // The customer sees "Processing" for every in-flight state.
      display_status: r.status === 'confirmed' ? 'Sent' : r.status === 'rejected' ? 'Declined'
        : r.status === 'failed' ? 'Failed — AKC returned' : 'Processing',
      solscan: r.signature ? solscanTx(r.signature) : null,
    })),
  })
}
