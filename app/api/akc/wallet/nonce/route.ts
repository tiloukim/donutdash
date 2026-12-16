import { NextRequest, NextResponse } from 'next/server'
import crypto from 'crypto'
import { akcCustomer } from '@/lib/akc-auth'
import { SOLANA_ADDRESS_RE, solanaPublicKey, walletLinkMessage } from '@/lib/akc-wallet'
import { checkRateLimit } from '@/lib/rate-limit'

export const dynamic = 'force-dynamic'

/**
 * Step 1 of linking a wallet: issue a one-time message for Phantom to sign.
 * The message names the wallet, the account and a nonce that expires in
 * 10 minutes, so the signature proves ownership once and cannot be reused.
 */
export async function POST(req: NextRequest) {
  const ctx = await akcCustomer()
  if (!ctx) return NextResponse.json({ error: 'Sign in to link a wallet.' }, { status: 401 })

  const { allowed } = await checkRateLimit(`akc-nonce:${ctx.user.id}`, 10, 60 * 60_000)
  if (!allowed) return NextResponse.json({ error: 'Too many tries. Try again in an hour.' }, { status: 429 })

  const body = await req.json().catch(() => ({}))
  const address = String(body?.address ?? '').trim()
  if (!SOLANA_ADDRESS_RE.test(address) || !solanaPublicKey(address)) {
    return NextResponse.json({ error: 'That is not a Solana wallet address.' }, { status: 400 })
  }

  const nonce = crypto.randomBytes(16).toString('hex')
  const issuedAt = new Date().toISOString()
  const message = walletLinkMessage({ address, customerId: ctx.user.id, nonce, issuedAt })

  const { error } = await ctx.svc.from('dd_akc_wallet_nonces').insert({
    nonce,
    customer_id: ctx.user.id,
    address,
    message,
    expires_at: new Date(Date.now() + 10 * 60_000).toISOString(),
  })
  if (error) return NextResponse.json({ error: 'Could not start linking. Try again.' }, { status: 500 })

  return NextResponse.json({ nonce, message })
}
