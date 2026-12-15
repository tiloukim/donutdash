'use client'

import { useCallback, useEffect, useState } from 'react'
import { SURPRISE_BOX_FEE, formatBoxFee, formatPickupWindow, type SurpriseDrop } from '@/lib/surprise-boxes'
import type { SurpriseSettings } from '@/lib/surprise-boxes-server'

interface BoxOrder {
  id: string
  short_code: string | null
  surprise_drop_id: string
  status: string
  customer_name: string | null
  customer_phone: string | null
  subtotal: number
  total: number
  created_at: string
  dd_order_items: { quantity: number }[]
}

const STATUS_LABEL: Record<string, string> = {
  confirmed: 'Paid — waiting for pickup',
  preparing: 'Being packed',
  ready_for_pickup: 'Ready',
  picked_up: 'Picked up',
  no_show: 'No-show (kept)',
  cancelled: 'Refunded',
}

/** "19:30:00" → "7:30 PM". */
function clock12(t: string): string {
  const [h, m] = t.split(':').map(Number)
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`
}

/** "HH:MM" for now + `minutes`, rounded up to the next quarter hour. */
function timeFromNow(minutes: number): string {
  const d = new Date(Date.now() + minutes * 60 * 1000)
  const q = Math.ceil(d.getMinutes() / 15) * 15
  d.setMinutes(q, 0, 0)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

export default function ShopSurpriseBoxes() {
  const [drops, setDrops] = useState<SurpriseDrop[]>([])
  const [orders, setOrders] = useState<BoxOrder[]>([])
  const [timezone, setTimezone] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const [price, setPrice] = useState('6')
  const [worth, setWorth] = useState('18')
  const [quantity, setQuantity] = useState('2')
  const [start, setStart] = useState(() => timeFromNow(15))
  const [end, setEnd] = useState(() => timeFromNow(75))
  const [note, setNote] = useState('')
  const [day, setDay] = useState<'today' | 'tomorrow'>('today')
  const [repeat, setRepeat] = useState(true)
  const [settings, setSettings] = useState<SurpriseSettings | null>(null)
  const [newQty, setNewQty] = useState('')
  const [fee, setFee] = useState(SURPRISE_BOX_FEE)

  const load = useCallback(async () => {
    const r = await fetch('/api/shop/surprise-boxes')
    const d = await r.json().catch(() => ({}))
    if (!r.ok) { setError(d.error || 'Could not load Surprise Boxes'); return }
    setDrops(d.drops || [])
    setOrders(d.orders || [])
    setTimezone(d.shop?.timezone ?? null)
    setSettings(d.settings ?? null)
    if (typeof d.fee === 'number') setFee(d.fee)
  }, [])

  // Start the form from the saved daily drop, once it has loaded.
  const [prefilled, setPrefilled] = useState(false)
  useEffect(() => {
    if (prefilled || !settings) return
    setPrice(String(settings.price))
    setWorth(settings.worth != null ? String(settings.worth) : '')
    setQuantity(String(settings.daily_quantity))
    setStart(settings.start_time.slice(0, 5))
    setEnd(settings.end_time.slice(0, 5))
    setNote(settings.note ?? '')
    setRepeat(settings.enabled)
    setPrefilled(true)
  }, [settings, prefilled])

  useEffect(() => { load().finally(() => setLoading(false)) }, [load])
  // Keep the sold count fresh while a drop is on sale.
  useEffect(() => {
    const t = setInterval(() => { void load() }, 30_000)
    return () => clearInterval(t)
  }, [load])

  const live = drops.find((d) => d.status === 'live' && new Date(d.pickup_end).getTime() > Date.now())
  const past = drops.filter((d) => d !== live)

  async function call(method: 'POST' | 'PATCH', body: object, confirmText?: string) {
    if (confirmText && !window.confirm(confirmText)) return
    setBusy(true)
    setError('')
    try {
      const r = await fetch('/api/shop/surprise-boxes', {
        method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      })
      const d = await r.json().catch(() => ({}))
      if (!r.ok) setError(d.error || 'Something went wrong')
      await load()
    } finally {
      setBusy(false)
    }
  }

  const ordersFor = (dropId: string) => orders.filter((o) => o.surprise_drop_id === dropId)
  const boxesIn = (o: BoxOrder) => o.dd_order_items.reduce((n, i) => n + (i.quantity || 0), 0)
  const kept = (dropId: string) =>
    ordersFor(dropId).filter((o) => o.status !== 'cancelled').reduce((s, o) => s + Number(o.subtotal || 0), 0)

  const card = { background: '#fff', borderRadius: 12, border: '1px solid #FFE4EF', padding: 20, marginBottom: 16 } as const
  const input = { width: '100%', padding: '8px 10px', border: '1px solid #ddd', borderRadius: 8, fontSize: 14 } as const
  const label = { display: 'block', fontSize: 12, fontWeight: 600, color: '#666', marginBottom: 4 } as const
  const btn = (bg: string, color = '#fff') => ({
    padding: '9px 16px', borderRadius: 8, border: 'none', background: bg, color,
    fontWeight: 700, fontSize: 14, cursor: busy ? 'wait' : 'pointer', opacity: busy ? 0.6 : 1,
  }) as const

  if (loading) return <div>Loading…</div>

  return (
    <div style={{ maxWidth: 680 }}>
      <p style={{ color: '#666', fontSize: 14, marginTop: 0 }}>
        Sell today&rsquo;s leftovers as discounted Surprise Boxes on donutdash.app. Customers pay online and pick up
        in the window you set. You keep the full box price; customers pay a {formatBoxFee(fee)} DonutDash fee on top.
      </p>

      {error && (
        <div style={{ background: '#FEE2E2', color: '#991B1B', borderRadius: 8, padding: '10px 14px', marginBottom: 16, fontSize: 14 }}>
          {error}
        </div>
      )}

      {settings && (
        <div style={{ ...card, display: 'flex', alignItems: 'center', gap: 12, padding: '14px 20px', background: settings.enabled ? '#F0FDF4' : '#fff' }}>
          <div style={{ flex: 1, fontSize: 14 }}>
            {settings.enabled ? (
              <>🔁 <strong>Daily boxes are on:</strong> {settings.daily_quantity} box{settings.daily_quantity > 1 ? 'es' : ''} at
                ${Number(settings.price).toFixed(2)}, pickup {clock12(settings.start_time)}–{clock12(settings.end_time)}, posted automatically each day.</>
            ) : (
              <>Daily boxes are off.</>
            )}
          </div>
          <button disabled={busy} style={btn(settings.enabled ? '#6B7280' : '#16A34A')}
            onClick={() => call('PATCH', { action: settings.enabled ? 'daily_off' : 'daily_on' },
              settings.enabled ? 'Turn off daily boxes? Any boxes on sale now stay on sale.' : undefined)}>
            {settings.enabled ? 'Turn off' : 'Turn on'}
          </button>
        </div>
      )}

      {live ? (
        <div style={{ ...card, border: '2px solid #FF1493' }}>
          <div style={{ fontSize: 12, fontWeight: 700, color: '#FF1493' }}>🎁 ON SALE NOW</div>
          <div style={{ fontSize: 28, fontWeight: 800, margin: '6px 0' }}>
            {live.sold} of {live.quantity} sold
          </div>
          <div style={{ fontSize: 14, color: '#444' }}>
            ${Number(live.price).toFixed(2)} a box{live.worth ? ` (worth $${Number(live.worth).toFixed(0)}+)` : ''} ·
            Pickup {formatPickupWindow(live.pickup_start, live.pickup_end, timezone)}
          </div>
          {live.note && <div style={{ fontSize: 14, color: '#666', marginTop: 4 }}>{live.note}</div>}

          <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end', marginTop: 16, flexWrap: 'wrap' }}>
            <div style={{ width: 120 }}>
              <label style={label}>Change boxes to</label>
              <input type="number" min={Math.max(1, live.sold)} max={100} value={newQty} placeholder={String(live.quantity)}
                onChange={(e) => setNewQty(e.target.value)} style={input} />
            </div>
            <button disabled={busy || !newQty} style={btn('#1A1A2E')}
              onClick={() => call('PATCH', { id: live.id, action: 'quantity', quantity: Number(newQty) }).then(() => setNewQty(''))}>
              Save
            </button>
            <div style={{ flex: 1 }} />
            <button disabled={busy} style={btn('#F59E0B')}
              onClick={() => call('PATCH', { id: live.id, action: 'close' },
                settings?.enabled
                  ? 'Stop selling for this day? Boxes already sold still get picked up, and daily boxes carry on next time.'
                  : 'Stop selling? Boxes already sold still get picked up.')}>
              {settings?.enabled ? 'Stop for this day' : 'Stop selling'}
            </button>
            <button disabled={busy} style={btn('#DC2626')}
              onClick={() => call('PATCH', { id: live.id, action: 'cancel' }, `Cancel and refund all ${live.sold} sold box(es)?`)}>
              Cancel &amp; refund
            </button>
          </div>
        </div>
      ) : (
        <div style={card}>
          <div style={{ fontWeight: 800, fontSize: 16, marginBottom: 12 }}>Post Surprise Boxes</div>
          <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
            {(['today', 'tomorrow'] as const).map((d) => (
              <button key={d} type="button" onClick={() => setDay(d)}
                style={{
                  flex: 1, padding: '10px 0', borderRadius: 8, fontWeight: 700, fontSize: 14, cursor: 'pointer',
                  border: day === d ? '2px solid #FF1493' : '1px solid #ddd',
                  background: day === d ? '#FFF0F7' : '#fff', color: '#1A1A2E',
                }}>
                {d === 'today' ? 'Pickup today' : 'Pickup tomorrow'}
              </button>
            ))}
          </div>
          {day === 'tomorrow' && (
            <p style={{ fontSize: 13, color: '#666', margin: '0 0 12px' }}>
              Customers reserve tonight and pick up tomorrow — e.g. right when you open.
            </p>
          )}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 12 }}>
            <div>
              <label style={label}>Price per box ($)</label>
              <input type="number" min={1} step="0.5" value={price} onChange={(e) => setPrice(e.target.value)} style={input} />
            </div>
            <div>
              <label style={label}>Worth about ($, optional)</label>
              <input type="number" min={1} step="1" value={worth} onChange={(e) => setWorth(e.target.value)} style={input} />
            </div>
            <div>
              <label style={label}>How many boxes</label>
              <input type="number" min={1} max={100} value={quantity} onChange={(e) => setQuantity(e.target.value)} style={input} />
            </div>
            <div>
              <label style={label}>Pickup from</label>
              <input type="time" value={start} onChange={(e) => setStart(e.target.value)} style={input} />
            </div>
            <div>
              <label style={label}>Pickup until</label>
              <input type="time" value={end} onChange={(e) => setEnd(e.target.value)} style={input} />
            </div>
          </div>
          <div style={{ marginTop: 12 }}>
            <label style={label}>Note for customers (optional)</label>
            <input value={note} maxLength={200} placeholder="e.g. Mixed glazed & filled, about 8 donuts"
              onChange={(e) => setNote(e.target.value)} style={input} />
          </div>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 14, fontSize: 14, cursor: 'pointer' }}>
            <input type="checkbox" checked={repeat} onChange={(e) => setRepeat(e.target.checked)} style={{ width: 18, height: 18 }} />
            <span><strong>Repeat every day</strong> — post these boxes automatically each day</span>
          </label>
          <button disabled={busy} style={{ ...btn('#FF1493'), marginTop: 16, width: '100%', padding: 12, fontSize: 15 }}
            onClick={() => call('POST', { price: Number(price), worth: worth ? Number(worth) : null, quantity: Number(quantity), day, start, end, note, repeat })}>
            {repeat ? 'Post boxes every day' : 'Post boxes once'}
          </button>
        </div>
      )}

      {live && ordersFor(live.id).length > 0 && (
        <div style={card}>
          <div style={{ fontWeight: 800, marginBottom: 8 }}>Who&rsquo;s picking up</div>
          {ordersFor(live.id).map((o) => (
            <div key={o.id} style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 0', borderTop: '1px solid #FFF0F5', fontSize: 14 }}>
              <span>
                <strong>#{o.short_code || o.id.slice(0, 6)}</strong> · {o.customer_name || 'Guest'}
                {o.customer_phone ? ` · ${o.customer_phone}` : ''} · {boxesIn(o)} box{boxesIn(o) > 1 ? 'es' : ''}
              </span>
              <span style={{ color: '#666' }}>{STATUS_LABEL[o.status] ?? o.status}</span>
            </div>
          ))}
        </div>
      )}

      {past.length > 0 && (
        <div style={card}>
          <div style={{ fontWeight: 800, marginBottom: 8 }}>Last 14 days</div>
          {past.map((d) => (
            <div key={d.id} style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 0', borderTop: '1px solid #FFF0F5', fontSize: 14 }}>
              <span>
                {new Date(d.pickup_start).toLocaleDateString('en-US', { timeZone: timezone || undefined, month: 'short', day: 'numeric' })}
                {' · '}{d.sold} of {d.quantity} sold{d.status === 'cancelled' ? ' · cancelled' : ''}
              </span>
              <span style={{ fontWeight: 700 }}>${kept(d.id).toFixed(2)}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
