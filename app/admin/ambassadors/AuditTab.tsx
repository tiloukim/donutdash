'use client'

import { useCallback, useEffect, useState } from 'react'
import { api, btn, card, td, th, inputStyle, when, Empty, Notice } from './shared'

interface Entry { id: number; action: string; details: Record<string, unknown>; created_at: string; ambassador_id: string | null; actor: { name: string; role: string } | null; ambassador: { name: string } | null }

const ACTIONS = ['', 'applied', 'reapplied', 'status_approved', 'status_rejected', 'status_suspended', 'payout_created', 'payout_paid', 'payout_cancelled',
  'pos_merchant_confirmed', 'merchant_attributed', 'code_added', 'code_disabled', 'code_enabled', 'rules_updated', 'campaign_created', 'campaign_updated', 'notes_updated', 'profile_updated', 'export']

export default function AuditTab() {
  const [entries, setEntries] = useState<Entry[] | null>(null)
  const [action, setAction] = useState('')
  const [err, setErr] = useState('')
  const [more, setMore] = useState(true)

  const load = useCallback((before?: number) => {
    const p = new URLSearchParams()
    if (action) p.set('action', action)
    if (before) p.set('before', String(before))
    api<{ entries: Entry[] }>(`/api/admin/ambassadors/audit?${p}`)
      .then((d) => { setEntries((e) => (before ? [...(e ?? []), ...d.entries] : d.entries)); setMore(d.entries.length === 100) })
      .catch((e) => setErr(e.message))
  }, [action])
  useEffect(() => { load() }, [load])

  return (
    <section style={{ ...card, overflowX: 'auto' }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 10 }}>
        <label style={{ fontSize: 13 }}>Action{' '}
          <select value={action} onChange={(e) => { setEntries(null); setAction(e.target.value) }} style={inputStyle}>
            {ACTIONS.map((a) => <option key={a} value={a}>{a ? a.replace(/_/g, ' ') : 'All'}</option>)}
          </select>
        </label>
      </div>
      {err && <Notice kind="error">{err}</Notice>}
      {!entries ? <Empty>Loading…</Empty> : entries.length === 0 ? <Empty>Nothing recorded yet.</Empty> : (
        <>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead><tr><th style={th}>When</th><th style={th}>Who</th><th style={th}>Action</th><th style={th}>Ambassador</th><th style={th}>Details</th></tr></thead>
            <tbody>
              {entries.map((e) => (
                <tr key={e.id}>
                  <td style={td}>{when(e.created_at)}</td>
                  <td style={td}>{e.actor ? `${e.actor.name} (${e.actor.role})` : 'system'}</td>
                  <td style={td}><strong>{e.action.replace(/_/g, ' ')}</strong></td>
                  <td style={td}>{e.ambassador?.name ?? '—'}</td>
                  <td style={{ ...td, fontFamily: 'monospace', fontSize: 11, maxWidth: 420, wordBreak: 'break-word' }}>{Object.keys(e.details ?? {}).length ? JSON.stringify(e.details) : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {more && <div style={{ marginTop: 10 }}><button type="button" onClick={() => load(entries[entries.length - 1]?.id)} style={btn('ghost')}>Load older</button></div>}
        </>
      )}
    </section>
  )
}
