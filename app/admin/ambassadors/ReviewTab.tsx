'use client'

import { useCallback, useEffect, useState } from 'react'
import { api, btn, card, th, td, money, when, Empty, Notice } from './shared'

interface Item {
  id: string; kind: string; amount_cents: number; created_at: string; risk_flags: string[]; order_id: string | null; ambassador_id: string
  ambassador: { name: string; email: string; city: string | null } | null
  order: { short_code: string | null; total: number; delivery_city: string | null; created_at: string } | null
}

/** Commissions the fraud checks held back: approve to pay, reject to reverse. */
export default function ReviewTab() {
  const [data, setData] = useState<{ items: Item[]; flag_labels: Record<string, string> } | null>(null)
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  const load = useCallback(() => {
    api<{ items: Item[]; flag_labels: Record<string, string> }>('/api/admin/ambassadors/review')
      .then(setData).catch((e) => setMsg({ kind: 'error', text: e.message }))
  }, [])
  useEffect(() => { load() }, [load])

  async function decide(it: Item, approve: boolean) {
    const note = approve ? null : window.prompt('Why are you rejecting this commission? (shown in the audit history)', 'Same household / not a genuine new customer')
    if (!approve && note === null) return
    setBusy(it.id); setMsg(null)
    try {
      await api('/api/admin/ambassadors/review', { method: 'POST', json: { entry_id: it.id, approve, note } })
      setMsg({ kind: 'ok', text: approve ? `Approved ${money(it.amount_cents)} for ${it.ambassador?.name}.` : `Rejected and reversed ${money(it.amount_cents)}.` })
      load()
    } catch (e) { setMsg({ kind: 'error', text: (e as Error).message }) }
    setBusy(null)
  }

  return (
    <section style={card}>
      <h2 style={{ fontSize: 16, margin: '0 0 4px' }}>Commissions on hold</h2>
      <p style={{ fontSize: 13, color: '#6B7280', margin: '0 0 12px' }}>
        Held automatically when a referred order shares a card or address with the ambassador, or when too many new customers arrive within 24 hours
        (Rules → Program settings). Held commissions are never paid until you approve them.
      </p>
      {msg && <Notice kind={msg.kind}>{msg.text}</Notice>}
      {!data ? <Empty>Loading…</Empty> : data.items.length === 0 ? <Empty>Nothing to review. 🎉</Empty> : (
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead><tr><th style={th}>When</th><th style={th}>Ambassador</th><th style={th}>Order</th><th style={th}>Why it was held</th><th style={{ ...th, textAlign: 'right' }}>Amount</th><th style={th}></th></tr></thead>
            <tbody>{data.items.map((it) => (
              <tr key={it.id}>
                <td style={td}>{when(it.created_at)}</td>
                <td style={td}><strong>{it.ambassador?.name}</strong><div style={{ fontSize: 12, color: '#6B7280' }}>{it.ambassador?.email}</div></td>
                <td style={td}>{it.order ? <>#{it.order.short_code ?? it.order_id?.slice(0, 8)}<div style={{ fontSize: 12, color: '#6B7280' }}>{money(Math.round(Number(it.order.total) * 100))}{it.order.delivery_city ? ` · ${it.order.delivery_city}` : ''}</div></> : '—'}</td>
                <td style={td}>{it.risk_flags.map((f) => <div key={f} style={{ color: '#B45309', fontWeight: 700, fontSize: 12 }}>⚠ {data.flag_labels[f] ?? f}</div>)}</td>
                <td style={{ ...td, textAlign: 'right', fontWeight: 800 }}>{money(it.amount_cents)}</td>
                <td style={{ ...td, whiteSpace: 'nowrap' }}>
                  <button type="button" disabled={!!busy} onClick={() => decide(it, true)} style={{ ...btn('success', !!busy), marginRight: 6 }}>Approve</button>
                  <button type="button" disabled={!!busy} onClick={() => decide(it, false)} style={btn('danger', !!busy)}>Reject</button>
                </td>
              </tr>))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
