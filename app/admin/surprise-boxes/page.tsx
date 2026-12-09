'use client'

import { Fragment, useCallback, useEffect, useState } from 'react'
import { formatPickupWindow, type SurpriseDrop } from '@/lib/surprise-boxes'

// Surprise Boxes across every shop: switch shops on, set their daily boxes,
// manage what is on sale, and watch reservations + totals. Every change goes
// through the same rules as the shop portal and the register.

interface Settings {
  enabled: boolean
  daily_quantity: number
  price: number
  worth: number | null
  start_time: string
  end_time: string
  note: string | null
}
interface ShopRow {
  id: string
  name: string
  city: string | null
  timezone: string | null
  paused: boolean
  settings: Settings | null
  live: SurpriseDrop | null
}
interface Reservation {
  id: string
  short_code: string | null
  shop_id: string
  status: string
  customer_name: string | null
  customer_phone: string | null
  subtotal: number
  total: number
  created_at: string
  updated_at: string | null
  dd_order_items: { quantity: number }[] | null
  surprise_drop: { pickup_start: string; pickup_end: string } | null
}
interface Totals {
  orders: number; boxes: number; shop_owed: number; fees: number; tax: number
  picked_up: number; no_shows: number; refunds: number; refunded: number
}

const STATUS: Record<string, { label: string; color: string }> = {
  confirmed: { label: 'Reserved', color: '#EC4899' },
  preparing: { label: 'Reserved', color: '#EC4899' },
  ready_for_pickup: { label: 'Reserved', color: '#EC4899' },
  picked_up: { label: 'Picked up', color: '#10B981' },
  no_show: { label: 'No-show', color: '#6B7280' },
  cancelled: { label: 'Refunded', color: '#EF4444' },
}

const clock = (t: string) => {
  const [h, m] = t.split(':').map(Number)
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`
}
const $ = (n: number) => `$${Number(n || 0).toFixed(2)}`

const card = { background: '#fff', border: '1px solid #E5E7EB', borderRadius: 12, padding: 16, marginBottom: 16 } as const
const btn = (bg: string, color = '#fff') => ({
  padding: '6px 12px', borderRadius: 8, border: 'none', background: bg, color, fontWeight: 700, fontSize: 13, cursor: 'pointer',
}) as const
const input = { padding: '6px 8px', border: '1px solid #D1D5DB', borderRadius: 6, fontSize: 13, width: '100%' } as const
const th = { textAlign: 'left', fontSize: 12, color: '#6B7280', fontWeight: 700, padding: '8px 10px', borderBottom: '1px solid #E5E7EB', whiteSpace: 'nowrap' } as const
const td = { fontSize: 13, padding: '10px', borderBottom: '1px solid #F3F4F6', verticalAlign: 'middle' } as const

export default function AdminSurpriseBoxes() {
  const [shops, setShops] = useState<ShopRow[]>([])
  const [reservations, setReservations] = useState<Reservation[]>([])
  const [totals, setTotals] = useState<Record<string, Totals> | null>(null)
  const [days, setDays] = useState(7)
  const [shopFilter, setShopFilter] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState<string | null>(null)
  const [form, setForm] = useState({ enabled: true, daily_quantity: '2', price: '5.99', worth: '18', start: '12:00', end: '12:30', note: '' })

  const load = useCallback(async () => {
    const q = new URLSearchParams({ days: String(days), ...(shopFilter ? { shop_id: shopFilter } : {}) })
    const r = await fetch(`/api/admin/surprise-boxes?${q}`)
    const d = await r.json().catch(() => ({}))
    if (!r.ok) { setError(d.error || 'Could not load'); return }
    setError('')
    setShops(d.shops || [])
    setReservations(d.reservations || [])
    setTotals(d.totals || null)
  }, [days, shopFilter])

  useEffect(() => { load().finally(() => setLoading(false)) }, [load])
  useEffect(() => {
    const t = setInterval(() => { void load() }, 20_000)
    return () => clearInterval(t)
  }, [load])

  async function call(method: 'PUT' | 'PATCH', body: object, confirmText?: string) {
    if (confirmText && !window.confirm(confirmText)) return false
    setBusy(true)
    try {
      const r = await fetch('/api/admin/surprise-boxes', {
        method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      })
      const d = await r.json().catch(() => ({}))
      if (!r.ok) { alert(d.error || 'Something went wrong'); return false }
      await load()
      return true
    } finally {
      setBusy(false)
    }
  }

  function startEdit(s: ShopRow) {
    const st = s.settings
    setForm({
      enabled: st ? st.enabled : true,
      daily_quantity: String(st?.daily_quantity ?? 2),
      price: String(st?.price ?? 5.99),
      worth: st?.worth != null ? String(st.worth) : '',
      start: st?.start_time.slice(0, 5) ?? '12:00',
      end: st?.end_time.slice(0, 5) ?? '12:30',
      note: st?.note ?? '',
    })
    setEditing(s.id)
  }

  const shopName = (id: string) => shops.find((s) => s.id === id)?.name ?? '—'
  const boxes = (r: Reservation) => (r.dd_order_items || []).reduce((n, i) => n + (i.quantity || 0), 0)

  if (loading) return <div style={{ padding: 24 }}>Loading…</div>

  return (
    <div style={{ maxWidth: 1100, margin: '0 auto', padding: '8px 0 48px' }}>
      <h1 style={{ fontSize: 24, fontWeight: 800, margin: 0, color: '#111827' }}>🎁 Surprise Boxes</h1>
      <div style={{ fontSize: 13, color: '#6B7280', marginTop: 4, marginBottom: 20 }}>
        Every shop&rsquo;s daily boxes, what&rsquo;s on sale, and reservations. Refreshes every 20 seconds.
      </div>
      {error && <div style={{ ...card, background: '#FEE2E2', color: '#991B1B' }}>{error}</div>}

      {/* Totals */}
      {totals && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 12, marginBottom: 16 }}>
          {(['today', 'week', 'month'] as const).map((k) => {
            const t = totals[k]
            return (
              <div key={k} style={{ ...card, marginBottom: 0 }}>
                <div style={{ fontSize: 12, fontWeight: 800, color: '#6B7280', textTransform: 'uppercase' }}>
                  {k === 'today' ? 'Today' : k === 'week' ? 'This week' : 'This month'}
                </div>
                <div style={{ fontSize: 26, fontWeight: 800, margin: '4px 0' }}>{t.boxes} box{t.boxes === 1 ? '' : 'es'}</div>
                <div style={{ fontSize: 13, color: '#374151', lineHeight: 1.7 }}>
                  Owed to shops <strong>{$(t.shop_owed)}</strong><br />
                  DonutDash fees <strong>{$(t.fees)}</strong> · tax {$(t.tax)}<br />
                  {t.picked_up} picked up · {t.no_shows} no-show · {t.refunds} refunded{t.refunded > 0 ? ` (${$(t.refunded)})` : ''}
                </div>
              </div>
            )
          })}
        </div>
      )}

      {/* Shops */}
      <div style={card}>
        <div style={{ fontWeight: 800, fontSize: 16, marginBottom: 8 }}>Shops</div>
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead>
              <tr>
                <th style={th}>Shop</th>
                <th style={th}>Daily boxes</th>
                <th style={th}>On sale now</th>
                <th style={th} />
              </tr>
            </thead>
            <tbody>
              {shops.map((s) => (
                <Fragment key={s.id}>
                  <tr>
                    <td style={td}>
                      <div style={{ fontWeight: 700 }}>{s.name}</div>
                      <div style={{ fontSize: 12, color: '#6B7280' }}>{s.city}{s.paused ? ' · paused' : ''}</div>
                    </td>
                    <td style={td}>
                      {s.settings ? (
                        <>
                          <span style={{ fontWeight: 700, color: s.settings.enabled ? '#10B981' : '#9CA3AF' }}>
                            {s.settings.enabled ? 'On' : 'Off'}
                          </span>{' '}
                          · {s.settings.daily_quantity} × {$(s.settings.price)}
                          {s.settings.worth ? ` (worth ${$(s.settings.worth)})` : ''} · {clock(s.settings.start_time)}–{clock(s.settings.end_time)}
                        </>
                      ) : <span style={{ color: '#9CA3AF' }}>Not set up</span>}
                    </td>
                    <td style={td}>
                      {s.live ? (
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                          <strong>{s.live.sold} / {s.live.quantity} sold</strong>
                          <span style={{ color: '#6B7280' }}>
                            {$(s.live.price)} · {formatPickupWindow(s.live.pickup_start, s.live.pickup_end, s.timezone)}
                          </span>
                          <button disabled={busy || s.live.quantity <= Math.max(1, s.live.sold)} style={btn('#6B7280')}
                            onClick={() => call('PATCH', { shop_id: s.id, id: s.live!.id, action: 'quantity', quantity: s.live!.quantity - 1 })}>−</button>
                          <button disabled={busy} style={btn('#6B7280')}
                            onClick={() => call('PATCH', { shop_id: s.id, id: s.live!.id, action: 'quantity', quantity: s.live!.quantity + 1 })}>+</button>
                          <button disabled={busy} style={btn('#F59E0B')}
                            onClick={() => call('PATCH', { shop_id: s.id, id: s.live!.id, action: 'close' }, `Stop selling ${s.name}'s boxes for this day? Sold boxes still get picked up.`)}>Stop</button>
                          <button disabled={busy} style={btn('#EF4444')}
                            onClick={() => call('PATCH', { shop_id: s.id, id: s.live!.id, action: 'cancel' }, `Cancel ${s.name}'s boxes and refund all ${s.live!.sold} buyer(s)?`)}>Cancel &amp; refund</button>
                        </div>
                      ) : <span style={{ color: '#9CA3AF' }}>—</span>}
                    </td>
                    <td style={{ ...td, textAlign: 'right', whiteSpace: 'nowrap' }}>
                      {s.settings && (
                        <button disabled={busy} style={{ ...btn(s.settings.enabled ? '#9CA3AF' : '#10B981'), marginRight: 6 }}
                          onClick={() => call('PATCH', { shop_id: s.id, action: s.settings!.enabled ? 'daily_off' : 'daily_on' })}>
                          {s.settings.enabled ? 'Turn off' : 'Turn on'}
                        </button>
                      )}
                      <button style={btn('#111827')} onClick={() => (editing === s.id ? setEditing(null) : startEdit(s))}>
                        {editing === s.id ? 'Close' : s.settings ? 'Edit' : 'Set up'}
                      </button>
                    </td>
                  </tr>
                  {editing === s.id && (
                    <tr>
                      <td colSpan={4} style={{ ...td, background: '#F9FAFB' }}>
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: 10, alignItems: 'end' }}>
                          <label style={{ fontSize: 12, fontWeight: 600 }}>Boxes / day
                            <input style={input} type="number" min={1} max={100} value={form.daily_quantity} onChange={(e) => setForm({ ...form, daily_quantity: e.target.value })} />
                          </label>
                          <label style={{ fontSize: 12, fontWeight: 600 }}>Price ($)
                            <input style={input} type="number" min={1} step="0.01" value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} />
                          </label>
                          <label style={{ fontSize: 12, fontWeight: 600 }}>Worth ($)
                            <input style={input} type="number" min={1} step="1" value={form.worth} onChange={(e) => setForm({ ...form, worth: e.target.value })} />
                          </label>
                          <label style={{ fontSize: 12, fontWeight: 600 }}>Pickup from
                            <input style={input} type="time" value={form.start} onChange={(e) => setForm({ ...form, start: e.target.value })} />
                          </label>
                          <label style={{ fontSize: 12, fontWeight: 600 }}>Pickup until
                            <input style={input} type="time" value={form.end} onChange={(e) => setForm({ ...form, end: e.target.value })} />
                          </label>
                          <label style={{ fontSize: 12, fontWeight: 600, display: 'flex', gap: 6, alignItems: 'center' }}>
                            <input type="checkbox" checked={form.enabled} onChange={(e) => setForm({ ...form, enabled: e.target.checked })} /> Daily boxes on
                          </label>
                        </div>
                        <label style={{ fontSize: 12, fontWeight: 600, display: 'block', marginTop: 10 }}>Note for customers
                          <input style={input} maxLength={200} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} placeholder="optional" />
                        </label>
                        <div style={{ fontSize: 12, color: '#6B7280', marginTop: 8 }}>
                          Applies from the next day&rsquo;s boxes. Boxes already on sale keep their price and time — change those above.
                        </div>
                        <button disabled={busy} style={{ ...btn('#EC4899'), marginTop: 10, padding: '8px 16px' }}
                          onClick={async () => {
                            const ok = await call('PUT', {
                              shop_id: s.id, enabled: form.enabled, daily_quantity: Number(form.daily_quantity),
                              price: Number(form.price), worth: form.worth ? Number(form.worth) : null,
                              start: form.start, end: form.end, note: form.note,
                            })
                            if (ok) setEditing(null)
                          }}>
                          Save
                        </button>
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Reservations */}
      <div style={card}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8, flexWrap: 'wrap' }}>
          <div style={{ fontWeight: 800, fontSize: 16, flex: 1 }}>Reservations</div>
          <select value={shopFilter} onChange={(e) => setShopFilter(e.target.value)} style={{ ...input, width: 'auto' }}>
            <option value="">All shops</option>
            {shops.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
          <select value={days} onChange={(e) => setDays(Number(e.target.value))} style={{ ...input, width: 'auto' }}>
            <option value={1}>Last 24 hours</option>
            <option value={7}>Last 7 days</option>
            <option value={30}>Last 30 days</option>
            <option value={90}>Last 90 days</option>
          </select>
          <button style={btn('#111827')} onClick={() => { void load() }}>↻ Refresh</button>
        </div>
        {reservations.length === 0 ? (
          <div style={{ color: '#9CA3AF', fontSize: 14, padding: '8px 0' }}>No reservations in this period.</div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead>
                <tr>
                  <th style={th}>Qty</th>
                  <th style={th}>Customer</th>
                  <th style={th}>Shop</th>
                  <th style={th}>Pickup</th>
                  <th style={th}>Price</th>
                  <th style={th}>Paid</th>
                  <th style={th}>Status</th>
                  <th style={th}>ID</th>
                </tr>
              </thead>
              <tbody>
                {reservations.map((r) => {
                  const st = STATUS[r.status] ?? { label: r.status, color: '#6B7280' }
                  const shop = shops.find((s) => s.id === r.shop_id)
                  return (
                    <tr key={r.id}>
                      <td style={td}>{boxes(r)} ×</td>
                      <td style={td}>
                        {r.customer_name ?? 'Guest'}
                        {r.customer_phone ? <div style={{ fontSize: 12, color: '#6B7280' }}>{r.customer_phone}</div> : null}
                      </td>
                      <td style={td}>{shopName(r.shop_id)}</td>
                      <td style={td}>
                        {r.surprise_drop ? formatPickupWindow(r.surprise_drop.pickup_start, r.surprise_drop.pickup_end, shop?.timezone) : '—'}
                      </td>
                      <td style={td}>{$(r.subtotal)}</td>
                      <td style={td}>{$(r.total)}</td>
                      <td style={{ ...td, color: st.color, fontWeight: 800 }}>{st.label}</td>
                      <td style={td}>
                        <span style={{ background: '#F3F4F6', borderRadius: 6, padding: '3px 8px', fontWeight: 800, fontSize: 12 }}>
                          {r.short_code ?? r.id.slice(0, 6).toUpperCase()}
                        </span>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}
