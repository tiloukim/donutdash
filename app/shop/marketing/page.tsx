'use client'

import { useEffect, useState } from 'react'

// Automated marketing for this shop: switch each campaign on or off and see
// what it did in the last 30 days. Messages only reach customers who can
// receive them — see lib/marketing.ts for the consent rules.

type Key = 'winback' | 'thank_you' | 'surprise_alerts'

const CAMPAIGNS: { key: Key; stat: string; title: string; what: string; example: string }[] = [
  {
    key: 'thank_you', stat: 'thank_you', title: '🙏 Thank-you after a first order',
    what: 'About a day after a customer’s first order, thank them and invite them back.',
    example: 'Thanks for ordering from your shop! Order again any time.',
  },
  {
    key: 'winback', stat: 'winback', title: '💌 We miss you',
    what: 'When a customer hasn’t ordered in 30 days. At most once every 60 days per customer.',
    example: 'We miss you! Fresh donuts are waiting.',
  },
  {
    key: 'surprise_alerts', stat: 'surprise_alert', title: '🎁 Surprise Box alerts',
    what: 'When your Surprise Boxes go on sale, tell customers who favourited you or ordered in the last 90 days.',
    example: 'Your shop posted Surprise Boxes: $5.99 (worth $18+), pick up 12–12:30.',
  },
]

export default function ShopMarketing() {
  const [data, setData] = useState<{
    settings: Record<Key, boolean>
    stats: Record<string, { sent: number; came_back: number }>
    emailReady: boolean
    smsReady: boolean
  } | null>(null)
  const [busy, setBusy] = useState<Key | null>(null)
  const [error, setError] = useState('')

  const load = () =>
    fetch('/api/shop/marketing')
      .then(async (r) => { const d = await r.json(); if (!r.ok) throw new Error(d.error); setData(d) })
      .catch((e) => setError(e.message || 'Could not load'))
  useEffect(() => { void load() }, [])

  async function toggle(key: Key, on: boolean) {
    setBusy(key)
    try {
      const r = await fetch('/api/shop/marketing', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ [key]: on }) })
      if (!r.ok) setError((await r.json()).error || 'Could not save')
      await load()
    } finally {
      setBusy(null)
    }
  }

  if (!data) return <div>{error || 'Loading…'}</div>

  return (
    <div style={{ maxWidth: 680 }}>
      <p style={{ color: '#666', fontSize: 14, marginTop: 0 }}>
        DonutDash sends these for you automatically. Customers only get them if they can — marketing texts go only to
        customers who opted in, and every email has an unsubscribe link.
      </p>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 16, fontSize: 13 }}>
        <span style={{ padding: '4px 10px', borderRadius: 999, background: data.emailReady ? '#DCFCE7' : '#F3F4F6', color: data.emailReady ? '#166534' : '#6B7280' }}>
          ✉️ Email {data.emailReady ? 'on' : 'not set up yet'}
        </span>
        <span style={{ padding: '4px 10px', borderRadius: 999, background: data.smsReady ? '#DCFCE7' : '#F3F4F6', color: data.smsReady ? '#166534' : '#6B7280' }}>
          💬 Texts {data.smsReady ? 'on' : 'waiting for carrier approval'}
        </span>
      </div>
      {error && <div style={{ background: '#FEE2E2', color: '#991B1B', borderRadius: 8, padding: '10px 14px', marginBottom: 16, fontSize: 14 }}>{error}</div>}

      {CAMPAIGNS.map((c) => {
        const on = data.settings[c.key]
        const s = data.stats[c.stat] ?? { sent: 0, came_back: 0 }
        return (
          <div key={c.key} style={{ background: '#fff', borderRadius: 12, border: '1px solid #FFE4EF', padding: 18, marginBottom: 14 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <div style={{ flex: 1, fontWeight: 800, fontSize: 16 }}>{c.title}</div>
              <button
                disabled={busy === c.key}
                onClick={() => toggle(c.key, !on)}
                style={{
                  padding: '7px 16px', borderRadius: 999, border: 'none', fontWeight: 700, cursor: 'pointer',
                  background: on ? '#16A34A' : '#E5E7EB', color: on ? '#fff' : '#374151',
                }}
              >
                {on ? 'On' : 'Off'}
              </button>
            </div>
            <div style={{ fontSize: 14, color: '#555', marginTop: 6 }}>{c.what}</div>
            <div style={{ fontSize: 13, color: '#888', marginTop: 6, fontStyle: 'italic' }}>“{c.example}”</div>
            <div style={{ fontSize: 13, marginTop: 10, color: '#374151' }}>
              Last 30 days: <strong>{s.sent}</strong> sent · <strong>{s.came_back}</strong> came back and ordered within a week
            </div>
          </div>
        )
      })}
    </div>
  )
}
