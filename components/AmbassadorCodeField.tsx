'use client'

import { useState } from 'react'

/**
 * Optional ambassador referral code at checkout. Collapsed by default so it
 * does not compete with the promo code. The server re-checks the code when
 * the order is placed; this only confirms it to the customer.
 */
export default function AmbassadorCodeField({ onChange }: { onChange: (code: string | null) => void }) {
  const [open, setOpen] = useState(false)
  const [input, setInput] = useState('')
  const [applied, setApplied] = useState<{ code: string; ambassador: string } | null>(null)
  const [error, setError] = useState('')
  const [checking, setChecking] = useState(false)

  async function apply() {
    const code = input.trim()
    if (!code) return
    setChecking(true)
    setError('')
    try {
      const res = await fetch(`/api/ambassador/code?code=${encodeURIComponent(code)}`)
      const data = await res.json().catch(() => ({}))
      if (data.valid) {
        setApplied({ code: data.code, ambassador: data.ambassador })
        onChange(data.code)
      } else {
        setError(res.status === 429 ? 'Too many attempts — try again in a minute.' : 'That referral code is not valid.')
      }
    } catch {
      setError('Could not check the code. You can still place your order.')
    } finally {
      setChecking(false)
    }
  }

  if (applied) {
    return (
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '0.7rem 1rem', borderRadius: 10, background: '#FFF8F0', border: '1px solid #FFD9A8', marginBottom: '1.5rem' }}>
        <span style={{ fontSize: '0.88rem', color: '#7A4A00' }}>
          🤝 Referred by <strong>{applied.ambassador}</strong> ({applied.code})
        </span>
        <button type="button" onClick={() => { setApplied(null); setInput(''); onChange(null) }}
          style={{ background: 'none', border: 'none', color: '#7A4A00', fontSize: '0.82rem', fontWeight: 600, cursor: 'pointer', textDecoration: 'underline' }}>
          Remove
        </button>
      </div>
    )
  }

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)}
        style={{ background: 'none', border: 'none', padding: 0, margin: '-0.75rem 0 1.5rem', color: '#FF8C00', fontSize: '0.88rem', fontWeight: 600, cursor: 'pointer' }}>
        Have a referral code?
      </button>
    )
  }

  return (
    <div style={{ marginBottom: '1.5rem' }}>
      <label htmlFor="amb-code" style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, color: '#1A1A2E', marginBottom: 6 }}>
        Referral code
      </label>
      <div style={{ display: 'flex', gap: '0.75rem' }}>
        <input
          id="amb-code"
          type="text"
          autoComplete="off"
          placeholder="e.g. AMBK7Q2M"
          value={input}
          maxLength={24}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); apply() } }}
          style={{ flex: 1, padding: '0.7rem 1rem', borderRadius: 10, border: '1px solid #ddd', fontSize: '0.95rem', textTransform: 'uppercase' }}
        />
        <button type="button" onClick={apply} disabled={checking || !input.trim()}
          style={{ padding: '0.7rem 1.25rem', borderRadius: 10, border: 'none', background: checking || !input.trim() ? '#ccc' : '#FF8C00', color: '#fff', fontWeight: 700, cursor: checking || !input.trim() ? 'not-allowed' : 'pointer' }}>
          {checking ? '…' : 'Apply'}
        </button>
      </div>
      {error && <p role="alert" style={{ fontSize: '0.82rem', color: '#DC2626', margin: '0.5rem 0 0' }}>{error}</p>}
    </div>
  )
}
