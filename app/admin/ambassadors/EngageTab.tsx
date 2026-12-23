'use client'

import { useCallback, useEffect, useState } from 'react'
import { parseDollarsToCents } from '@/lib/ambassador/core'
import { api, btn, card, th, td, inputStyle, money, when, Pill, Empty, Notice } from './shared'

interface ChallengeRow { id: string; name: string; description: string | null; metric: string; target: number; reward_cents: number; starts_at: string | null; ends_at: string | null; is_active: boolean; winners: number }
interface AnnouncementRow { id: string; title: string; body: string; link_url: string | null; send_email: boolean; is_active: boolean; created_at: string }

const METRIC_LABEL: Record<string, string> = { first_orders: 'New customers', new_merchants: 'New shops', completed_orders: 'Referred orders (first + repeat)' }

/** Challenges & milestones (paid bonuses) and announcements to ambassadors. */
export default function EngageTab() {
  const [data, setData] = useState<{ challenges: ChallengeRow[]; announcements: AnnouncementRow[]; money: boolean } | null>(null)
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null)
  const [ch, setCh] = useState({ name: '', description: '', metric: 'first_orders', target: '5', reward: '20', starts_at: '', ends_at: '' })
  const [an, setAn] = useState({ title: '', body: '', link_url: '', send_email: false })
  const [busy, setBusy] = useState(false)

  const load = useCallback(() => {
    api<{ challenges: ChallengeRow[]; announcements: AnnouncementRow[]; money: boolean }>('/api/admin/ambassadors/engage')
      .then(setData).catch((e) => setMsg({ kind: 'error', text: e.message }))
  }, [])
  useEffect(() => { load() }, [load])

  async function run(fn: () => Promise<unknown>, ok: string) {
    setBusy(true); setMsg(null)
    try { await fn(); setMsg({ kind: 'ok', text: ok }); load() } catch (e) { setMsg({ kind: 'error', text: (e as Error).message }) }
    setBusy(false)
  }

  if (!data) return msg ? <Notice kind={msg.kind}>{msg.text}</Notice> : <Empty>Loading…</Empty>
  const reward = parseDollarsToCents(ch.reward)
  const localToIso = (v: string) => (v ? new Date(v).toISOString() : null)

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      {msg && <Notice kind={msg.kind}>{msg.text}</Notice>}

      <section style={card}>
        <h2 style={{ fontSize: 16, margin: '0 0 4px' }}>🎯 Challenges & milestones</h2>
        <p style={{ fontSize: 13, color: '#6B7280', margin: '0 0 12px' }}>
          A one-time bonus for every ambassador who reaches the target. Leave both dates empty for a lifetime milestone (e.g. “10 new customers → $25”).
          Only qualifying, non-reversed, non-held commissions count. Bonuses are checked every 10 minutes and wait the bonus pending period before they can be paid.
        </p>
        {data.money && (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 8, marginBottom: 14, alignItems: 'end' }}>
            <label style={{ fontSize: 12 }}>Name<input value={ch.name} onChange={(e) => setCh({ ...ch, name: e.target.value })} placeholder="Holiday sprint" style={{ ...inputStyle, width: '100%' }} /></label>
            <label style={{ fontSize: 12 }}>What counts<select value={ch.metric} onChange={(e) => setCh({ ...ch, metric: e.target.value })} style={{ ...inputStyle, width: '100%' }}>
              {Object.entries(METRIC_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
            <label style={{ fontSize: 12 }}>Target<input value={ch.target} onChange={(e) => setCh({ ...ch, target: e.target.value.replace(/\D/g, '') })} inputMode="numeric" style={{ ...inputStyle, width: '100%' }} /></label>
            <label style={{ fontSize: 12 }}>Bonus ($)<input value={ch.reward} onChange={(e) => setCh({ ...ch, reward: e.target.value })} inputMode="decimal" style={{ ...inputStyle, width: '100%' }} /></label>
            <label style={{ fontSize: 12 }}>Starts (optional)<input type="datetime-local" value={ch.starts_at} onChange={(e) => setCh({ ...ch, starts_at: e.target.value })} style={{ ...inputStyle, width: '100%' }} /></label>
            <label style={{ fontSize: 12 }}>Ends (optional)<input type="datetime-local" value={ch.ends_at} onChange={(e) => setCh({ ...ch, ends_at: e.target.value })} style={{ ...inputStyle, width: '100%' }} /></label>
            <label style={{ fontSize: 12, gridColumn: '1 / -1' }}>Description (shown to ambassadors)<input value={ch.description} onChange={(e) => setCh({ ...ch, description: e.target.value })} style={{ ...inputStyle, width: '100%' }} /></label>
            <div>
              <button type="button" disabled={busy || !ch.name.trim() || reward == null || reward <= 0 || !Number(ch.target)}
                onClick={() => run(() => api('/api/admin/ambassadors/engage', { method: 'POST', json: {
                  type: 'challenge', name: ch.name, description: ch.description, metric: ch.metric, target: Number(ch.target), reward_cents: reward,
                  starts_at: localToIso(ch.starts_at), ends_at: localToIso(ch.ends_at) } }), 'Challenge created.')}
                style={btn('primary', busy || !ch.name.trim() || reward == null || reward <= 0)}>Create challenge</button>
            </div>
          </div>
        )}
        {data.challenges.length === 0 ? <Empty>No challenges yet.</Empty> : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead><tr><th style={th}>Challenge</th><th style={th}>Goal</th><th style={th}>When</th><th style={{ ...th, textAlign: 'right' }}>Bonus</th><th style={{ ...th, textAlign: 'right' }}>Earned by</th><th style={th}></th></tr></thead>
              <tbody>{data.challenges.map((c) => (
                <tr key={c.id}>
                  <td style={td}><strong>{c.name}</strong> {!c.is_active && <Pill status="cancelled" label="off" />}{c.description && <div style={{ fontSize: 12, color: '#6B7280' }}>{c.description}</div>}</td>
                  <td style={td}>{c.target} {METRIC_LABEL[c.metric]?.toLowerCase()}</td>
                  <td style={td}>{!c.starts_at && !c.ends_at ? 'Lifetime' : `${when(c.starts_at)} → ${when(c.ends_at)}`}</td>
                  <td style={{ ...td, textAlign: 'right' }}>{money(c.reward_cents)}</td>
                  <td style={{ ...td, textAlign: 'right' }}>{c.winners}</td>
                  <td style={td}>{data.money && <button type="button" disabled={busy} style={btn('ghost', busy)}
                    onClick={() => run(() => api('/api/admin/ambassadors/engage', { method: 'PATCH', json: { type: 'challenge', id: c.id, is_active: !c.is_active } }), c.is_active ? 'Challenge turned off.' : 'Challenge turned on.')}>
                    {c.is_active ? 'Turn off' : 'Turn on'}</button>}</td>
                </tr>))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section style={card}>
        <h2 style={{ fontSize: 16, margin: '0 0 4px' }}>📢 Announcements</h2>
        <p style={{ fontSize: 13, color: '#6B7280', margin: '0 0 12px' }}>Shown at the top of every approved ambassador’s dashboard and sent as a push notification. Tick “email” to email it too (to those who allow emails).</p>
        <div style={{ display: 'grid', gap: 8, marginBottom: 14 }}>
          <input value={an.title} onChange={(e) => setAn({ ...an, title: e.target.value })} placeholder="Title" maxLength={120} style={inputStyle} />
          <textarea value={an.body} onChange={(e) => setAn({ ...an, body: e.target.value })} placeholder="Message" rows={3} maxLength={2000} style={{ ...inputStyle, fontFamily: 'inherit' }} />
          <input value={an.link_url} onChange={(e) => setAn({ ...an, link_url: e.target.value })} placeholder="Link (optional): https://… or /shops" style={inputStyle} />
          <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
            <label style={{ fontSize: 13 }}><input type="checkbox" checked={an.send_email} onChange={(e) => setAn({ ...an, send_email: e.target.checked })} /> Email it too</label>
            <button type="button" disabled={busy || !an.title.trim() || !an.body.trim()}
              onClick={() => { if (window.confirm('Post this to every approved ambassador?')) run(async () => { await api('/api/admin/ambassadors/engage', { method: 'POST', json: { type: 'announcement', ...an } }); setAn({ title: '', body: '', link_url: '', send_email: false }) }, 'Announcement posted.') }}
              style={btn('primary', busy || !an.title.trim() || !an.body.trim())}>Post announcement</button>
          </div>
        </div>
        {data.announcements.length === 0 ? <Empty>No announcements yet.</Empty> : data.announcements.map((a) => (
          <div key={a.id} style={{ borderTop: '1px solid #F3F4F6', padding: '10px 0', display: 'flex', justifyContent: 'space-between', gap: 12 }}>
            <div><strong>{a.title}</strong> {!a.is_active && <Pill status="cancelled" label="hidden" />} {a.send_email && <Pill status="processing" label="emailed" />}
              <div style={{ fontSize: 13, color: '#374151', whiteSpace: 'pre-wrap' }}>{a.body}</div>
              <div style={{ fontSize: 12, color: '#9CA3AF' }}>{when(a.created_at)}</div></div>
            <button type="button" disabled={busy} style={btn('ghost', busy)}
              onClick={() => run(() => api('/api/admin/ambassadors/engage', { method: 'PATCH', json: { type: 'announcement', id: a.id, is_active: !a.is_active } }), a.is_active ? 'Hidden from dashboards.' : 'Shown again.')}>
              {a.is_active ? 'Hide' : 'Show'}</button>
          </div>
        ))}
      </section>
    </div>
  )
}
