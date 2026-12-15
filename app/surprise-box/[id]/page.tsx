'use client'

import { useEffect, useState } from 'react'
import { useParams } from 'next/navigation'
import Link from 'next/link'
import Navbar from '@/components/Navbar'
import SquarePaymentForm from '@/components/SquarePaymentForm'
import { useAuth } from '@/lib/auth-context'
import {
  SURPRISE_BOX_FEE, SURPRISE_BOX_MAX_PER_ORDER, surpriseBoxServiceFee, formatPickupWindow, isPickupLaterDay, type PublicSurpriseDrop,
} from '@/lib/surprise-boxes'
import { MARKETING_SMS_WORDING } from '@/lib/marketing-wording'

const money = (v: number) => Math.round(v * 100) / 100

export default function SurpriseBoxCheckoutPage() {
  const { id } = useParams<{ id: string }>()
  const { user, supabase, refreshUser } = useAuth()
  const [drop, setDrop] = useState<PublicSurpriseDrop | null>(null)
  const [loading, setLoading] = useState(true)
  // Fee settings from the server, so the breakdown matches what checkout charges.
  const [feeCfg, setFeeCfg] = useState<{ fee: number; processor: { pct: number; flat: number }; taxable: boolean } | null>(null)
  const [quantity, setQuantity] = useState(1)
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)
  // Same idempotency rule as /checkout: keep the key across a lost response,
  // replace it after a server-returned error (no charge went through).
  const [checkoutKey, setCheckoutKey] = useState(() => crypto.randomUUID())
  const [guestName, setGuestName] = useState('')
  const [guestPhone, setGuestPhone] = useState('')
  const [guestEmail, setGuestEmail] = useState('')
  // Optional, separate opt-in for promotional texts (not the order updates).
  const [guestMarketing, setGuestMarketing] = useState(false)
  const [guestSubmitting, setGuestSubmitting] = useState(false)
  const [guestError, setGuestError] = useState('')

  useEffect(() => {
    fetch(`/api/surprise-boxes?id=${encodeURIComponent(id)}`)
      .then((r) => (r.ok ? r.json() : { drops: [] }))
      .then((d) => { setDrop(d.drops?.[0] ?? null); if (typeof d.fee === 'number' && d.processor) setFeeCfg({ fee: d.fee, processor: d.processor, taxable: d.taxable !== false }) })
      .catch(() => setDrop(null))
      .finally(() => setLoading(false))
  }, [id])

  const maxQty = drop ? Math.min(SURPRISE_BOX_MAX_PER_ORDER, drop.left) : 1
  const subtotal = drop ? money(drop.price * quantity) : 0
  const taxRate = feeCfg?.taxable !== false && drop?.shop.tax_rate ? Number(drop.shop.tax_rate) / 100 : 0
  const serviceFee = surpriseBoxServiceFee({
    keepPerBox: feeCfg?.fee ?? SURPRISE_BOX_FEE, quantity, subtotal, taxRate,
    processor: feeCfg?.processor ?? { pct: 2.6, flat: 0.15 },
  })
  const tax = money((subtotal + serviceFee) * taxRate)
  const total = money(subtotal + serviceFee + tax)

  const handleContinueAsGuest = async () => {
    if (!guestName.trim()) { setGuestError('Please enter your name.'); return }
    if (!guestPhone.trim()) { setGuestError('Please enter a phone number so the shop can reach you.'); return }
    setGuestSubmitting(true)
    setGuestError('')
    try {
      const { error: anonErr } = await supabase.auth.signInAnonymously()
      if (anonErr) { setGuestError('Guest checkout is unavailable right now. Please sign in instead.'); return }
      const res = await fetch('/api/auth/guest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: guestName.trim(), phone: guestPhone.trim(), marketing_sms: guestMarketing }),
      })
      const data = await res.json()
      if (!res.ok) { setGuestError(data.error || 'Could not start guest checkout. Please try again.'); return }
      await refreshUser()
    } catch {
      setGuestError('Something went wrong. Please try again.')
    } finally {
      setGuestSubmitting(false)
    }
  }

  const handleTokenize = async (token: string) => {
    if (!drop) return
    setSubmitting(true)
    setError('')
    try {
      const res = await fetch('/api/surprise-boxes/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          dropId: drop.id,
          quantity,
          sourceId: token,
          idempotencyKey: checkoutKey,
          customer_email: guestEmail.trim() || null,
        }),
      })
      const data = await res.json()
      if (!res.ok) {
        setError(data.error || 'Payment failed. Please try again.')
        setCheckoutKey(crypto.randomUUID())
        return
      }
      if (data.orderId) window.location.href = `/orders/${data.orderId}`
    } catch {
      setError('Something went wrong. Please try again.')
    } finally {
      setSubmitting(false)
    }
  }

  const card = { background: 'white', borderRadius: 14, border: '1px solid #f0f0f0', padding: '1.25rem', marginBottom: '1rem' } as const
  const input = { width: '100%', padding: '0.85rem 1rem', borderRadius: 10, border: '1px solid #ddd', fontSize: '1rem', outline: 'none' } as const
  const label = { display: 'block', fontSize: '0.85rem', fontWeight: 600, color: '#444', marginBottom: '0.35rem' } as const
  const row = { display: 'flex', justifyContent: 'space-between', fontSize: 14, color: '#444', padding: '3px 0' } as const

  return (
    <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column' }}>
      <Navbar />
      <main style={{ flex: 1, padding: '2rem 1rem 4rem' }}>
        <div style={{ maxWidth: 520, margin: '0 auto' }}>
          {loading ? (
            <div style={{ height: 220, background: '#f5f5f5', borderRadius: 14 }} />
          ) : !drop ? (
            <div style={{ textAlign: 'center', padding: '4rem 1rem' }}>
              <div style={{ fontSize: '3.5rem' }}>🎁</div>
              <h1 style={{ fontSize: '1.4rem', fontWeight: 800, margin: '0.5rem 0' }}>These boxes are gone</h1>
              <p style={{ color: '#888', marginBottom: '1.5rem' }}>They sold out or the pickup time has passed.</p>
              <Link href="/" style={{ background: '#FF1493', color: 'white', padding: '0.75rem 2rem', borderRadius: 10, fontWeight: 600 }}>
                See other shops
              </Link>
            </div>
          ) : (
            <>
              <h1 style={{ fontSize: '1.6rem', fontWeight: 800, color: '#1A1A2E', margin: '0 0 1rem' }}>
                🎁 Surprise Box
              </h1>

              <div style={card}>
                <div style={{ fontSize: 17, fontWeight: 800, color: '#1A1A2E' }}>{drop.shop.name}</div>
                {drop.shop.address && (
                  <div style={{ fontSize: 13, color: '#777', marginTop: 2 }}>
                    {drop.shop.address}{drop.shop.city ? `, ${drop.shop.city}` : ''}
                  </div>
                )}
                <div style={{ fontSize: 14, color: '#333', marginTop: 10 }}>
                  🕒 Pick up <strong>{formatPickupWindow(drop.pickup_start, drop.pickup_end, drop.shop.timezone)}</strong>
                </div>
                {isPickupLaterDay(drop.pickup_start, drop.shop.timezone) && (
                  <div style={{ fontSize: 13, color: '#B45309', background: '#FFF8F0', borderRadius: 8, padding: '6px 10px', marginTop: 8 }}>
                    These are today&rsquo;s donuts, held for you to pick up tomorrow.
                  </div>
                )}
                {drop.note && <div style={{ fontSize: 14, color: '#555', marginTop: 6 }}>{drop.note}</div>}
                <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, marginTop: 10 }}>
                  <span style={{ fontSize: 22, fontWeight: 800 }}>${drop.price.toFixed(2)}</span>
                  {drop.worth != null && <span style={{ color: '#888', fontSize: 14 }}>worth <s>${drop.worth.toFixed(0)}+</s></span>}
                  <span style={{ marginLeft: 'auto', fontSize: 13, fontWeight: 700, color: drop.left <= 2 ? '#DC2626' : '#16A34A' }}>
                    {drop.left} left
                  </span>
                </div>
                <p style={{ fontSize: 12.5, color: '#888', margin: '12px 0 0' }}>
                  Contents are a surprise — whatever the shop has left today. Pickup only. Please pick up
                  during the window; missed pickups can&rsquo;t be refunded.
                </p>
              </div>

              {!user ? (
                <div style={card}>
                  <div style={{ fontWeight: 700, marginBottom: 12 }}>Check out as a guest</div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
                    <div>
                      <label style={label}>Name</label>
                      <input value={guestName} onChange={(e) => setGuestName(e.target.value)} placeholder="Your name" style={input} />
                    </div>
                    <div>
                      <label style={label}>Mobile phone</label>
                      <input type="tel" value={guestPhone} onChange={(e) => setGuestPhone(e.target.value)} placeholder="(903) 555-1234" style={input} />
                    </div>
                    <div>
                      <label style={label}>Email <span style={{ color: '#999', fontWeight: 400 }}>(optional, for your receipt)</span></label>
                      <input type="email" value={guestEmail} onChange={(e) => setGuestEmail(e.target.value)} placeholder="you@example.com" style={input} />
                    </div>
                    <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8, fontSize: '0.78rem', color: '#555', lineHeight: 1.5, cursor: 'pointer' }}>
                      <input type="checkbox" checked={guestMarketing} onChange={e => setGuestMarketing(e.target.checked)}
                        style={{ marginTop: 3, accentColor: '#FF1493', width: 16, height: 16, flexShrink: 0 }} />
                      <span>{MARKETING_SMS_WORDING}</span>
                    </label>
                    {guestError && <p style={{ color: '#DC2626', fontSize: '0.85rem', margin: 0 }}>{guestError}</p>}
                    <button
                      type="button"
                      onClick={handleContinueAsGuest}
                      disabled={guestSubmitting}
                      style={{
                        width: '100%', padding: '0.95rem', borderRadius: 12, border: 'none',
                        background: guestSubmitting ? '#ccc' : '#FF1493', color: 'white',
                        fontWeight: 700, fontSize: '1.02rem', cursor: guestSubmitting ? 'wait' : 'pointer',
                      }}
                    >
                      {guestSubmitting ? 'One moment…' : 'Continue as guest'}
                    </button>
                    <p style={{ textAlign: 'center', color: '#888', fontSize: '0.9rem', margin: 0 }}>
                      Have an account? <Link href="/login" style={{ color: '#FF1493', fontWeight: 600 }}>Sign in</Link>
                    </p>
                  </div>
                </div>
              ) : (
                <>
                  <div style={card}>
                    {maxQty > 1 && (
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
                        <span style={{ fontWeight: 600 }}>Boxes</span>
                        <div style={{ display: 'flex', gap: 8 }}>
                          {Array.from({ length: maxQty }, (_, i) => i + 1).map((n) => (
                            <button
                              key={n}
                              type="button"
                              onClick={() => setQuantity(n)}
                              style={{
                                width: 44, height: 40, borderRadius: 10, fontWeight: 700, cursor: 'pointer',
                                border: quantity === n ? '2px solid #FF1493' : '1px solid #ddd',
                                background: quantity === n ? '#FFF0F7' : 'white', color: '#1A1A2E',
                              }}
                            >
                              {n}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                    <div style={row}><span>{quantity}× Surprise Box</span><span>${subtotal.toFixed(2)}</span></div>
                    <div style={row}><span>Service fee</span><span>${serviceFee.toFixed(2)}</span></div>
                    {tax > 0 && <div style={row}><span>Tax</span><span>${tax.toFixed(2)}</span></div>}
                    <div style={{ ...row, fontWeight: 800, fontSize: 16, color: '#1A1A2E', borderTop: '1px solid #f0f0f0', marginTop: 6, paddingTop: 8 }}>
                      <span>Total</span><span>${total.toFixed(2)}</span>
                    </div>
                  </div>

                  {error && (
                    <div style={{ background: '#F8D7DA', borderRadius: 10, padding: '0.85rem 1rem', marginBottom: '1rem', fontSize: '0.9rem', color: '#721C24' }}>
                      {error}
                    </div>
                  )}

                  <SquarePaymentForm total={total} loading={submitting} onError={setError} onTokenize={handleTokenize} />
                  <p style={{ textAlign: 'center', fontSize: 12, color: '#9CA3AF', marginTop: 12 }}>
                    🔒 Secure payment · powered by Square
                  </p>
                </>
              )}
            </>
          )}
        </div>
      </main>
    </div>
  )
}
