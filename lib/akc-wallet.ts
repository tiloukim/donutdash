// AKC Phase 2 — proving a customer owns a Solana wallet. Server only.
//
// Phantom signs a plain-text message with the wallet's ed25519 key. We check
// that signature with Node's built-in ed25519 support, so no crypto package is
// added for this. A Solana address IS the base58 of the 32-byte public key.

import crypto from 'crypto'

const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
const B58_MAP = new Map([...B58].map((c, i) => [c, i]))

export const SOLANA_ADDRESS_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/

/** Decode base58 (Bitcoin alphabet). Returns null on any invalid character. */
export function base58Decode(s: string): Uint8Array | null {
  let n = BigInt(0)
  for (const c of s) {
    const v = B58_MAP.get(c)
    if (v === undefined) return null
    n = n * BigInt(58) + BigInt(v)
  }
  const bytes: number[] = []
  while (n > BigInt(0)) {
    bytes.unshift(Number(n % BigInt(256)))
    n = n / BigInt(256)
  }
  for (const c of s) {
    if (c !== '1') break
    bytes.unshift(0)
  }
  return Uint8Array.from(bytes)
}

/** The 32-byte public key behind a Solana address, or null if it is not one. */
export function solanaPublicKey(address: string): Uint8Array | null {
  if (!SOLANA_ADDRESS_RE.test(address)) return null
  const key = base58Decode(address)
  return key && key.length === 32 ? key : null
}

// DER prefix that wraps a raw 32-byte ed25519 public key as SPKI.
const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex')

/** True when `signature` (64 bytes) is `address`'s signature of `message`. */
export function verifyWalletSignature(address: string, message: string, signature: Uint8Array): boolean {
  const key = solanaPublicKey(address)
  if (!key || signature.length !== 64) return false
  try {
    const publicKey = crypto.createPublicKey({
      key: Buffer.concat([ED25519_SPKI_PREFIX, Buffer.from(key)]),
      format: 'der',
      type: 'spki',
    })
    return crypto.verify(null, Buffer.from(message, 'utf8'), publicKey, Buffer.from(signature))
  } catch {
    return false
  }
}

/** The exact text the customer signs. Names the site, the wallet, the account
 *  and a one-time nonce, so a signature cannot be replayed elsewhere. */
export function walletLinkMessage(opts: { address: string; customerId: string; nonce: string; issuedAt: string }) {
  return [
    'DonutDash wants you to link this Solana wallet to your account for AKC withdrawals.',
    '',
    `Wallet: ${opts.address}`,
    `Account: ${opts.customerId}`,
    `Nonce: ${opts.nonce}`,
    `Issued: ${opts.issuedAt}`,
    '',
    'Signing this message does not move any tokens or cost any fees.',
  ].join('\n')
}

/** Customer-facing sentence for each AKC_* error the database raises. */
export function withdrawalErrorMessage(dbMessage: string): { status: number; error: string } {
  const code = (dbMessage.match(/AKC_[A-Z_]+/) || [''])[0]
  const detail = dbMessage.split(':').slice(1).join(':').trim()
  switch (code) {
    case 'AKC_WITHDRAWALS_OFF': return { status: 403, error: 'AKC withdrawals are not open right now.' }
    case 'AKC_NOT_INVITED': return { status: 403, error: 'AKC withdrawals are invite-only for now.' }
    case 'AKC_NOT_ELIGIBLE': return { status: 403, error: 'Your account is not eligible yet. Withdrawals need a verified phone, an account at least 30 days old, and 3 completed orders.' }
    case 'AKC_NO_WALLET': return { status: 400, error: 'Link your Phantom wallet first.' }
    case 'AKC_WALLET_COOLDOWN': return { status: 403, error: `You changed your wallet recently. For your security, withdrawals to it open ${detail ? new Date(detail).toLocaleString('en-US') : 'soon'}.` }
    case 'AKC_BELOW_MIN': return { status: 400, error: `The minimum withdrawal is ${Number(detail || 10000).toLocaleString('en-US')} AKC.` }
    case 'AKC_INSUFFICIENT': return { status: 400, error: 'That is more than you can withdraw right now. AKC earned in the last 14 days, and bonus or converted AKC, cannot be withdrawn.' }
    case 'AKC_DAILY_CAP': return { status: 400, error: `That is over your daily limit. You can withdraw up to ${Number(detail || 0).toLocaleString('en-US')} AKC more today.` }
    case 'AKC_GLOBAL_CAP': return { status: 503, error: 'Withdrawals have reached today’s limit. Please try again tomorrow.' }
    case 'AKC_IDEMPOTENCY_CONFLICT': return { status: 409, error: 'Please refresh and try again.' }
    case 'AKC_NONCE_INVALID':
    case 'AKC_NONCE_EXPIRED': return { status: 400, error: 'That signing request expired. Please try linking your wallet again.' }
    case 'AKC_BAD_STATE': return { status: 409, error: 'That withdrawal has already moved on. Refresh to see its status.' }
    default: return { status: 500, error: 'Something went wrong. Please try again.' }
  }
}
