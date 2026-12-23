'use client'

// Dashboard sections added with migration 0002: getting-started checklist,
// news and activity, weekly chart, funnel, channels, challenges, leaderboard,
// custom code, invite note, flyers, referrals list, payout request, settings
// and FAQ.

import { useState } from 'react'
import type { AmbKey, AmbLang } from '@/lib/ambassador/i18n'
import { formatCents } from '@/lib/ambassador/core'
import { BRAND, card, input, primaryBtn, ghostBtn } from '../ui'

type TFn = (key: AmbKey, vars?: Record<string, string | number>) => string

export interface SeriesRow { week_start: string; clicks: number; new_customers: number; first_orders: number; earned_cents: number }
export interface ChannelRow { channel: string; clicks: number; new_customers: number; first_orders: number }
export interface Referral { type: 'customer' | 'merchant'; name: string; joined_at: string; first_order_at: string | null; channel: string | null; orders?: number; earned_cents: number; active?: boolean; pos?: boolean }
export interface Challenge { id: string; name: string; description: string | null; metric: string; target: number; reward_cents: number; starts_at: string | null; ends_at: string | null; progress: number; completed: boolean }
export interface Notification { id: number; kind: string; payload: Record<string, unknown>; created_at: string }
export interface Announcement { id: string; title: string; body: string; link_url: string | null; created_at: string }
export interface Leaderboard { enabled: boolean; rows: { rank: number; name: string; referrals: number; me: boolean }[]; my_rank: number | null }

const h2 = { fontSize: 18, margin: '0 0 12px', color: BRAND.ink } as const
const fmt = (iso: string, lang: AmbLang) =>
  new Date(iso).toLocaleDateString(lang === 'km' ? 'km-KH' : 'en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'America/Chicago' })

async function patchMe(body: Record<string, unknown>): Promise<{ ok: boolean; error?: string }> {
  const res = await fetch('/api/ambassador/me', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null)
  if (!res) return { ok: false }
  const j = await res.json().catch(() => ({}))
  return { ok: res.ok, error: j.error }
}

// ── Tabs ────────────────────────────────────────────────────────────────
export type TabKey = 'overview' | 'share' | 'referrals' | 'earnings' | 'settings'
export function Tabs({ tab, setTab, t }: { tab: TabKey; setTab: (k: TabKey) => void; t: TFn }) {
  const tabs: TabKey[] = ['overview', 'share', 'referrals', 'earnings', 'settings']
  return (
    <div role="tablist" aria-label="Dashboard sections" style={{ display: 'flex', gap: 6, overflowX: 'auto', paddingBottom: 2 }}>
      {tabs.map((k) => (
        <button key={k} role="tab" type="button" aria-selected={tab === k} onClick={() => setTab(k)}
          style={{ padding: '9px 16px', borderRadius: 999, border: `1px solid ${tab === k ? BRAND.orange : BRAND.line}`, background: tab === k ? BRAND.orange : '#fff',
            color: tab === k ? '#fff' : BRAND.ink, fontWeight: 700, fontSize: 14, cursor: 'pointer', whiteSpace: 'nowrap' }}>
          {t(`tab.${k}` as AmbKey)}
        </button>
      ))}
    </div>
  )
}

// ── Getting started ─────────────────────────────────────────────────────
export function Checklist({ items, t, go }: { items: { key: AmbKey; done: boolean; tab: TabKey }[]; t: TFn; go: (k: TabKey) => void }) {
  const left = items.filter((i) => !i.done).length
  if (left === 0) return null
  return (
    <section style={card} aria-labelledby="check-title">
      <h2 id="check-title" style={h2}>{t('check.title')} <span style={{ fontSize: 13, color: BRAND.muted, fontWeight: 600 }}>{items.length - left}/{items.length}</span></h2>
      <div style={{ height: 8, background: BRAND.cream, borderRadius: 99, overflow: 'hidden', marginBottom: 12 }}>
        <div style={{ width: `${((items.length - left) / items.length) * 100}%`, height: '100%', background: BRAND.orange }} />
      </div>
      <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 6 }}>
        {items.map((i) => (
          <li key={i.key}>
            <button type="button" onClick={() => go(i.tab)} disabled={i.done}
              style={{ background: 'none', border: 'none', padding: '4px 0', cursor: i.done ? 'default' : 'pointer', fontSize: 14, color: i.done ? BRAND.muted : BRAND.ink, textDecoration: i.done ? 'line-through' : 'none', textAlign: 'left' }}>
              {i.done ? '✅' : '⬜️'} {t(i.key)}
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}

// ── News & activity ─────────────────────────────────────────────────────
export function News({ items, t, lang }: { items: Announcement[]; t: TFn; lang: AmbLang }) {
  if (!items.length) return null
  return (
    <section style={{ ...card, borderColor: '#FBCFE8', background: '#FFF5FA' }} aria-labelledby="news-title">
      <h2 id="news-title" style={h2}>📢 {t('news.title')}</h2>
      {items.map((a) => (
        <article key={a.id} style={{ borderTop: `1px dashed ${BRAND.line}`, paddingTop: 10, marginTop: 10 }}>
          <div style={{ fontWeight: 800 }}>{a.title} <span style={{ fontWeight: 400, fontSize: 12, color: BRAND.muted }}>· {fmt(a.created_at, lang)}</span></div>
          <p style={{ margin: '4px 0', fontSize: 14, lineHeight: 1.5, whiteSpace: 'pre-wrap' }}>{a.body}</p>
          {a.link_url && <a href={a.link_url} style={{ color: BRAND.orange, fontWeight: 700, fontSize: 14 }}>→ {a.link_url.replace(/^https?:\/\//, '')}</a>}
        </article>
      ))}
    </section>
  )
}

export function Activity({ items, t, lang }: { items: Notification[]; t: TFn; lang: AmbLang }) {
  return (
    <section style={card} aria-labelledby="act-title">
      <h2 id="act-title" style={h2}>{t('activity.title')}</h2>
      {items.length === 0 ? <p style={{ margin: 0, color: BRAND.muted }}>{t('activity.none')}</p> : (
        <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
          {items.slice(0, 10).map((n) => (
            <li key={n.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 10, padding: '7px 0', borderTop: `1px solid ${BRAND.line}`, fontSize: 14 }}>
              <span>{t(`notif.${n.kind}` as AmbKey, {
                amount: formatCents(Number(n.payload.amount_cents ?? 0)),
                level: String(n.payload.level ?? ''),
                title: String(n.payload.title ?? ''),
              })}</span>
              <span style={{ color: BRAND.muted, whiteSpace: 'nowrap', fontSize: 12 }}>{fmt(n.created_at, lang)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

// ── Performance ─────────────────────────────────────────────────────────
export function WeeklyChart({ rows, t, lang }: { rows: SeriesRow[]; t: TFn; lang: AmbLang }) {
  const [metric, setMetric] = useState<'clicks' | 'new_customers' | 'earned_cents'>('new_customers')
  const vals = rows.map((r) => Number(r[metric]))
  const max = Math.max(1, ...vals)
  const label = (v: number) => (metric === 'earned_cents' ? formatCents(v) : v.toLocaleString())
  const total = vals.reduce((a, b) => a + b, 0)
  return (
    <section style={card} aria-labelledby="perf-title">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
        <h2 id="perf-title" style={{ ...h2, margin: 0 }}>{t('perf.title')}</h2>
        <div style={{ display: 'flex', gap: 4 }}>
          {(['clicks', 'new_customers', 'earned_cents'] as const).map((m) => (
            <button key={m} type="button" onClick={() => setMetric(m)} aria-pressed={metric === m}
              style={{ fontSize: 12, padding: '5px 10px', borderRadius: 99, border: `1px solid ${BRAND.line}`, cursor: 'pointer',
                background: metric === m ? BRAND.ink : '#fff', color: metric === m ? '#fff' : BRAND.ink, fontWeight: 700 }}>
              {t(m === 'clicks' ? 'perf.clicks' : m === 'new_customers' ? 'perf.customers' : 'perf.earned')}
            </button>
          ))}
        </div>
      </div>
      <div style={{ fontSize: 24, fontWeight: 900, color: BRAND.ink, marginBottom: 8 }}>{label(total)}</div>
      <div role="img" aria-label={`${t('perf.title')}: ${rows.map((r, i) => `${r.week_start} ${label(vals[i])}`).join(', ')}`}
        style={{ display: 'flex', alignItems: 'flex-end', gap: 4, height: 120 }}>
        {rows.map((r, i) => (
          <div key={r.week_start} title={`${fmt(r.week_start, lang)}: ${label(vals[i])}`}
            style={{ flex: 1, height: `${Math.max(3, (vals[i] / max) * 100)}%`, background: vals[i] ? BRAND.orange : BRAND.line, borderRadius: '4px 4px 0 0' }} />
        ))}
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: BRAND.muted, marginTop: 4 }}>
        <span>{rows[0] && fmt(rows[0].week_start, lang)}</span><span>{rows.at(-1) && fmt(rows.at(-1)!.week_start, lang)}</span>
      </div>
    </section>
  )
}

export function Funnel({ clicks, visitors, signedUp, ordered, t }: { clicks: number; visitors: number; signedUp: number; ordered: number; t: TFn }) {
  const steps: [AmbKey, number][] = [['funnel.clicks', clicks], ['funnel.visitors', visitors], ['funnel.signedUp', signedUp], ['funnel.ordered', ordered]]
  const top = Math.max(1, clicks)
  return (
    <section style={card} aria-labelledby="funnel-title">
      <h2 id="funnel-title" style={h2}>{t('funnel.title')}</h2>
      <div style={{ display: 'grid', gap: 8 }}>
        {steps.map(([k, v], i) => (
          <div key={k}>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, marginBottom: 3 }}>
              <span>{t(k)}</span>
              <strong>{v.toLocaleString()}{i > 0 && steps[i - 1][1] > 0 ? <span style={{ color: BRAND.muted, fontWeight: 400 }}> · {Math.round((v / steps[i - 1][1]) * 100)}%</span> : null}</strong>
            </div>
            <div style={{ height: 10, background: BRAND.cream, borderRadius: 99 }}>
              <div style={{ width: `${Math.max(v ? 2 : 0, (v / top) * 100)}%`, height: '100%', background: i === 3 ? BRAND.pink : BRAND.orange, borderRadius: 99 }} />
            </div>
          </div>
        ))}
      </div>
    </section>
  )
}

export function Channels({ rows, t }: { rows: ChannelRow[]; t: TFn }) {
  return (
    <section style={card} aria-labelledby="ch-title">
      <h2 id="ch-title" style={h2}>{t('channels.title')}</h2>
      {rows.length === 0 ? <p style={{ margin: 0, color: BRAND.muted, fontSize: 14 }}>{t('channels.none')}</p> : (
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14 }}>
          <thead><tr style={{ textAlign: 'left', color: BRAND.muted, fontSize: 12 }}>
            <th style={{ padding: '4px 6px' }}>{t('channels.channel')}</th><th style={{ padding: '4px 6px', textAlign: 'right' }}>{t('perf.clicks')}</th>
            <th style={{ padding: '4px 6px', textAlign: 'right' }}>{t('perf.customers')}</th><th style={{ padding: '4px 6px', textAlign: 'right' }}>{t('funnel.ordered')}</th>
          </tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.channel} style={{ borderTop: `1px solid ${BRAND.line}` }}>
              <td style={{ padding: '6px', textTransform: 'capitalize', fontWeight: 700 }}>{r.channel}</td>
              <td style={{ padding: '6px', textAlign: 'right' }}>{r.clicks}</td>
              <td style={{ padding: '6px', textAlign: 'right' }}>{r.new_customers}</td>
              <td style={{ padding: '6px', textAlign: 'right' }}>{r.first_orders}</td>
            </tr>))}
          </tbody>
        </table>
      )}
    </section>
  )
}

// ── Challenges & leaderboard ────────────────────────────────────────────
export function Challenges({ items, t, lang }: { items: Challenge[]; t: TFn; lang: AmbLang }) {
  const [now] = useState(() => Date.now())
  if (!items.length) return null
  return (
    <section style={card} aria-labelledby="chal-title">
      <h2 id="chal-title" style={h2}>🎯 {t('chal.title')}</h2>
      <div style={{ display: 'grid', gap: 14 }}>
        {items.map((c) => {
          const upcoming = c.starts_at && new Date(c.starts_at).getTime() > now
          const pct = Math.min(100, (c.progress / c.target) * 100)
          return (
            <div key={c.id}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                <strong>{c.name}</strong>
                <span style={{ color: BRAND.orange, fontWeight: 800 }}>{t('chal.reward', { amount: formatCents(c.reward_cents) })}</span>
              </div>
              {c.description && <div style={{ fontSize: 13, color: BRAND.muted }}>{c.description}</div>}
              <div style={{ height: 10, background: BRAND.cream, borderRadius: 99, margin: '6px 0 3px' }}>
                <div style={{ width: `${pct}%`, height: '100%', background: c.completed ? '#10B981' : BRAND.orange, borderRadius: 99 }} />
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: BRAND.muted }}>
                <span>{c.completed ? t('chal.done') : `${Math.min(c.progress, c.target)} / ${c.target} ${t(`chal.metric.${c.metric}` as AmbKey)}`}</span>
                <span>{upcoming ? t('chal.starts', { date: fmt(c.starts_at!, lang) }) : c.ends_at ? t('chal.ends', { date: fmt(c.ends_at, lang) }) : t('chal.lifetime')}</span>
              </div>
            </div>
          )
        })}
      </div>
    </section>
  )
}

export function LeaderboardCard({ board, optedIn, t, onChange }: { board: Leaderboard; optedIn: boolean; t: TFn; onChange: () => void }) {
  const [busy, setBusy] = useState(false)
  if (!board.enabled) return null
  return (
    <section style={card} aria-labelledby="board-title">
      <h2 id="board-title" style={h2}>🏆 {t('board.title')}</h2>
      <p style={{ fontSize: 14, margin: '0 0 10px', fontWeight: 700, color: BRAND.ink }}>
        {board.my_rank ? t('board.rank', { rank: board.my_rank }) : t('board.noRank')}
      </p>
      {board.rows.length === 0 ? <p style={{ color: BRAND.muted, fontSize: 14, margin: '0 0 10px' }}>{t('board.empty')}</p> : (
        <ol style={{ listStyle: 'none', margin: '0 0 10px', padding: 0 }}>
          {board.rows.map((r) => (
            <li key={`${r.rank}-${r.name}`} style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 8px', borderRadius: 8, background: r.me ? BRAND.cream : 'transparent', fontSize: 14 }}>
              <span><strong style={{ display: 'inline-block', width: 28 }}>{r.rank <= 3 ? ['🥇', '🥈', '🥉'][r.rank - 1] : `#${r.rank}`}</strong>{r.name}{r.me && ` (${t('board.you')})`}</span>
              <strong>{r.referrals}</strong>
            </li>
          ))}
        </ol>
      )}
      <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13, color: BRAND.muted }}>
        <input type="checkbox" checked={optedIn} disabled={busy}
          onChange={async (e) => { setBusy(true); await patchMe({ leaderboard_opt_in: e.target.checked }); setBusy(false); onChange() }} />
        {t('board.optIn')}
      </label>
    </section>
  )
}

// ── Share extras ────────────────────────────────────────────────────────
export function VanityCode({ current, t, onSaved }: { current: string; t: TFn; onSaved: () => void }) {
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  async function save() {
    setBusy(true); setMsg(null)
    const res = await fetch('/api/ambassador/vanity', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }) }).catch(() => null)
    const j = await res?.json().catch(() => ({}))
    setBusy(false)
    if (res?.ok) { setMsg({ ok: true, text: t('vanity.saved', { code: j.code }) }); setCode(''); onSaved() }
    else setMsg({ ok: false, text: j?.error || t('state.error') })
  }
  return (
    <section style={card} aria-labelledby="vanity-title">
      <h2 id="vanity-title" style={h2}>{t('vanity.title')}</h2>
      <p style={{ fontSize: 13, color: BRAND.muted, margin: '0 0 10px' }}>{t('vanity.hint')}</p>
      <div style={{ display: 'flex', gap: 8 }}>
        <input value={code} onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 20))}
          placeholder={current} aria-label={t('vanity.title')} style={{ ...input, letterSpacing: 2, fontWeight: 700 }} />
        <button type="button" disabled={busy || code.length < 4} onClick={save} style={{ ...primaryBtn, padding: '10px 16px', fontSize: 14, opacity: busy || code.length < 4 ? 0.6 : 1 }}>{t('vanity.save')}</button>
      </div>
      {msg && <p role={msg.ok ? 'status' : 'alert'} style={{ fontSize: 13, color: msg.ok ? '#065F46' : '#B91C1C', marginBottom: 0 }}>{msg.text}</p>}
    </section>
  )
}

export function InviteNote({ value, t, onSaved }: { value: string | null; t: TFn; onSaved: () => void }) {
  const [text, setText] = useState(value ?? '')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  return (
    <section style={card} aria-labelledby="invite-title">
      <h2 id="invite-title" style={h2}>{t('invite.title')}</h2>
      <p style={{ fontSize: 13, color: BRAND.muted, margin: '0 0 10px' }}>{t('invite.hint')}</p>
      <textarea value={text} onChange={(e) => setText(e.target.value.slice(0, 200))} rows={3} placeholder={t('invite.placeholder')}
        aria-label={t('invite.title')} style={{ ...input, resize: 'vertical', fontFamily: 'inherit' }} />
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 6 }}>
        <span style={{ fontSize: 12, color: BRAND.muted }}>{text.length}/200</span>
        <button type="button" disabled={busy} style={{ ...ghostBtn, padding: '8px 14px', fontSize: 13 }}
          onClick={async () => { setBusy(true); const r = await patchMe({ invite_message: text }); setBusy(false); setMsg({ ok: r.ok, text: r.ok ? t('set.saved') : r.error || t('state.error') }); if (r.ok) onSaved() }}>
          {t('common.save')}
        </button>
      </div>
      {msg && <p role={msg.ok ? 'status' : 'alert'} style={{ fontSize: 13, color: msg.ok ? '#065F46' : '#B91C1C', marginBottom: 0 }}>{msg.text}</p>}
    </section>
  )
}

export function Flyers({ code, t }: { code: string; t: TFn }) {
  return (
    <section style={card} aria-labelledby="flyer-title">
      <h2 id="flyer-title" style={h2}>🖨 {t('flyer.title')}</h2>
      <p style={{ fontSize: 13, color: BRAND.muted, margin: '0 0 12px' }}>{t('flyer.hint')}</p>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <a href={`/r/${code}/flyer`} target="_blank" rel="noopener" style={{ ...ghostBtn, padding: '9px 14px', fontSize: 14 }}>{t('flyer.customers')}</a>
        <a href={`/r/${code}/flyer?audience=shops`} target="_blank" rel="noopener" style={{ ...ghostBtn, padding: '9px 14px', fontSize: 14 }}>{t('flyer.shops')}</a>
      </div>
    </section>
  )
}

// ── Referrals ───────────────────────────────────────────────────────────
export function Referrals({ rows, t, lang }: { rows: Referral[]; t: TFn; lang: AmbLang }) {
  const customers = rows.filter((r) => r.type === 'customer')
  const shops = rows.filter((r) => r.type === 'merchant')
  const th = { padding: '6px 8px', textAlign: 'left' as const, color: BRAND.muted, fontSize: 12 }
  const td = { padding: '8px', borderTop: `1px solid ${BRAND.line}` }
  if (!rows.length) return <section style={card}><p style={{ margin: 0, color: BRAND.muted }}>{t('refs.none')}</p></section>
  return (
    <div style={{ display: 'grid', gap: 18 }}>
      {customers.length > 0 && (
        <section style={card} aria-labelledby="refc-title">
          <h2 id="refc-title" style={h2}>{t('refs.customers')} ({customers.length})</h2>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14 }}>
              <thead><tr><th style={th}>{t('refs.customers')}</th><th style={th}>{t('refs.joined')}</th><th style={th}>{t('refs.status')}</th><th style={{ ...th, textAlign: 'right' }}>{t('refs.orders')}</th><th style={{ ...th, textAlign: 'right' }}>{t('refs.earned')}</th></tr></thead>
              <tbody>{customers.map((r, i) => (
                <tr key={i}>
                  <td style={{ ...td, fontWeight: 700 }}>{r.name}{r.channel && <span style={{ fontWeight: 400, color: BRAND.muted, fontSize: 12 }}> · {r.channel}</span>}</td>
                  <td style={td}>{fmt(r.joined_at, lang)}</td>
                  <td style={td}>{r.first_order_at ? `✅ ${t('refs.ordered')}` : `⏳ ${t('refs.waiting')}`}</td>
                  <td style={{ ...td, textAlign: 'right' }}>{r.orders ?? 0}</td>
                  <td style={{ ...td, textAlign: 'right', fontWeight: 800 }}>{formatCents(r.earned_cents)}</td>
                </tr>))}
              </tbody>
            </table>
          </div>
          <p style={{ fontSize: 12, color: BRAND.muted, marginBottom: 0 }}>{t('refs.privacy')}</p>
        </section>
      )}
      {shops.length > 0 && (
        <section style={card} aria-labelledby="refs-title">
          <h2 id="refs-title" style={h2}>{t('refs.shops')} ({shops.length})</h2>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14 }}>
            <thead><tr><th style={th}>{t('refs.shops')}</th><th style={th}>{t('refs.joined')}</th><th style={th}>{t('refs.status')}</th><th style={{ ...th, textAlign: 'right' }}>{t('refs.earned')}</th></tr></thead>
            <tbody>{shops.map((r, i) => (
              <tr key={i}>
                <td style={{ ...td, fontWeight: 700 }}>{r.name}</td>
                <td style={td}>{fmt(r.joined_at, lang)}</td>
                <td style={td}>{!r.active ? t('refs.shopInactive') : r.first_order_at || r.earned_cents > 0 ? `✅ ${t('refs.shopActive')}` : `⏳ ${t('refs.shopWaiting')}`}</td>
                <td style={{ ...td, textAlign: 'right', fontWeight: 800 }}>{formatCents(r.earned_cents)}</td>
              </tr>))}
            </tbody>
          </table>
        </section>
      )}
    </div>
  )
}

// ── Payout request ──────────────────────────────────────────────────────
export function PayoutRequest({ availableCents, minCents, requestedAt, missing, t, lang, onDone }: {
  availableCents: number; minCents: number; requestedAt: string | null; missing: string[]; t: TFn; lang: AmbLang; onDone: () => void
}) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const ready = availableCents >= minCents
  return (
    <section style={{ ...card, borderColor: ready ? '#A7F3D0' : BRAND.line }} aria-labelledby="payreq-title">
      <h2 id="payreq-title" style={h2}>💸 {t('payreq.title')}</h2>
      <p style={{ margin: '0 0 10px', fontSize: 15 }}>
        {ready ? t('payreq.ready', { amount: formatCents(availableCents) }) : t('payreq.min', { amount: formatCents(minCents), have: formatCents(availableCents) })}
      </p>
      {missing.length > 0 && <p style={{ margin: '0 0 10px', fontSize: 14, color: '#B45309' }}>{t('payreq.missing', { items: missing.join(', ') })}</p>}
      {requestedAt ? (
        <p role="status" style={{ margin: 0, color: '#065F46', fontWeight: 700 }}>✓ {t('payreq.requested', { date: fmt(requestedAt, lang) })}</p>
      ) : (
        <button type="button" disabled={!ready || busy || missing.length > 0}
          onClick={async () => { setBusy(true); const r = await patchMe({ request_payout: true }); setBusy(false); if (r.ok) onDone(); else setErr(r.error || t('state.error')) }}
          style={{ ...primaryBtn, padding: '10px 18px', fontSize: 14, opacity: !ready || busy || missing.length > 0 ? 0.55 : 1 }}>
          {t('payreq.button')}
        </button>
      )}
      {err && <p role="alert" style={{ color: '#B91C1C', fontSize: 13 }}>{err}</p>}
    </section>
  )
}

// ── Settings ────────────────────────────────────────────────────────────
export function SettingsCard({ notifyEmail, notifyPush, active, t, onChange }: { notifyEmail: boolean; notifyPush: boolean; active: boolean; t: TFn; onChange: () => void }) {
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(false)
  const [confirmLeave, setConfirmLeave] = useState(false)
  async function set(body: Record<string, unknown>) {
    setBusy(true); setSaved(false)
    const r = await patchMe(body)
    setBusy(false)
    if (r.ok) { setSaved(true); onChange() }
  }
  const row = { display: 'flex', gap: 10, alignItems: 'flex-start', fontSize: 14, lineHeight: 1.45 } as const
  return (
    <div style={{ display: 'grid', gap: 18 }}>
      <section style={card} aria-labelledby="set-title">
        <h2 id="set-title" style={h2}>🔔 {t('set.notifications')}</h2>
        <div style={{ display: 'grid', gap: 10 }}>
          <label style={row}><input type="checkbox" checked={notifyEmail} disabled={busy} onChange={(e) => set({ notify_email: e.target.checked })} style={{ marginTop: 3 }} />{t('set.email')}</label>
          <label style={row}><input type="checkbox" checked={notifyPush} disabled={busy} onChange={(e) => set({ notify_push: e.target.checked })} style={{ marginTop: 3 }} />{t('set.push')}</label>
          <p style={{ fontSize: 12, color: BRAND.muted, margin: 0 }}>{t('set.emailNote')}</p>
          {saved && <span role="status" style={{ fontSize: 13, color: '#065F46' }}>✓ {t('set.saved')}</span>}
        </div>
      </section>
      {active && (
        <section style={card} aria-labelledby="leave-title">
          <h2 id="leave-title" style={h2}>{t('set.leave')}</h2>
          <p style={{ fontSize: 14, color: BRAND.muted, margin: '0 0 10px' }}>{t('set.leaveHint')}</p>
          {!confirmLeave
            ? <button type="button" onClick={() => setConfirmLeave(true)} style={{ ...ghostBtn, padding: '8px 14px', fontSize: 14, color: '#B91C1C', borderColor: '#FCA5A5' }}>{t('set.leave')}</button>
            : <button type="button" disabled={busy} onClick={() => set({ leave_program: true })} style={{ ...primaryBtn, padding: '8px 14px', fontSize: 14, background: '#B91C1C' }}>{t('set.leaveConfirm')}</button>}
        </section>
      )}
    </div>
  )
}

export function Faq({ t }: { t: TFn }) {
  const qs: [AmbKey, AmbKey][] = [['faq.q1', 'faq.a1'], ['faq.q2', 'faq.a2'], ['faq.q3', 'faq.a3'], ['faq.q4', 'faq.a4']]
  return (
    <section style={card} aria-labelledby="faq-title">
      <h2 id="faq-title" style={h2}>💡 {t('faq.title')}</h2>
      {qs.map(([q, a]) => (
        <details key={q} style={{ borderTop: `1px solid ${BRAND.line}`, padding: '10px 0' }}>
          <summary style={{ cursor: 'pointer', fontWeight: 700, fontSize: 14 }}>{t(q)}</summary>
          <p style={{ fontSize: 14, lineHeight: 1.55, color: '#4B5563', margin: '6px 0 0' }}>{t(a)}</p>
        </details>
      ))}
      <p style={{ fontSize: 13, color: BRAND.muted, marginBottom: 0 }}><a href="/support" style={{ color: BRAND.orange }}>{t('faq.contact')}</a></p>
    </section>
  )
}
