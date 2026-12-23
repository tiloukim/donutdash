'use client'

import { useCallback, useEffect, useState } from 'react'
import { api, btn, card, td, th, inputStyle, money, when, Pill, Empty, Notice } from './shared'

interface Amb { name: string; email: string; status?: string; payout_method: string | null; payout_details: string | null; w9_on_file?: boolean; agreement_accepted?: boolean }
interface Payable { ambassador_id: string; available_cents: number; entry_count: number; oldest_at: string; ambassador: Amb | null }
interface Payout { id: string; ambassador_id: string; amount_cents: number; entry_count: number; status: string; method: string; reference: string | null; notes: string | null; created_at: string; paid_at: string | null; cancelled_at: string | null; ambassador: Amb | null }
interface Data { payable: Payable[]; open: Payout[]; recent: Payout[] }

const METHODS = ['zelle', 'paypal', 'check', 'manual'] as const

export default function PayoutsTab() {
  const [data, setData] = useState<Data | null>(null)
  const [err, setErr] = useState('')
  const [ok, setOk] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [refs, setRefs] = useState<Record<string, string>>({})
  const [methods, setMethods] = useState<Record<string, string>>({})
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')

  const load = useCallback(() => {
    api<Data>('/api/admin/ambassadors/payouts').then(setData).catch((e) => setErr(e.message))
  }, [])
  useEffect(() => { load() }, [load])

  async function post(key: string, json: Record<string, unknown>, success: string) {
    setBusy(key); setErr(''); setOk('')
    try { await api('/api/admin/ambassadors/payouts', { method: 'POST', json }); setOk(success); load() }
    catch (e) { setErr((e as Error).message) }
    finally { setBusy(null) }
  }

  const exportHref = (type: string) => {
    const p = new URLSearchParams({ type })
    if (from) p.set('from', from)
    if (to) p.set('to', to)
    return `/api/admin/ambassadors/export?${p}`
  }

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      {err && <Notice kind="error">{err}</Notice>}
      {ok && <Notice kind="ok">{ok}</Notice>}

      <section style={card}>
        <h2 style={{ fontSize: 16, margin: '0 0 4px' }}>1 · Ready to pay</h2>
        <p style={{ fontSize: 13, color: '#6B7280', margin: '0 0 10px' }}>
          Commissions past their pending period. Creating a payout locks them so they cannot be paid twice; it does not send money.
        </p>
        {!data ? <Empty>Loading…</Empty> : data.payable.length === 0 ? <Empty>Nobody is owed anything right now.</Empty> : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead><tr><th style={th}>Ambassador</th><th style={th}>Pays to</th><th style={th}>Entries</th><th style={th}>Oldest</th><th style={{ ...th, textAlign: 'right' }}>Amount</th><th style={th}></th></tr></thead>
              <tbody>
                {data.payable.map((p) => {
                  const a = p.ambassador
                  const method = methods[p.ambassador_id] ?? (METHODS.includes(a?.payout_method as typeof METHODS[number]) ? a!.payout_method! : 'manual')
                  const missing = [a?.w9_on_file ? null : 'No W-9', a?.agreement_accepted ? null : 'Agreement not accepted'].filter(Boolean)
                  const blocked = a?.status !== 'approved' || missing.length > 0
                  return (
                    <tr key={p.ambassador_id}>
                      <td style={td}><strong>{a?.name ?? p.ambassador_id}</strong><div style={{ fontSize: 12, color: '#6B7280' }}>{a?.email}</div>{a?.status !== 'approved' && <Pill status={a?.status ?? 'suspended'} />}{missing.map((m) => <div key={m} style={{ fontSize: 12, color: '#B45309', fontWeight: 700 }}>⚠ {m}</div>)}</td>
                      <td style={td}>{a?.payout_details || <span style={{ color: '#B45309' }}>No payout details</span>}</td>
                      <td style={td}>{p.entry_count}</td>
                      <td style={td}>{when(p.oldest_at)}</td>
                      <td style={{ ...td, textAlign: 'right', fontWeight: 800 }}>{money(p.available_cents)}</td>
                      <td style={{ ...td, whiteSpace: 'nowrap' }}>
                        <select value={method} onChange={(e) => setMethods((m) => ({ ...m, [p.ambassador_id]: e.target.value }))} style={{ ...inputStyle, marginRight: 6 }} aria-label="Payout method">
                          {METHODS.map((m) => <option key={m} value={m}>{m}</option>)}
                        </select>
                        <button type="button" disabled={!!busy || blocked}
                          onClick={() => post(p.ambassador_id, { action: 'create', ambassador_id: p.ambassador_id, method, idempotency_key: crypto.randomUUID() }, `Payout of ${money(p.available_cents)} created for ${a?.name}. Pay it, then record it below.`)}
                          style={btn('primary', !!busy || blocked)}>
                          {busy === p.ambassador_id ? '…' : 'Create payout'}
                        </button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section style={card}>
        <h2 style={{ fontSize: 16, margin: '0 0 4px' }}>2 · Awaiting payment</h2>
        <p style={{ fontSize: 13, color: '#6B7280', margin: '0 0 10px' }}>Pay each one outside DonutDash, then record the transaction ID or check number.</p>
        {!data ? <Empty>Loading…</Empty> : data.open.length === 0 ? <Empty>No payouts waiting.</Empty> : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead><tr><th style={th}>Created</th><th style={th}>Ambassador</th><th style={th}>Method</th><th style={th}>Pays to</th><th style={{ ...th, textAlign: 'right' }}>Amount</th><th style={th}>Record</th></tr></thead>
              <tbody>
                {data.open.map((p) => (
                  <tr key={p.id}>
                    <td style={td}>{when(p.created_at)}</td>
                    <td style={td}><strong>{p.ambassador?.name}</strong></td>
                    <td style={td}>{p.method}</td>
                    <td style={td}>{p.ambassador?.payout_details || '—'}</td>
                    <td style={{ ...td, textAlign: 'right', fontWeight: 800 }}>{money(p.amount_cents)}</td>
                    <td style={{ ...td, whiteSpace: 'nowrap' }}>
                      <input value={refs[p.id] ?? ''} onChange={(e) => setRefs((r) => ({ ...r, [p.id]: e.target.value }))} placeholder="Reference" maxLength={200} style={{ ...inputStyle, width: 150, marginRight: 6 }} aria-label="Payment reference" />
                      <button type="button" disabled={!!busy || !(refs[p.id] ?? '').trim()}
                        onClick={() => post(p.id, { action: 'mark_paid', payout_id: p.id, reference: refs[p.id] }, 'Payout recorded as paid.')}
                        style={{ ...btn('success', !!busy || !(refs[p.id] ?? '').trim()), marginRight: 6 }}>Mark paid</button>
                      <button type="button" disabled={!!busy}
                        onClick={() => { const r = prompt('Why cancel this payout? Its commissions go back to “ready to pay”.'); if (r !== null) post(p.id, { action: 'cancel', payout_id: p.id, reason: r }, 'Payout cancelled.') }}
                        style={btn('ghost', !!busy)}>Cancel</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section style={card}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap', marginBottom: 10 }}>
          <h2 style={{ fontSize: 16, margin: 0 }}>History & export</h2>
          <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', fontSize: 13 }}>
            <label>From <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} style={inputStyle} /></label>
            <label>To <input type="date" value={to} onChange={(e) => setTo(e.target.value)} style={inputStyle} /></label>
            <a href={exportHref('earnings')} style={{ ...btn('ghost'), textDecoration: 'none' }}>⬇ Earnings CSV</a>
            <a href={exportHref('payouts')} style={{ ...btn('ghost'), textDecoration: 'none' }}>⬇ Payouts CSV</a>
            <a href={`/api/admin/ambassadors/export?type=1099&year=${new Date().getFullYear() - 1}`} style={{ ...btn('ghost'), textDecoration: 'none' }}>⬇ 1099 report ({new Date().getFullYear() - 1})</a>
          </div>
        </div>
        {!data ? <Empty>Loading…</Empty> : data.recent.length === 0 ? <Empty>No completed payouts yet.</Empty> : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead><tr><th style={th}>Date</th><th style={th}>Ambassador</th><th style={th}>Status</th><th style={th}>Method</th><th style={th}>Reference</th><th style={{ ...th, textAlign: 'right' }}>Amount</th></tr></thead>
              <tbody>
                {data.recent.map((p) => (
                  <tr key={p.id}>
                    <td style={td}>{when(p.paid_at ?? p.cancelled_at ?? p.created_at)}</td>
                    <td style={td}>{p.ambassador?.name}</td>
                    <td style={td}><Pill status={p.status} /></td>
                    <td style={td}>{p.method}</td>
                    <td style={td}>{p.reference ?? '—'}</td>
                    <td style={{ ...td, textAlign: 'right', fontWeight: 700 }}>{money(p.amount_cents)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  )
}
