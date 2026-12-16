'use client'

/**
 * AKC withdrawals — owner only (PAGE_ROLES '/admin/akc': ['admin']).
 * Kill switch, the approval queue, limits, the invite list and the hot wallet.
 */

import { useEffect, useState } from 'react'

type Settings = Record<string, number | boolean | string | null>
interface Row {
  id: string
  amount: number
  address: string
  status: string
  attempts?: number
  error: string | null
  created_at: string
  solscan?: string | null
  customer?: { name: string | null; phone?: string | null } | null
}
interface Data {
  settings: Settings
  queue: Row[]
  recent: Row[]
  invites: { customer_id: string; added_at: string; customer: { name: string | null; phone: string | null } | null }[]
  hot_wallet: { address: string; sol: number | null; akc: number | null } | null
  today_total: number
}

const n = (x: number) => Math.round(x).toLocaleString('en-US')
const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`

const LIMITS: [string, string][] = [
  ['min_amount', 'Minimum withdrawal (AKC)'],
  ['daily_cap_per_user', 'Daily cap per customer (AKC)'],
  ['daily_cap_global', 'Daily cap, all customers (AKC)'],
  ['hold_days', 'Hold after earning (days)'],
  ['min_account_age_days', 'Minimum account age (days)'],
  ['min_completed_orders', 'Minimum completed orders'],
  ['auto_approve_below', 'Auto-approve below (AKC, 0 = never)'],
  ['wallet_change_cooldown_hours', 'Wallet change cooldown (hours)'],
  ['max_attempts', 'Send attempts before failing'],
  ['shop_earn_per_order', 'Shop reward per online order (AKC, 0 = off)'],
]

export default function AdminAkcPage() {
  const [data, setData] = useState<Data | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [edits, setEdits] = useState<Settings>({})
  const [phone, setPhone] = useState('')

  const load = () => fetch('/api/admin/akc').then(async (r) => {
    const d = await r.json()
    if (!r.ok) { setError(d.error || 'Could not load'); return }
    setData(d); setEdits({})
  })
  useEffect(() => { void load() }, [])

  async function act(body: Record<string, unknown>) {
    setBusy(true); setError('')
    try {
      const r = await fetch('/api/admin/akc', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const d = await r.json().catch(() => ({}))
      if (!r.ok) setError(d.error || 'Failed')
      await load()
    } finally { setBusy(false) }
  }

  if (!data) return <div style={{ padding: 24 }}>{error || 'Loading…'}</div>
  const s = data.settings
  const on = !!s.withdrawals_enabled
  const card = { background: '#fff', border: '1px solid #eee', borderRadius: 12, padding: 20, marginBottom: 16 } as const
  const btn = (bg: string) => ({ padding: '7px 12px', borderRadius: 6, border: 'none', background: bg, color: '#fff', fontWeight: 600, cursor: 'pointer', fontSize: 13 }) as const

  return (
    <div style={{ padding: 24, maxWidth: 1000 }}>
      <h1 style={{ fontSize: 24, fontWeight: 800, marginBottom: 4 }}>AKC Withdrawals</h1>
      <p style={{ color: '#666', fontSize: 13, marginTop: 0 }}>
        Customers withdraw AKC to their own Solana wallet. Every action here is logged.
      </p>
      {error && <p style={{ color: '#DC2626' }}>{error}</p>}

      <div style={{ ...card, display: 'flex', alignItems: 'center', justifyContent: 'space-between', borderColor: on ? '#A7F3D0' : '#FECACA', background: on ? '#ECFDF5' : '#FEF2F2' }}>
        <div>
          <div style={{ fontWeight: 800, fontSize: 16 }}>Withdrawals are {on ? 'ON' : 'OFF'}{s.invite_only ? ' · invite only' : ''}</div>
          <div style={{ fontSize: 13, color: '#555' }}>Turning off stops new requests and the sender at once. Queued AKC stays held.</div>
        </div>
        <button disabled={busy} onClick={() => void act({ action: 'settings', settings: { withdrawals_enabled: !on } })} style={btn(on ? '#DC2626' : '#047857')}>
          {on ? 'Turn OFF' : 'Turn ON'}
        </button>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
        <div style={card}>
          <div style={{ fontWeight: 700, marginBottom: 6 }}>Hot wallet</div>
          {data.hot_wallet ? (
            <div style={{ fontSize: 14, lineHeight: 1.7 }}>
              <div>{short(data.hot_wallet.address)}</div>
              <div>{data.hot_wallet.akc != null ? `${n(data.hot_wallet.akc)} AKC` : 'AKC balance unavailable'}</div>
              <div>{data.hot_wallet.sol != null ? `${data.hot_wallet.sol.toFixed(3)} SOL for fees` : 'SOL balance unavailable'}</div>
            </div>
          ) : <div style={{ fontSize: 13, color: '#888' }}>Not configured (AKC_HOT_WALLET_ADDRESS).</div>}
        </div>
        <div style={card}>
          <div style={{ fontWeight: 700, marginBottom: 6 }}>Last 24 hours</div>
          <div style={{ fontSize: 14 }}>{n(data.today_total)} of {n(Number(s.daily_cap_global))} AKC daily cap</div>
        </div>
      </div>

      <div style={card}>
        <div style={{ fontWeight: 700, marginBottom: 10 }}>Queue ({data.queue.length})</div>
        {data.queue.length === 0 && <div style={{ fontSize: 13, color: '#888' }}>Nothing waiting.</div>}
        {data.queue.map((w) => (
          <div key={w.id} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '8px 0', borderTop: '1px solid #f3f3f3', fontSize: 13 }}>
            <div style={{ flex: 1 }}>
              <strong>{n(w.amount)} AKC</strong> · {w.customer?.name ?? 'Customer'} {w.customer?.phone ? `(${w.customer.phone})` : ''} → {short(w.address)}
              <div style={{ color: '#888' }}>{new Date(w.created_at).toLocaleString('en-US')} · {w.status}{w.attempts ? ` · attempt ${w.attempts}` : ''}{w.error ? ` · ${w.error}` : ''}</div>
            </div>
            {w.status === 'requested' && <button disabled={busy} onClick={() => void act({ action: 'approve', id: w.id })} style={btn('#047857')}>Approve</button>}
            {(w.status === 'requested' || w.status === 'approved') && (
              <button disabled={busy} onClick={() => void act({ action: 'reject', id: w.id, reason: 'declined by DonutDash' })} style={btn('#9CA3AF')}>Decline</button>
            )}
          </div>
        ))}
      </div>

      <div style={card}>
        <div style={{ fontWeight: 700, marginBottom: 10 }}>Limits</div>
        <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13, marginBottom: 10 }}>
          <input type="checkbox" checked={Boolean(edits.invite_only ?? s.invite_only)} onChange={(e) => setEdits({ ...edits, invite_only: e.target.checked })} />
          Invite only (invited customers can withdraw; nothing is auto-approved)
        </label>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
          {LIMITS.map(([k, label]) => (
            <label key={k} style={{ fontSize: 13 }}>
              {label}
              <input inputMode="numeric" value={String(edits[k] ?? s[k] ?? '')} onChange={(e) => setEdits({ ...edits, [k]: e.target.value.replace(/\D/g, '') })}
                style={{ display: 'block', width: '100%', marginTop: 4, padding: '7px 9px', border: '1px solid #ddd', borderRadius: 6 }} />
            </label>
          ))}
        </div>
        <button disabled={busy || !Object.keys(edits).length} onClick={() => void act({ action: 'settings', settings: edits })} style={{ ...btn('#1A1A2E'), marginTop: 12 }}>Save limits</button>
      </div>

      <div style={card}>
        <div style={{ fontWeight: 700, marginBottom: 10 }}>Invited customers ({data.invites.length})</div>
        <div style={{ display: 'flex', gap: 8, marginBottom: 10 }}>
          <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Customer phone number"
            style={{ flex: 1, padding: '7px 9px', border: '1px solid #ddd', borderRadius: 6 }} />
          <button disabled={busy || !phone.trim()} onClick={() => { void act({ action: 'invite', phone }); setPhone('') }} style={btn('#6D28D9')}>Invite</button>
        </div>
        {data.invites.map((i) => (
          <div key={i.customer_id} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, padding: '4px 0' }}>
            <span>{i.customer?.name ?? 'Customer'} {i.customer?.phone ? `(${i.customer.phone})` : ''}</span>
            {i.customer?.phone && <button disabled={busy} onClick={() => void act({ action: 'uninvite', phone: i.customer!.phone })} style={{ background: 'none', border: 'none', color: '#DC2626', cursor: 'pointer' }}>remove</button>}
          </div>
        ))}
      </div>

      <div style={card}>
        <div style={{ fontWeight: 700, marginBottom: 10 }}>Recent</div>
        {data.recent.map((w) => (
          <div key={w.id} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, padding: '4px 0' }}>
            <span>{new Date(w.created_at).toLocaleDateString('en-US')} · {n(w.amount)} AKC · {w.customer?.name ?? 'Customer'}</span>
            <span>{w.solscan ? <a href={w.solscan} target="_blank" rel="noreferrer">{w.status}</a> : w.status}{w.error ? ` · ${w.error}` : ''}</span>
          </div>
        ))}
      </div>
    </div>
  )
}
