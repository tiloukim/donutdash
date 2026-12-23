'use client'

import { useCallback, useEffect, useState } from 'react'
import { api, btn, card, td, th, inputStyle, money, when, Pill, Empty, Notice, KIND_LABEL } from './shared'

interface Stats { clicks: number; unique_visitors: number; new_customers: number; new_merchants: number; completed_orders: number; pending_cents: number; available_cents: number; processing_cents: number; paid_cents: number; monthly_referrals: number; level: { name: string } | null }
interface Row { id: string; name: string; email: string; phone: string | null; city: string | null; status: string; applied_at: string; social_links: string[]; territory: string | null; tags: string[] | null; payout_requested_at: string | null; codes: { code: string; is_primary: boolean }[]; stats: Stats | null }
interface ListData { ambassadors: Row[]; total: number; page: number; page_size: number; counts: Record<string, number> }

const FILTERS = ['pending', 'approved', 'suspended', 'rejected', ''] as const

export default function AmbassadorsTab({ money: canMoney }: { money: boolean }) {
  const [status, setStatus] = useState<string>('pending')
  const [q, setQ] = useState('')
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(0)
  const [data, setData] = useState<ListData | null>(null)
  const [error, setError] = useState('')
  const [selected, setSelected] = useState<string | null>(null)
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [bulkMsg, setBulkMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null)
  const [bulkBusy, setBulkBusy] = useState(false)

  async function bulk(status: 'approved' | 'rejected') {
    const ids = [...picked]
    const reason = status === 'rejected' ? window.prompt(`Reason shown to ${ids.length} applicants:`, '') : null
    if (status === 'rejected' && reason === null) return
    if (status === 'approved' && !window.confirm(`Approve ${ids.length} applications? Each gets a referral code and a welcome email.`)) return
    setBulkBusy(true); setBulkMsg(null)
    try {
      const r = await api<{ done: number; failed: { error?: string }[] }>('/api/admin/ambassadors', { method: 'PATCH', json: { action: 'bulk', ids, status, reason } })
      setBulkMsg({ kind: r.failed.length ? 'error' : 'ok', text: `${status === 'approved' ? 'Approved' : 'Rejected'} ${r.done}.${r.failed.length ? ` ${r.failed.length} failed: ${r.failed[0]?.error ?? ''}` : ''}` })
      setPicked(new Set()); load()
    } catch (e) { setBulkMsg({ kind: 'error', text: (e as Error).message }) }
    setBulkBusy(false)
  }

  const load = useCallback(() => {
    const p = new URLSearchParams({ page: String(page) })
    if (status) p.set('status', status)
    if (query) p.set('q', query)
    api<ListData>(`/api/admin/ambassadors?${p}`).then((d) => { setData(d); setError('') }).catch((e) => setError(e.message))
  }, [status, query, page])
  useEffect(() => { load() }, [load])

  return (
    <div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 12 }}>
        {FILTERS.map((f) => (
          <button key={f || 'all'} type="button" onClick={() => { setStatus(f); setPage(0); setPicked(new Set()) }} style={btn(status === f ? 'primary' : 'ghost')}>
            {f ? f[0].toUpperCase() + f.slice(1) : 'All'}{f && data ? ` (${data.counts[f] ?? 0})` : ''}
          </button>
        ))}
        <form onSubmit={(e) => { e.preventDefault(); setQuery(q.trim()); setPage(0); setPicked(new Set()) }} style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, email, city, territory or code" aria-label="Search ambassadors" style={{ ...inputStyle, width: 260 }} />
          <button type="submit" style={btn('ghost')}>Search</button>
        </form>
      </div>

      {error && <Notice kind="error">{error}</Notice>}
      {bulkMsg && <Notice kind={bulkMsg.kind}>{bulkMsg.text}</Notice>}
      {status === 'pending' && picked.size > 0 && (
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 10 }}>
          <strong style={{ fontSize: 13 }}>{picked.size} selected</strong>
          <button type="button" disabled={bulkBusy} onClick={() => bulk('approved')} style={btn('success', bulkBusy)}>Approve selected</button>
          <button type="button" disabled={bulkBusy} onClick={() => bulk('rejected')} style={btn('danger', bulkBusy)}>Reject selected</button>
          <button type="button" onClick={() => setPicked(new Set())} style={btn('ghost')}>Clear</button>
        </div>
      )}

      <div style={{ ...card, padding: 0, overflowX: 'auto' }}>
        {!data ? <Empty>Loading…</Empty> : data.ambassadors.length === 0 ? (
          <Empty>{query ? 'No ambassadors match that search.' : status === 'pending' ? 'No applications waiting for review.' : 'No ambassadors here yet.'}</Empty>
        ) : (
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead><tr>
              {status === 'pending' && <th style={th}><input type="checkbox" aria-label="Select all"
                checked={data.ambassadors.length > 0 && data.ambassadors.every((r) => picked.has(r.id))}
                onChange={(e) => setPicked(e.target.checked ? new Set(data.ambassadors.map((r) => r.id)) : new Set())} /></th>}
              <th style={th}>Ambassador</th><th style={th}>City</th><th style={th}>Status</th><th style={th}>Code</th>
              <th style={th}>Clicks</th><th style={th}>Customers</th><th style={th}>Orders</th><th style={th}>Level</th>
              <th style={th}>Pending</th><th style={th}>Available</th><th style={th}>Paid</th><th style={th}>Applied</th>
            </tr></thead>
            <tbody>
              {data.ambassadors.map((r) => (
                <tr key={r.id} onClick={() => setSelected(r.id)} style={{ cursor: 'pointer', background: selected === r.id ? '#EEF2FF' : undefined }}>
                  {status === 'pending' && <td style={td} onClick={(e) => e.stopPropagation()}><input type="checkbox" aria-label={`Select ${r.name}`} checked={picked.has(r.id)}
                    onChange={(e) => setPicked((p) => { const n = new Set(p); if (e.target.checked) n.add(r.id); else n.delete(r.id); return n })} /></td>}
                  <td style={td}><div style={{ fontWeight: 700 }}>{r.name}{r.payout_requested_at && <span title="Asked to be paid" style={{ marginLeft: 6 }}>🙋</span>}</div><div style={{ color: '#6B7280', fontSize: 12 }}>{r.email}</div>
                    {(r.tags?.length ?? 0) > 0 && <div style={{ display: 'flex', gap: 4, marginTop: 3, flexWrap: 'wrap' }}>{r.tags!.map((t) => <span key={t} style={{ fontSize: 10, background: '#EEF2FF', color: '#3730A3', borderRadius: 999, padding: '1px 6px', fontWeight: 700 }}>{t}</span>)}</div>}</td>
                  <td style={td}>{r.city || '—'}{r.territory && <div style={{ fontSize: 12, color: '#6B7280' }}>{r.territory}</div>}</td>
                  <td style={td}><Pill status={r.status} /></td>
                  <td style={td}><code>{r.codes?.find((c) => c.is_primary)?.code ?? '—'}</code></td>
                  <td style={td}>{r.stats?.clicks ?? '—'}</td>
                  <td style={td}>{r.stats ? `${r.stats.new_customers}${r.stats.new_merchants ? ` + ${r.stats.new_merchants} shops` : ''}` : '—'}</td>
                  <td style={td}>{r.stats?.completed_orders ?? '—'}</td>
                  <td style={td}>{r.stats?.level?.name ?? '—'}</td>
                  <td style={td}>{r.stats ? money(r.stats.pending_cents) : '—'}</td>
                  <td style={td}>{r.stats ? money(r.stats.available_cents) : '—'}</td>
                  <td style={td}>{r.stats ? money(r.stats.paid_cents) : '—'}</td>
                  <td style={td}>{when(r.applied_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {data && data.total > data.page_size && (
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 8, fontSize: 13, alignItems: 'center' }}>
          <button type="button" disabled={page === 0} onClick={() => { setPage((p) => p - 1); setPicked(new Set()) }} style={btn('ghost', page === 0)}>Previous</button>
          <span>Page {page + 1} of {Math.ceil(data.total / data.page_size)}</span>
          <button type="button" disabled={(page + 1) * data.page_size >= data.total} onClick={() => { setPage((p) => p + 1); setPicked(new Set()) }} style={btn('ghost', (page + 1) * data.page_size >= data.total)}>Next</button>
        </div>
      )}

      {selected && <Detail key={selected} id={selected} canMoney={canMoney} onChanged={load} onClose={() => setSelected(null)} />}
    </div>
  )
}

interface DetailData {
  ambassador: Row & { motivation: string | null; admin_notes: string | null; status_reason: string | null; payout_method: string | null; payout_details: string | null; approved_at: string | null; reviewed_at: string | null; agreement_version: string | null; agreement_accepted_at: string | null; user: { w9_submitted_at: string | null } | null }
  stats: Stats | null
  codes: { id: string; code: string; is_primary: boolean; is_active: boolean; campaign_id: string | null }[]
  merchants: { id: string; shop_id: string; attributed_at: string; source: string; shop: { name: string; pos_enabled: boolean; is_active: boolean } | null }[]
  customer_count: number
  ledger: { id: string; kind: string; amount_cents: number; status: string; description: string | null; created_at: string; payout_id: string | null; shop_id: string | null; reversal_reason: string | null }[]
  payouts: { id: string; amount_cents: number; status: string; method: string; reference: string | null; created_at: string; paid_at: string | null }[]
  audit: { id: number; action: string; details: Record<string, unknown>; created_at: string; actor: { name: string } | null }[]
}

function Detail({ id, canMoney, onChanged, onClose }: { id: string; canMoney: boolean; onChanged: () => void; onClose: () => void }) {
  const [d, setD] = useState<DetailData | null>(null)
  const [err, setErr] = useState('')
  const [ok, setOk] = useState('')
  const [busy, setBusy] = useState(false)
  const [reason, setReason] = useState('')
  const [notes, setNotes] = useState('')
  const [newCode, setNewCode] = useState('')
  const [primaryCode, setPrimaryCode] = useState('')
  const [territory, setTerritory] = useState('')
  const [tags, setTags] = useState('')
  const [adjAmount, setAdjAmount] = useState('')
  const [adjReason, setAdjReason] = useState('')
  const [adjKey, setAdjKey] = useState(() => crypto.randomUUID())
  const [codeCampaign, setCodeCampaign] = useState('')
  const [campaigns, setCampaigns] = useState<{ id: string; name: string; is_active: boolean }[]>([])
  useEffect(() => {
    api<{ campaigns: { id: string; name: string; is_active: boolean }[] }>('/api/admin/ambassadors/campaigns').then((x) => setCampaigns(x.campaigns)).catch(() => {})
  }, [])
  const [shopQ, setShopQ] = useState('')
  const [shops, setShops] = useState<{ id: string; name: string; city: string; pos_enabled: boolean }[]>([])

  const load = useCallback(() => {
    api<DetailData>(`/api/admin/ambassadors?id=${id}`).then((x) => {
      setD(x); setNotes(x.ambassador.admin_notes ?? ''); setTerritory(x.ambassador.territory ?? ''); setTags((x.ambassador.tags ?? []).join(', '))
    }).catch((e) => setErr(e.message))
  }, [id])
  useEffect(() => { load() }, [load])

  async function act(action: string, extra: Record<string, unknown> = {}, success: string | ((r: Record<string, unknown>) => string) = 'Saved.'): Promise<boolean> {
    setBusy(true); setErr(''); setOk('')
    try {
      const r = await api<Record<string, unknown>>('/api/admin/ambassadors', { method: 'PATCH', json: { id, action, ...extra } })
      setOk(typeof success === 'string' ? success : success(r)); setReason(''); load(); onChanged()
      return true
    } catch (e) { setErr((e as Error).message); return false } finally { setBusy(false) }
  }
  const adjCents = (() => { const m = adjAmount.trim().match(/^(-)?\$?(\d{1,5})(?:\.(\d{1,2}))?$/); return m ? (m[1] ? -1 : 1) * (Number(m[2]) * 100 + Number((m[3] ?? '').padEnd(2, '0'))) : null })()

  async function searchShops() {
    if (shopQ.trim().length < 2) return
    const r = await api<{ shops: typeof shops }>(`/api/admin/ambassadors?shop_q=${encodeURIComponent(shopQ.trim())}`).catch(() => ({ shops: [] }))
    setShops(r.shops)
  }

  if (!d) return <div style={{ ...card, marginTop: 16 }}>{err ? <Notice kind="error">{err}</Notice> : 'Loading…'}</div>
  const a = d.ambassador
  const s = d.stats

  return (
    <section aria-label={`Ambassador ${a.name}`} style={{ ...card, marginTop: 16, borderColor: '#C7D2FE' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
        <div>
          <h2 style={{ margin: 0, fontSize: 20 }}>{a.name} <Pill status={a.status} /></h2>
          <div style={{ fontSize: 13, color: '#4B5563', marginTop: 4 }}>
            {a.email}{a.phone ? ` · ${a.phone}` : ''}{a.city ? ` · ${a.city}` : ''} · applied {when(a.applied_at)}
          </div>
          <div style={{ fontSize: 12, marginTop: 4, display: 'flex', gap: 12, flexWrap: 'wrap' }}>
            <span style={{ color: a.user?.w9_submitted_at ? '#065F46' : '#B45309', fontWeight: 700 }}>
              {a.user?.w9_submitted_at ? `✓ W-9 on file (${when(a.user.w9_submitted_at)})` : '⚠ No W-9 — payouts blocked'}
            </span>
            <span style={{ color: a.agreement_accepted_at ? '#065F46' : '#B45309', fontWeight: 700 }}>
              {a.agreement_accepted_at ? `✓ Agreement v${a.agreement_version} accepted ${when(a.agreement_accepted_at)}` : '⚠ Agreement not accepted — payouts blocked'}
            </span>
          </div>
          {a.social_links?.length > 0 && (
            <div style={{ fontSize: 13, marginTop: 4 }}>
              {a.social_links.map((l) => <a key={l} href={l} target="_blank" rel="noopener noreferrer nofollow" style={{ marginRight: 10, color: '#4F46E5' }}>{new URL(l).hostname}</a>)}
            </div>
          )}
        </div>
        <button type="button" onClick={onClose} style={btn('ghost')}>Close</button>
      </div>

      {err && <div style={{ marginTop: 12 }}><Notice kind="error">{err}</Notice></div>}
      {ok && <div style={{ marginTop: 12 }}><Notice kind="ok">{ok}</Notice></div>}

      {a.motivation && <p style={{ fontSize: 13, background: '#F9FAFB', padding: 10, borderRadius: 8, whiteSpace: 'pre-wrap' }}>{a.motivation}</p>}
      {a.status_reason && <p style={{ fontSize: 13, color: '#6B7280' }}>Last reason: {a.status_reason}</p>}

      {/* Review actions */}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', margin: '12px 0' }}>
        <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason (shown to the applicant on rejection)" style={{ ...inputStyle, flex: '1 1 260px' }} maxLength={1000} />
        {a.status === 'pending' && <>
          <button type="button" disabled={busy} onClick={() => act('approve', { reason }, 'Approved — a referral code was created.')} style={btn('success', busy)}>Approve</button>
          <button type="button" disabled={busy} onClick={() => act('reject', { reason }, 'Rejected.')} style={btn('danger', busy)}>Reject</button>
        </>}
        {a.status === 'approved' && <button type="button" disabled={busy} onClick={() => act('suspend', { reason }, 'Suspended. No new commissions until reinstated.')} style={btn('danger', busy)}>Suspend</button>}
        {a.status === 'approved' && canMoney && <button type="button" disabled={busy || !reason.trim()} title={reason.trim() ? '' : 'Enter a reason first'}
          onClick={() => { if (confirm('Suspend AND forfeit every unpaid commission (pending and available)? Use this for fraud or a serious breach of the agreement. Paid money is not affected.')) act('suspend', { reason, forfeit: true }, (r) => `Suspended and forfeited ${r.forfeited} unpaid commissions.`) }}
          style={btn('danger', busy || !reason.trim())}>Suspend + forfeit unpaid</button>}
        {(a.status === 'suspended' || a.status === 'rejected') && <button type="button" disabled={busy} onClick={() => act(a.status === 'rejected' ? 'approve' : 'reinstate', { reason }, 'Approved.')} style={btn('success', busy)}>{a.status === 'rejected' ? 'Approve anyway' : 'Reinstate'}</button>}
      </div>

      {s && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: 8, margin: '12px 0' }}>
          {([
            ['Clicks', `${s.clicks} (${s.unique_visitors} unique)`], ['Customers', d.customer_count], ['Merchants', s.new_merchants],
            ['Commissioned orders', s.completed_orders], ['This month', `${s.monthly_referrals} · ${s.level?.name ?? 'no level'}`],
            ['Pending', money(s.pending_cents)], ['Available', money(s.available_cents)], ['In payout', money(s.processing_cents)], ['Paid', money(s.paid_cents)],
          ] as [string, string | number][]).map(([k, v]) => (
            <div key={k} style={{ background: '#F9FAFB', borderRadius: 8, padding: '8px 10px' }}>
              <div style={{ fontSize: 11, color: '#6B7280', fontWeight: 700 }}>{k}</div>
              <div style={{ fontWeight: 800 }}>{v}</div>
            </div>
          ))}
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 16 }}>
        {/* Codes */}
        <div>
          <h3 style={{ fontSize: 15, margin: '8px 0' }}>Referral codes</h3>
          {d.codes.length === 0 ? <div style={{ fontSize: 13, color: '#6B7280' }}>Created on approval.</div> : (
            <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
              {d.codes.map((c) => (
                <li key={c.id} style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '4px 0', fontSize: 13 }}>
                  <code style={{ fontWeight: 700, textDecoration: c.is_active ? 'none' : 'line-through' }}>{c.code}</code>
                  {c.is_primary && <Pill status="approved" label="primary" />}
                  {c.campaign_id && <Pill status="processing" label="campaign" />}
                  <button type="button" disabled={busy} onClick={() => act('toggle_code', { code_id: c.id, active: !c.is_active })} style={{ ...btn('ghost', busy), padding: '3px 8px', fontSize: 12 }}>
                    {c.is_active ? 'Disable' : 'Enable'}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {a.status === 'approved' && (
            <form onSubmit={(e) => { e.preventDefault(); act('add_code', { code: newCode, campaign_id: codeCampaign || null }, 'Code added.').then(() => setNewCode('')) }} style={{ display: 'flex', gap: 6, marginTop: 8, flexWrap: 'wrap' }}>
              <input value={newCode} onChange={(e) => setNewCode(e.target.value.toUpperCase())} placeholder="Vanity code, e.g. MAYADONUTS" maxLength={20} style={{ ...inputStyle, flex: 1 }} />
              <select value={codeCampaign} onChange={(e) => setCodeCampaign(e.target.value)} aria-label="Campaign" style={inputStyle}>
                <option value="">No campaign</option>
                {campaigns.filter((c) => c.is_active).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
              <button type="submit" disabled={busy || newCode.length < 4} style={btn('ghost', busy || newCode.length < 4)}>Add</button>
            </form>
          )}

          {a.status === 'approved' && (
            <form onSubmit={(e) => { e.preventDefault(); act('set_code', { code: primaryCode }, (r) => `Primary code is now ${r.code}. The old code keeps working.`).then((ok2) => { if (ok2) setPrimaryCode('') }) }}
              style={{ display: 'flex', gap: 6, marginTop: 8, flexWrap: 'wrap' }}>
              <input value={primaryCode} onChange={(e) => setPrimaryCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))} placeholder="New primary code (no cooldown)" maxLength={20} style={{ ...inputStyle, flex: 1 }} aria-label="New primary code" />
              <button type="submit" disabled={busy || primaryCode.length < 4} style={btn('ghost', busy || primaryCode.length < 4)}>Make primary</button>
            </form>
          )}

          <h3 style={{ fontSize: 15, margin: '16px 0 8px' }}>Territory & tags</h3>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <input value={territory} onChange={(e) => setTerritory(e.target.value)} placeholder="Territory, e.g. North Dallas" maxLength={120} style={{ ...inputStyle, flex: '1 1 160px' }} aria-label="Territory" />
            <input value={tags} onChange={(e) => setTags(e.target.value)} placeholder="Tags, comma separated: student, khmer, vip" style={{ ...inputStyle, flex: '1 1 200px' }} aria-label="Tags" />
            <button type="button" disabled={busy} onClick={() => act('meta', { territory, tags }, 'Saved.')} style={btn('ghost', busy)}>Save</button>
          </div>
          <div style={{ fontSize: 11, color: '#9CA3AF', marginTop: 3 }}>Private to admins.</div>

          {canMoney && a.status !== 'pending' && (
            <>
              <h3 style={{ fontSize: 15, margin: '16px 0 8px' }}>Bonus or deduction</h3>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <input value={adjAmount} onChange={(e) => setAdjAmount(e.target.value)} placeholder="$ e.g. 10 or -5" inputMode="decimal" style={{ ...inputStyle, width: 110 }} aria-label="Amount" />
                <input value={adjReason} onChange={(e) => setAdjReason(e.target.value)} placeholder="Reason (shown to the ambassador)" maxLength={500} style={{ ...inputStyle, flex: 1 }} aria-label="Reason" />
                <button type="button" disabled={busy || !adjCents || !adjReason.trim()}
                  onClick={() => { if (adjCents && confirm(`${adjCents > 0 ? 'Add' : 'Deduct'} ${money(Math.abs(adjCents))} ${adjCents > 0 ? 'to' : 'from'} ${a.name}'s available balance?`)) act('adjust', { amount_cents: adjCents, reason: adjReason, key: adjKey }, 'Adjustment recorded.').then((ok2) => { if (ok2) { setAdjAmount(''); setAdjReason(''); setAdjKey(crypto.randomUUID()) } }) }}
                  style={btn('ghost', busy || !adjCents || !adjReason.trim())}>Record</button>
              </div>
              <div style={{ fontSize: 11, color: '#9CA3AF', marginTop: 3 }}>Available immediately and included in the next payout. Audited.</div>
            </>
          )}

          <h3 style={{ fontSize: 15, margin: '16px 0 8px' }}>Admin notes</h3>
          <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={3} maxLength={4000} style={{ ...inputStyle, width: '100%' }} placeholder="Private — never shown to the ambassador" />
          <button type="button" disabled={busy} onClick={() => act('note', { notes }, 'Notes saved.')} style={{ ...btn('ghost', busy), marginTop: 6 }}>Save notes</button>
          <div style={{ fontSize: 12, color: '#6B7280', marginTop: 10 }}>Payout preference: {a.payout_method ?? 'not set'}{a.payout_details ? ` — ${a.payout_details}` : ''}</div>
        </div>

        {/* Merchants */}
        <div>
          <h3 style={{ fontSize: 15, margin: '8px 0' }}>Referred shops</h3>
          {d.merchants.length === 0 ? <div style={{ fontSize: 13, color: '#6B7280' }}>None yet.</div> : (
            <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
              {d.merchants.map((m) => {
                const posAwarded = d.ledger.some((l) => l.kind === 'merchant_pos_paid' && l.status !== 'reversed' && l.shop_id === m.shop_id)
                return (
                  <li key={m.id} style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '4px 0', fontSize: 13, flexWrap: 'wrap' }}>
                    <strong>{m.shop?.name ?? m.shop_id}</strong>
                    <span style={{ color: '#6B7280' }}>{when(m.attributed_at)} · {m.source}</span>
                    {canMoney && a.status === 'approved' && m.shop?.pos_enabled && !posAwarded && (
                      <button type="button" disabled={busy}
                        onClick={() => { if (confirm(`Confirm that ${m.shop?.name} is now a paying POS customer? This awards the POS merchant commission once.`)) act('confirm_pos', { shop_id: m.shop_id }, 'POS merchant commission added.') }}
                        style={{ ...btn('ghost', busy), padding: '3px 8px', fontSize: 12 }}>
                        Confirm paying POS
                      </button>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
          {canMoney && a.status === 'approved' && (
            <div style={{ marginTop: 10 }}>
              <div style={{ fontSize: 12, color: '#6B7280', marginBottom: 4 }}>Attribute a new shop (only shops with no completed orders yet):</div>
              <div style={{ display: 'flex', gap: 6 }}>
                <input value={shopQ} onChange={(e) => setShopQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); searchShops() } }} placeholder="Shop name" style={{ ...inputStyle, flex: 1 }} />
                <button type="button" onClick={searchShops} style={btn('ghost')}>Find</button>
              </div>
              {shops.map((sh) => (
                <div key={sh.id} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, padding: '4px 0' }}>
                  <span>{sh.name} <span style={{ color: '#6B7280' }}>{sh.city}</span></span>
                  <button type="button" disabled={busy} onClick={() => act('attribute_shop', { shop_id: sh.id }, `${sh.name} attributed.`).then(() => setShops([]))} style={{ ...btn('ghost', busy), padding: '3px 8px', fontSize: 12 }}>Attribute</button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <h3 style={{ fontSize: 15, margin: '16px 0 8px' }}>Commission ledger</h3>
      {d.ledger.length === 0 ? <div style={{ fontSize: 13, color: '#6B7280' }}>No commissions yet.</div> : (
        <div style={{ overflowX: 'auto', maxHeight: 320, overflowY: 'auto', border: '1px solid #F3F4F6', borderRadius: 8 }}>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead><tr><th style={th}>Date</th><th style={th}>Kind</th><th style={th}>Description</th><th style={th}>Status</th><th style={{ ...th, textAlign: 'right' }}>Amount</th></tr></thead>
            <tbody>
              {d.ledger.map((l) => (
                <tr key={l.id}>
                  <td style={td}>{when(l.created_at)}</td>
                  <td style={td}>{KIND_LABEL[l.kind] ?? l.kind}</td>
                  <td style={td}>{l.description}{l.reversal_reason ? <div style={{ color: '#B91C1C', fontSize: 12 }}>{l.reversal_reason}</div> : null}</td>
                  <td style={td}><Pill status={l.status === 'available' && l.payout_id ? 'processing' : l.status} label={l.status === 'available' && l.payout_id ? 'in payout' : undefined} /></td>
                  <td style={{ ...td, textAlign: 'right', fontWeight: 700, color: l.amount_cents < 0 ? '#B91C1C' : undefined }}>{money(l.amount_cents)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 16 }}>
        <div>
          <h3 style={{ fontSize: 15, margin: '16px 0 8px' }}>Payouts</h3>
          {d.payouts.length === 0 ? <div style={{ fontSize: 13, color: '#6B7280' }}>None.</div> : d.payouts.map((p) => (
            <div key={p.id} style={{ fontSize: 13, padding: '4px 0' }}>
              <strong>{money(p.amount_cents)}</strong> <Pill status={p.status} /> {p.method}{p.reference ? ` · ${p.reference}` : ''} · {when(p.paid_at ?? p.created_at)}
            </div>
          ))}
        </div>
        <div>
          <h3 style={{ fontSize: 15, margin: '16px 0 8px' }}>History</h3>
          <div style={{ maxHeight: 220, overflowY: 'auto' }}>
            {d.audit.map((h) => (
              <div key={h.id} style={{ fontSize: 12, padding: '3px 0', borderBottom: '1px solid #F3F4F6' }}>
                <span style={{ color: '#6B7280' }}>{when(h.created_at)}</span> · <strong>{h.action.replace(/_/g, ' ')}</strong> · {h.actor?.name ?? 'system'}
                {typeof h.details?.reason === 'string' && h.details.reason ? ` — ${h.details.reason}` : ''}
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  )
}
