'use client'

/**
 * AKC Phase 2 — withdraw AKC to the customer's own Phantom wallet.
 *
 * Renders nothing unless the visitor is signed in AND withdrawals are open to
 * them (or they already have a wallet or history to see). Before every
 * withdrawal it shows the in-app value next to the market value, because on
 * chain AKC is worth far less than the fee credit it buys here, and a customer
 * must see that before they give the credit up.
 */

import { useEffect, useState } from 'react'
import { AKC_PER_DOLLAR, formatAkc } from '@/lib/akc'

interface Status {
  open: boolean
  withdrawable: number
  min_amount: number
  daily_cap: number
  hold_days: number
  cluster: 'devnet' | 'mainnet-beta'
  market_usd_per_1000: number | null
  wallet: { address: string; linked_at: string; cooldown_until: string | null } | null
  withdrawals: { id: string; amount: number; status: string; display_status: string; solscan: string | null; created_at: string }[]
}

interface PhantomProvider {
  isPhantom?: boolean
  connect: () => Promise<{ publicKey: { toString: () => string } }>
  signMessage: (msg: Uint8Array, encoding: 'utf8') => Promise<{ signature: Uint8Array }>
}

const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
function base58(bytes: Uint8Array): string {
  let n = BigInt('0x' + (Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('') || '0'))
  let out = ''
  while (n > BigInt(0)) { out = B58[Number(n % BigInt(58))] + out; n = n / BigInt(58) }
  for (const b of bytes) { if (b !== 0) break; out = '1' + out }
  return out
}

const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`
const usd = (n: number) => (n >= 0.01 ? `$${n.toFixed(2)}` : `$${n.toPrecision(2)}`)

export default function AkcWithdrawCard() {
  const [status, setStatus] = useState<Status | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [amount, setAmount] = useState('')
  const [confirming, setConfirming] = useState(false)
  const [attemptKey, setAttemptKey] = useState(() => crypto.randomUUID())

  const load = () =>
    fetch('/api/akc/withdrawals')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setStatus(d))
      .catch(() => setStatus(null))
  useEffect(() => { load() }, [])

  if (!status || (!status.open && !status.wallet && status.withdrawals.length === 0)) return null

  const phantom = (): PhantomProvider | null => {
    const w = window as unknown as { phantom?: { solana?: PhantomProvider } }
    return w.phantom?.solana?.isPhantom ? w.phantom.solana : null
  }

  async function linkWallet() {
    setError(''); setNotice('')
    const p = phantom()
    if (!p) { setError('Phantom wallet not found. Install the Phantom browser extension, then reload this page.'); return }
    setBusy(true)
    try {
      const { publicKey } = await p.connect()
      const address = publicKey.toString()
      const n = await fetch('/api/akc/wallet/nonce', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ address }),
      }).then((r) => r.json().then((d) => ({ ok: r.ok, d })))
      if (!n.ok) { setError(n.d.error || 'Could not start linking.'); return }
      const { signature } = await p.signMessage(new TextEncoder().encode(n.d.message), 'utf8')
      const v = await fetch('/api/akc/wallet/verify', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ address, nonce: n.d.nonce, signature: base58(signature) }),
      }).then((r) => r.json().then((d) => ({ ok: r.ok, d })))
      if (!v.ok) { setError(v.d.error || 'Could not link that wallet.'); return }
      setNotice(`Wallet ${short(address)} linked.`)
      await load()
    } catch {
      setError('Linking was cancelled in Phantom.')
    } finally {
      setBusy(false)
    }
  }

  const amt = Math.floor(Number(amount.replace(/,/g, '')) || 0)
  const inAppUsd = amt / AKC_PER_DOLLAR
  const marketUsd = status.market_usd_per_1000 != null ? (amt / 1000) * status.market_usd_per_1000 : null
  const amountOk = amt >= status.min_amount && amt <= status.withdrawable

  async function withdraw() {
    setBusy(true); setError(''); setNotice('')
    try {
      const r = await fetch('/api/akc/withdraw', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ amount: amt, idempotencyKey: attemptKey }),
      })
      const d = await r.json().catch(() => ({}))
      if (!r.ok) { setError(d.error || 'Withdrawal failed.'); return }
      setNotice(d.withdrawal?.status === 'approved'
        ? `${formatAkc(amt)} is on its way to your wallet.`
        : `${formatAkc(amt)} requested. We review each withdrawal and will text you when it is sent.`)
      setAmount(''); setConfirming(false); setAttemptKey(crypto.randomUUID())
      await load()
    } catch {
      // No response: keep the same key, so pressing again cannot withdraw twice.
      setError('No response. Press Withdraw again; you will not be charged twice.')
    } finally {
      setBusy(false)
    }
  }

  const coolingDown = status.wallet?.cooldown_until && new Date(status.wallet.cooldown_until) > new Date()

  return (
    <div style={{ background: '#fff', borderRadius: 14, border: '1px solid #E5E0F5', padding: 22, marginBottom: 18 }}>
      <p style={{ margin: 0, fontSize: 16, fontWeight: 800 }}>Withdraw AKC to your wallet</p>
      {status.cluster === 'devnet' && (
        <p style={{ margin: '4px 0 0', fontSize: 12, fontWeight: 700, color: '#B45309' }}>TEST MODE (Solana devnet) — no real tokens move.</p>
      )}

      {!status.wallet ? (
        <>
          <p style={{ fontSize: 13, color: '#666', lineHeight: 1.5 }}>
            Link your Phantom wallet to move AKC out of DonutDash. You&rsquo;ll sign a message to prove the wallet is
            yours. Signing is free and moves nothing.
          </p>
          <button onClick={() => void linkWallet()} disabled={busy}
            style={{ padding: '11px 18px', borderRadius: 8, border: 'none', background: '#1A1A2E', color: '#fff', fontWeight: 700, fontSize: 14, cursor: 'pointer' }}>
            {busy ? 'Waiting for Phantom…' : 'Link Phantom wallet'}
          </button>
        </>
      ) : (
        <>
          <p style={{ fontSize: 13, color: '#666', margin: '8px 0 12px' }}>
            Wallet <strong>{short(status.wallet.address)}</strong> ·{' '}
            <button onClick={() => void linkWallet()} disabled={busy}
              style={{ background: 'none', border: 'none', color: '#6D28D9', cursor: 'pointer', padding: 0, fontSize: 13 }}>change</button>
          </p>
          {coolingDown ? (
            <p style={{ fontSize: 13, color: '#92400E' }}>
              You changed your wallet recently. Withdrawals open {new Date(status.wallet.cooldown_until!).toLocaleString('en-US')}.
            </p>
          ) : !status.open ? (
            <p style={{ fontSize: 13, color: '#888' }}>Withdrawals are not open right now.</p>
          ) : (
            <>
              <p style={{ fontSize: 13, color: '#444', margin: '0 0 8px' }}>
                You can withdraw <strong>{formatAkc(status.withdrawable)}</strong> (minimum {formatAkc(status.min_amount)},
                up to {formatAkc(status.daily_cap)} a day). AKC earned in the last {status.hold_days} days, and bonus or
                converted AKC, stays in DonutDash.
              </p>
              <div style={{ display: 'flex', gap: 8 }}>
                <input inputMode="numeric" value={amount} placeholder={String(status.min_amount)}
                  onChange={(e) => { setAmount(e.target.value.replace(/[^\d,]/g, '')); setConfirming(false) }}
                  style={{ flex: 1, padding: '10px 12px', borderRadius: 8, border: '1px solid #ddd', fontSize: 16 }} />
                <button onClick={() => setAmount(String(status.withdrawable))}
                  style={{ padding: '0 12px', borderRadius: 8, border: '1px solid #ddd', background: '#fff', cursor: 'pointer', fontSize: 13 }}>Max</button>
              </div>

              {amt > 0 && (
                <div style={{ marginTop: 12, padding: 12, borderRadius: 10, background: '#FFFBEB', border: '1px solid #FDE68A', fontSize: 13, lineHeight: 1.6 }}>
                  <div>In DonutDash, {formatAkc(amt)} = <strong>{usd(inAppUsd)}</strong> off fees.</div>
                  <div>On the market today it sells for about{' '}
                    <strong>{marketUsd != null ? usd(marketUsd) : 'an unknown amount'}</strong>.</div>
                  <div style={{ color: '#92400E', marginTop: 4 }}>Withdrawn AKC cannot be brought back into DonutDash.</div>
                </div>
              )}

              {!confirming ? (
                <button onClick={() => setConfirming(true)} disabled={!amountOk || busy}
                  style={{ marginTop: 12, width: '100%', padding: 12, borderRadius: 8, border: 'none', fontWeight: 700, fontSize: 14,
                    background: amountOk ? '#6D28D9' : '#DDD6FE', color: '#fff', cursor: amountOk ? 'pointer' : 'default' }}>
                  Withdraw
                </button>
              ) : (
                <div style={{ marginTop: 12, display: 'flex', gap: 8 }}>
                  <button onClick={() => void withdraw()} disabled={busy}
                    style={{ flex: 1, padding: 12, borderRadius: 8, border: 'none', background: '#6D28D9', color: '#fff', fontWeight: 700, cursor: 'pointer' }}>
                    {busy ? 'Sending…' : `Yes, withdraw ${formatAkc(amt)} to ${short(status.wallet.address)}`}
                  </button>
                  <button onClick={() => setConfirming(false)} disabled={busy}
                    style={{ padding: '0 14px', borderRadius: 8, border: '1px solid #ddd', background: '#fff', cursor: 'pointer' }}>Cancel</button>
                </div>
              )}
            </>
          )}
        </>
      )}

      {error && <p style={{ color: '#DC2626', fontSize: 13, marginBottom: 0 }}>{error}</p>}
      {notice && <p style={{ color: '#047857', fontSize: 13, marginBottom: 0 }}>{notice}</p>}

      {status.withdrawals.length > 0 && (
        <div style={{ marginTop: 16, borderTop: '1px solid #f0f0f0', paddingTop: 10 }}>
          {status.withdrawals.map((w) => (
            <div key={w.id} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, padding: '5px 0' }}>
              <span>{new Date(w.created_at).toLocaleDateString('en-US')} · {formatAkc(w.amount)}</span>
              <span style={{ color: w.status === 'confirmed' ? '#047857' : w.status === 'failed' || w.status === 'rejected' ? '#92400E' : '#666' }}>
                {w.solscan ? <a href={w.solscan} target="_blank" rel="noreferrer" style={{ color: 'inherit' }}>{w.display_status}</a> : w.display_status}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
