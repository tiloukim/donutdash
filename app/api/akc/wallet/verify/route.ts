import { NextRequest, NextResponse } from 'next/server'
import { akcCustomer } from '@/lib/akc-auth'
import { base58Decode, verifyWalletSignature, withdrawalErrorMessage } from '@/lib/akc-wallet'
import { sendSMS } from '@/lib/sms'

export const dynamic = 'force-dynamic'

/**
 * Step 2 of linking a wallet: check Phantom's signature of the message from
 * step 1, then link the address. The message is read back from the database,
 * never taken from the request, so the customer can only have signed what we
 * issued. Changing to a different wallet starts the withdrawal cooldown, and
 * every link is texted to the phone on the account.
 */
export async function POST(req: NextRequest) {
  const ctx = await akcCustomer()
  if (!ctx) return NextResponse.json({ error: 'Sign in to link a wallet.' }, { status: 401 })

  const body = await req.json().catch(() => ({}))
  const address = String(body?.address ?? '').trim()
  const nonce = String(body?.nonce ?? '').trim()
  // Phantom returns the signature as bytes; the page sends them base58-encoded.
  const signature = base58Decode(String(body?.signature ?? ''))
  if (!address || !nonce || !signature) {
    return NextResponse.json({ error: 'Missing signature. Please try again.' }, { status: 400 })
  }

  const { data: n } = await ctx.svc
    .from('dd_akc_wallet_nonces')
    .select('message, customer_id, address')
    .eq('nonce', nonce)
    .maybeSingle()
  if (!n || n.customer_id !== ctx.user.id || n.address !== address) {
    return NextResponse.json({ error: 'That signing request is not valid. Please start again.' }, { status: 400 })
  }
  if (!verifyWalletSignature(address, n.message, signature)) {
    return NextResponse.json({ error: 'The signature did not match this wallet.' }, { status: 400 })
  }

  const { data: before } = await ctx.svc
    .from('dd_akc_wallets').select('address').eq('customer_id', ctx.user.id).maybeSingle()

  const { data: wallet, error } = await ctx.svc.rpc('dd_akc_link_wallet', {
    p_customer: ctx.user.id, p_address: address, p_nonce: nonce,
  })
  if (error) {
    const m = withdrawalErrorMessage(error.message)
    return NextResponse.json({ error: m.error }, { status: m.status })
  }

  if (ctx.user.phone && before?.address !== address) {
    const short = `${address.slice(0, 4)}…${address.slice(-4)}`
    const text = before
      ? `DonutDash: your AKC withdrawal wallet was changed to ${short}. Withdrawals to it open in 48 hours. If this wasn't you, contact support now.`
      : `DonutDash: wallet ${short} is now linked for AKC withdrawals. If this wasn't you, contact support now.`
    sendSMS(ctx.user.phone, text).catch(() => {})
  }

  return NextResponse.json({ wallet })
}
