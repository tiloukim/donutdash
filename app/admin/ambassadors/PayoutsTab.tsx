'use client'

import { useCallback, useEffect, useState } from 'react'
import { api, btn, card, td, th, inputStyle, money, when, Pill, Empty, Notice } from './shared'

interface Amb { name: string; email: string; status?: string; payout_method: string | null; payout_details: string | null; w9_on_file?: boolean; agreement_accepted?: boolean }
interface Payable { ambassador_id: string; available_cents: number; entry_count: number; oldest_at: string; eligible: boolean; meets_minimum: boolean; requested_at: string | null; blockers: string[]; ambassador: Amb | null }
interface Payout { id: string; ambassador_id: string; amount_cents: number; entry_count: number; status: string; method: string; reference: string | null; notes: string | null; created_at: string; paid_at: string | null; cancelled_at: string | null; ambassador: Amb | null }
interface Data { payable: Payable[]; open: Payout[]; recent: Payout[]; min_payout_cents: number }

const BLOCKER_LABEL: Record<string, string> = {
  no_w9: 'No W-9', no_agreement: 'Agreement not accepted', no_payout_details: 'No payout details',
  status_suspended: 'Suspended', status_pending: 'Not approved', status_rejected: 'Rejected',
}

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

  async function post(key: string, json: Record<string, unknown>, success: string | ((r: Record<string, unknown>) => string)) {
    setBusy(key); setErr(''); setOk('')
    try {
      const r = await api<Record<string, unknown>>('/api/admin/ambassadors/payouts', { method: 'POST', json })
      setOk(typeof success === 'string' ? success : success(r)); load()
    } catch (e) {
      const m = (e as Error).message
      // Below the minimum: ask, then retry with force.
      if (json.action === 'create' && /minimum payout/i.test(m) && window.confirm(m)) {
        setBusy(null)
        return post(key, { ...json, force: true }, success)
      }
      setErr(m)
    } finally { setBusy(null) }
  }
  const readyCount = data?.payable.filter((p) => p.eligible && p.meets_minimum).length ?? 0
  const readyTotal = data?.payable.filter((p) => p.eligible && p.meets_minimum).reduce((n, p) => n + Number(p.available_cents), 0) ?? 0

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
          {data && <> Minimum payout: <strong>{money(data.min_payout_cents)}</strong> (Rules &amp; settings).</>}
        </p>
        {data && readyCount > 0 && (
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 12, flexWrap: 'wrap' }}>
            <button type="button" disabled={!!busy}
              onClick={() => { if (window.confirm(`Create ${readyCount} payouts totalling ${money(readyTotal)}? Nothing is sent — you pay each one, then record it below.`)) post('bulk', { action: 'bulk_create', method: 'manual', batch_key: crypto.randomUUID() }, (r) => `Created ${r.created} payouts.${(r.failed as unknown[])?.length ? ` ${(r.failed as unknown[]).length} could not be created.` : ''}`) }}
              style={btn('primary', !!busy)}>Create all {readyCount} eligible payouts ({money(readyTotal)})</button>
            <span style={{ fontSize: 12, color: '#6B7280' }}>Skips anyone below the minimum or missing a W-9, agreement or payout details.</span>
          </div>
        )}
        {!data ? <Empty>Loading…</Empty> : data.payable.length === 0 ? <Empty>Nobody is owed anything right now.</Empty> : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead><tr><th style={th}>Ambassador</th><th style={th}>Pays to</th><th style={th}>Entries</th><th style={th}>Oldest</th><th style={{ ...th, textAlign: 'right' }}>Amount</th><th style={th}></th></tr></thead>
              <tbody>
                {data.payable.map((p) => {
                  const a = p.ambassador
                  const method = methods[p.ambassador_id] ?? (METHODS.includes(a?.payout_method as typeof METHODS[number]) ? a!.payout_method! : 'manual')
                  const missing = p.blockers.filter((b) => b !== 'no_payout_details' && !b.startsWith('status_')).map((b) => BLOCKER_LABEL[b] ?? b)
                  const blocked = !p.eligible
                  return (
                    <tr key={p.ambassador_id}>
                      <td style={td}><strong>{a?.name ?? p.ambassador_id}</strong><div style={{ fontSize: 12, color: '#6B7280' }}>{a?.email}</div>{a?.status !== 'approved' && <Pill status={a?.status ?? 'suspended'} />}{missing.map((m) => <div key={m} style={{ fontSize: 12, color: '#B45309', fontWeight: 700 }}>⚠ {m}</div>)}
                        {p.requested_at && <div style={{ fontSize: 12, color: '#4F46E5', fontWeight: 700 }}>🙋 Requested {when(p.requested_at)}</div>}
                        {!p.meets_minimum && <div style={{ fontSize: 12, color: '#6B7280' }}>Below minimum</div>}</td>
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
        <p style={{ fontSize: 13, color: '#6B7280', margin: '0 0 10px' }}>
          Pay each one outside DonutDash, then record the transaction ID or check number.
          {data && data.open.length > 0 && <> <a href="/api/admin/ambassadors/export?type=sheet" style={{ color: '#4F46E5', fontWeight: 700 }}>⬇ Payout sheet (who to pay, where, how much)</a></>}
        </p>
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
