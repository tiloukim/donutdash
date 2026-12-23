'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import QRCode from 'qrcode'
import Navbar from '@/components/Navbar'
import { useAuth } from '@/lib/auth-context'
import { useAmbLang, type AmbKey } from '@/lib/ambassador/i18n'
import { formatCents } from '@/lib/ambassador/core'
import { BRAND, card, input, primaryBtn, ghostBtn, LangToggle, Loading, ErrorState, Centered, StatusPill } from '../ui'
import AgreementBox from '../Agreement'
import type { AmbLang } from '@/lib/ambassador/i18n'
import {
  Tabs, Checklist, News, Activity, WeeklyChart, Funnel, Channels, Challenges, LeaderboardCard,
  VanityCode, InviteNote, Flyers, Referrals, PayoutRequest, SettingsCard, Faq,
  type TabKey, type SeriesRow, type ChannelRow, type Referral, type Challenge, type Notification, type Announcement, type Leaderboard,
} from './Growth'

interface Stats {
  clicks: number; unique_visitors: number; new_customers: number; new_merchants: number; completed_orders: number
  pending_cents: number; available_cents: number; processing_cents: number; paid_cents: number
  monthly_referrals: number
  level: { key: string; name: string } | null
  next_level: { key: string; name: string; min_referrals: number } | null
}
interface LedgerRow { id: string; kind: string; amount_cents: number; status: string; description: string | null; available_at: string; created_at: string; reversed_at: string | null; payout_id: string | null; held?: boolean }
interface Payout { id: string; amount_cents: number; status: string; method: string; reference: string | null; created_at: string; paid_at: string | null }
interface Material { title: string; url: string; kind: string }
interface Campaign { id: string; name: string; description: string | null; destination_path: string; materials: Material[] }
interface Data {
  application: {
    name: string; status: string; payout_method: string | null; payout_details: string | null; status_reason: string | null
    notify_email: boolean; notify_push: boolean; leaderboard_opt_in: boolean; invite_message: string | null
    payout_requested_at: string | null; code_changed_at: string | null
  } | null
  base_url: string
  stats: Stats
  codes: { code: string; is_primary: boolean; is_active: boolean; campaign_id: string | null }[]
  ledger: LedgerRow[]
  payouts: Payout[]
  campaigns: Campaign[]
  agreement: { current_version: string; accepted: boolean }
  w9_on_file: boolean
  welcome_offer: string | null
  series: SeriesRow[]
  channels: ChannelRow[]
  referrals: Referral[]
  challenges: Challenge[]
  notifications: Notification[]
  announcements: Announcement[]
  leaderboard: Leaderboard
  settings: { min_payout_cents: number; vanity_cooldown_days: number }
}

type TFn = (key: AmbKey, vars?: Record<string, string | number>) => string

export default function AmbassadorDashboard() {
  const { user, loading: authLoading } = useAuth()
  const { lang, setLang, t } = useAmbLang()
  const [data, setData] = useState<Data | null>(null)
  const [fetched, setState] = useState<'loading' | 'ready' | 'error' | 'signin'>('loading')
  const [tab, setTab] = useState<TabKey>('overview')

  const load = useCallback(() => {
    fetch('/api/ambassador/me')
      .then(async (r) => {
        if (r.status === 401) { setState('signin'); return }
        if (!r.ok) throw new Error()
        const d = await r.json()
        if (d.guest) { setState('signin'); return }
        setData(d)
        setState('ready')
      })
      .catch(() => setState('error'))
  }, [])

  useEffect(() => {
    if (!authLoading && user) load()
  }, [authLoading, user, load])
  const state = !authLoading && !user ? 'signin' : fetched

  const shell = (body: React.ReactNode) => (
    <div lang={lang === 'km' ? 'km' : 'en'} style={{ minHeight: '100vh', background: BRAND.bg }}>
      <Navbar />
      <main style={{ maxWidth: 1080, margin: '0 auto', padding: '20px 16px 64px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, marginBottom: 16, flexWrap: 'wrap' }}>
          <h1 style={{ fontSize: 26, fontWeight: 900, color: BRAND.ink, margin: 0 }}>{t('dash.title')}</h1>
          <LangToggle lang={lang} setLang={(l) => {
            setLang(l)
            // Remember it for emails and push too (best effort).
            if (data?.application) fetch('/api/ambassador/me', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ lang: l }) }).catch(() => {})
          }} />
        </div>
        {body}
      </main>
    </div>
  )

  if (state === 'loading' || authLoading) return shell(<Loading label={t('state.loading')} />)
  if (state === 'error') return shell(<ErrorState message={t('state.error')} retry={() => { setState('loading'); load() }} retryLabel={t('state.retry')} />)
  if (state === 'signin') {
    return shell(
      <Centered>
        <div style={{ ...card, maxWidth: 420 }}>
          <p style={{ marginTop: 0 }}>{t('state.signin')}</p>
          <Link href="/login?next=/ambassador/dashboard" style={primaryBtn}>{t('apply.login')}</Link>
        </div>
      </Centered>)
  }
  const app = data?.application
  if (!data || !app || (app.status !== 'approved' && app.status !== 'suspended')) {
    return shell(
      <Centered>
        <div style={{ ...card, maxWidth: 460 }}>
          {app ? (
            <>
              <StatusPill status={app.status} label={t(`status.label.${app.status}` as AmbKey)} />
              <p>{t(`status.${app.status}` as AmbKey)}</p>
            </>
          ) : <p style={{ marginTop: 0 }}>{t('state.notAmbassador')}</p>}
          <Link href="/ambassador" style={primaryBtn}>{t('state.learnMore')}</Link>
        </div>
      </Centered>)
  }

  const primary = data.codes.find((c) => c.is_primary && c.is_active) ?? data.codes.find((c) => c.is_active)
  const link = primary ? `${data.base_url}/r/${primary.code}` : null
  const s = data.stats

  const active = app.status === 'approved'
  const firstOrders = data.referrals.filter((r) => r.type === 'customer' && r.first_order_at).length
  const missing = [
    !data.w9_on_file && t('check.w9'),
    !data.agreement.accepted && t('check.agreement'),
    !(app.payout_method && app.payout_details) && t('check.payout'),
  ].filter(Boolean) as string[]
  const checklist: { key: AmbKey; done: boolean; tab: TabKey }[] = [
    { key: 'check.agreement', done: data.agreement.accepted, tab: 'overview' },
    { key: 'check.w9', done: data.w9_on_file, tab: 'earnings' },
    { key: 'check.payout', done: !!(app.payout_method && app.payout_details), tab: 'earnings' },
    { key: 'check.code', done: !!app.code_changed_at, tab: 'share' },
    { key: 'check.share', done: s.clicks > 0, tab: 'share' },
    { key: 'check.first', done: s.new_customers > 0, tab: 'share' },
  ]
  const two = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 18 } as const

  return shell(
    <div style={{ display: 'grid', gap: 18 }}>
      {app.status === 'suspended' && (
        <div role="status" style={{ ...card, background: '#F3F4F6', borderColor: '#E5E7EB' }}>{t('status.suspended')}</div>
      )}

      {!data.agreement.accepted && <AgreementBanner version={data.agreement.current_version} lang={lang} t={t} onAccepted={load} />}

      <Tabs tab={tab} setTab={setTab} t={t} />

      {tab === 'overview' && (
        <>
          {active && <Checklist items={checklist} t={t} go={setTab} />}
          <News items={data.announcements} t={t} lang={lang} />
          <LevelCard name={app.name} stats={s} t={t} />
          <section aria-label="Stats" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 12 }}>
            <Stat label={t('dash.clicks')} value={s.clicks.toLocaleString()} hint={t('dash.visitors', { n: s.unique_visitors })} />
            <Stat label={t('dash.customers')} value={s.new_customers.toLocaleString()} hint={s.new_merchants ? t('dash.merchants', { n: s.new_merchants }) : undefined} />
            <Stat label={t('dash.orders')} value={s.completed_orders.toLocaleString()} />
            <Stat label={t('dash.pending')} value={formatCents(s.pending_cents)} hint={t('dash.pending.hint')} />
            <Stat label={t('dash.available')} value={formatCents(s.available_cents)} accent
              hint={s.processing_cents > 0 ? t('dash.processing', { amount: formatCents(s.processing_cents) }) : t('dash.available.hint')} />
            <Stat label={t('dash.paid')} value={formatCents(s.paid_cents)} hint={t('dash.paid.hint')} />
          </section>
          <div style={two}>
            <WeeklyChart rows={data.series} t={t} lang={lang} />
            <Funnel clicks={s.clicks} visitors={s.unique_visitors} signedUp={s.new_customers} ordered={firstOrders} t={t} />
          </div>
          <div style={two}>
            <Challenges items={data.challenges} t={t} lang={lang} />
            <LeaderboardCard board={data.leaderboard} optedIn={app.leaderboard_opt_in} t={t} onChange={load} />
          </div>
          <Activity items={data.notifications} t={t} lang={lang} />
        </>
      )}

      {tab === 'share' && (
        <>
          {link && primary && active ? (
            <>
              <div style={two}>
                <ShareCard link={link} shopLink={`${link}?for=shop`} code={primary.code} offer={data.welcome_offer} t={t} />
                <QrCard link={`${link}?s=qr`} code={primary.code} t={t} />
              </div>
              <section role="note" style={{ ...card, background: '#FFFBEB', borderColor: '#FDE68A' }}>
                <div style={{ fontWeight: 800, color: '#92400E', marginBottom: 4 }}>📣 {t('disclose.title')}</div>
                <div style={{ fontSize: 14, color: '#78350F', lineHeight: 1.55 }}>{t('disclose.body')}</div>
              </section>
              <div style={two}>
                <VanityCode current={primary.code} t={t} onSaved={load} />
                <InviteNote value={app.invite_message} t={t} onSaved={load} />
              </div>
              <div style={two}>
                <Flyers code={primary.code} t={t} />
                <Channels rows={data.channels} t={t} />
              </div>
              <Materials campaigns={data.campaigns} codes={data.codes} baseUrl={data.base_url} link={link} t={t} />
            </>
          ) : <div style={card}>{t('status.suspended')}</div>}
        </>
      )}

      {tab === 'referrals' && <Referrals rows={data.referrals} t={t} lang={lang} />}

      {tab === 'earnings' && (
        <>
          {active && (
            <PayoutRequest availableCents={s.available_cents} minCents={data.settings.min_payout_cents}
              requestedAt={app.payout_requested_at} missing={missing} t={t} lang={lang} onDone={load} />
          )}
          <LedgerTable rows={data.ledger} t={t} lang={lang} />
          <div style={two}>
            <PayoutHistory payouts={data.payouts} t={t} lang={lang} />
            <PayoutPreference method={app.payout_method} details={app.payout_details} t={t} />
          </div>
          <W9Card onFile={data.w9_on_file} t={t} onSaved={load} />
        </>
      )}

      {tab === 'settings' && (
        <>
          <SettingsCard notifyEmail={app.notify_email} notifyPush={app.notify_push} active={active} t={t} onChange={load} />
          <Faq t={t} />
        </>
      )}
    </div>)
}

function levelIcon(key?: string) {
  return ({ bronze: '🥉', silver: '🥈', gold: '🥇', platinum: '💎' } as Record<string, string>)[key ?? ''] ?? '⭐'
}

function LevelCard({ name, stats, t }: { name: string; stats: Stats; t: TFn }) {
  const next = stats.next_level
  const pct = next ? Math.min(100, Math.round((stats.monthly_referrals / next.min_referrals) * 100)) : 100
  return (
    <section style={{ ...card, background: 'linear-gradient(135deg, #FF8C00 0%, #FF1493 100%)', color: '#fff', border: 'none' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12, alignItems: 'center' }}>
        <div>
          <div style={{ fontSize: 15, opacity: 0.9 }}>{t('dash.hello', { name: name.split(/\s+/)[0] })}</div>
          <div style={{ fontSize: 24, fontWeight: 900 }}>
            {stats.level ? `${levelIcon(stats.level.key)} ${stats.level.name}` : t('dash.noLevel')}
          </div>
          <div style={{ fontSize: 13, opacity: 0.9 }}>{t('dash.thisMonth', { n: stats.monthly_referrals })}</div>
        </div>
      </div>
      {next && (
        <div style={{ marginTop: 14 }}>
          <div role="progressbar" aria-valuemin={0} aria-valuemax={next.min_referrals} aria-valuenow={stats.monthly_referrals}
            style={{ height: 10, borderRadius: 999, background: 'rgba(255,255,255,0.3)', overflow: 'hidden' }}>
            <div style={{ width: `${pct}%`, height: '100%', background: '#fff' }} />
          </div>
          <div style={{ fontSize: 13, marginTop: 6 }}>
            {t('dash.toNext', { n: Math.max(0, next.min_referrals - stats.monthly_referrals), level: next.name })}
          </div>
        </div>
      )}
    </section>
  )
}

function Stat({ label, value, hint, accent }: { label: string; value: string; hint?: string; accent?: boolean }) {
  return (
    <div style={{ ...card, padding: '14px 16px', borderColor: accent ? '#FFD9A8' : BRAND.line, background: accent ? BRAND.cream : '#fff' }}>
      <div style={{ fontSize: 13, color: BRAND.muted, fontWeight: 600 }}>{label}</div>
      <div style={{ fontSize: 24, fontWeight: 900, color: accent ? BRAND.orange : BRAND.ink, margin: '2px 0' }}>{value}</div>
      {hint && <div style={{ fontSize: 12, color: BRAND.muted }}>{hint}</div>}
    </div>
  )
}

function CopyButton({ text, t }: { text: string; t: TFn }) {
  const [done, setDone] = useState(false)
  return (
    <button type="button"
      onClick={() => navigator.clipboard?.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1500) }).catch(() => {})}
      style={{ padding: '10px 14px', borderRadius: 10, border: 'none', background: BRAND.ink, color: '#fff', fontWeight: 700, cursor: 'pointer', whiteSpace: 'nowrap' }}>
      {done ? t('share.copied') : t('share.copy')}
    </button>
  )
}

function ShareCard({ link, shopLink, code, offer, t }: { link: string; shopLink: string; code: string; offer: string | null; t: TFn }) {
  // Each button tags the link with its channel (?s=…) so the dashboard can
  // show which platform brings customers in.
  const tagged = (ch: string) => `${link}${link.includes('?') ? '&' : '?'}s=${ch}`
  const msg = (ch: string) => `${t('share.message')} ${tagged(ch)}${offer ? ` ${t('share.offer', { offer })}` : ''}`
  const enc = encodeURIComponent
  const targets = [
    { label: 'WhatsApp', href: `https://wa.me/?text=${enc(msg('whatsapp'))}`, bg: '#25D366' },
    { label: 'Facebook', href: `https://www.facebook.com/sharer/sharer.php?u=${enc(tagged('facebook'))}`, bg: '#1877F2' },
    { label: 'X', href: `https://twitter.com/intent/tweet?text=${enc(msg('x'))}`, bg: '#111' },
    { label: 'Telegram', href: `https://t.me/share/url?url=${enc(tagged('telegram'))}&text=${enc(t('share.message'))}`, bg: '#229ED9' },
    { label: 'SMS', href: `sms:?&body=${enc(msg('sms'))}`, bg: '#6B7280' },
    { label: 'Email', href: `mailto:?subject=${enc('DonutDash 🍩')}&body=${enc(msg('email'))}`, bg: BRAND.pink },
  ]
  const canNativeShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function'
  return (
    <section style={card} aria-labelledby="share-title">
      <h2 id="share-title" style={{ fontSize: 18, margin: '0 0 10px', color: BRAND.ink }}>{t('share.title')}</h2>
      <div style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
        <input readOnly value={link} aria-label={t('share.title')} style={{ ...input, fontSize: 14 }} onFocus={(e) => e.currentTarget.select()} />
        <CopyButton text={link} t={t} />
      </div>
      <div style={{ fontSize: 13, color: BRAND.muted, marginBottom: 14 }}>
        {t('share.code')}: <strong style={{ color: BRAND.orange, letterSpacing: 2, fontSize: 16 }}>{code}</strong>
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 16 }}>
        {targets.map((x) => (
          <a key={x.label} href={x.href} target="_blank" rel="noopener noreferrer"
            style={{ background: x.bg, color: '#fff', padding: '8px 12px', borderRadius: 999, fontSize: 13, fontWeight: 700, textDecoration: 'none' }}>
            {x.label}
          </a>
        ))}
        {canNativeShare && (
          <button type="button" onClick={() => navigator.share({ title: 'DonutDash', text: t('share.message'), url: tagged('share') }).catch(() => {})}
            style={{ background: '#fff', color: BRAND.ink, border: `1px solid ${BRAND.line}`, padding: '8px 12px', borderRadius: 999, fontSize: 13, fontWeight: 700, cursor: 'pointer' }}>
            {t('share.more')}
          </button>
        )}
      </div>
      <div style={{ fontSize: 13, fontWeight: 700, color: BRAND.ink, marginBottom: 6 }}>🏪 {t('share.shopLink')}</div>
      <div style={{ display: 'flex', gap: 8 }}>
        <input readOnly value={shopLink} aria-label={t('share.shopLink')} style={{ ...input, fontSize: 13 }} onFocus={(e) => e.currentTarget.select()} />
        <CopyButton text={`${t('share.shopMessage')} ${shopLink}`} t={t} />
      </div>
    </section>
  )
}

function QrCard({ link, code, t }: { link: string; code: string; t: TFn }) {
  const [src, setSrc] = useState<string | null>(null)
  useEffect(() => {
    QRCode.toDataURL(link, { width: 640, margin: 2, errorCorrectionLevel: 'M', color: { dark: '#1A1A2E', light: '#FFFFFF' } })
      .then(setSrc).catch(() => setSrc(null))
  }, [link])
  return (
    <section style={{ ...card, textAlign: 'center' }} aria-labelledby="qr-title">
      <h2 id="qr-title" style={{ fontSize: 18, margin: '0 0 10px', color: BRAND.ink, textAlign: 'left' }}>{t('qr.title')}</h2>
      {src ? <img src={src} alt={`QR code for ${link}`} width={200} height={200} style={{ borderRadius: 12, border: `1px solid ${BRAND.line}` }} />
        : <div style={{ width: 200, height: 200, margin: '0 auto', background: BRAND.cream, borderRadius: 12 }} />}
      <p style={{ fontSize: 13, color: BRAND.muted }}>{t('qr.hint')}</p>
      {src && <a href={src} download={`donutdash-${code}.png`} style={{ ...ghostBtn, padding: '10px 18px', fontSize: 14 }}>{t('qr.download')}</a>}
    </section>
  )
}

function Materials({ campaigns, codes, baseUrl, link, t }: { campaigns: Campaign[]; codes: Data['codes']; baseUrl: string; link: string; t: TFn }) {
  const captions = [t('materials.caption1', { url: link }), t('materials.caption2', { url: link })]
  return (
    <section style={card} aria-labelledby="mat-title">
      <h2 id="mat-title" style={{ fontSize: 18, margin: '0 0 12px', color: BRAND.ink }}>{t('materials.title')}</h2>
      <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 8 }}>{t('materials.captions')}</div>
      <div style={{ display: 'grid', gap: 8, marginBottom: 16 }}>
        {captions.map((c) => (
          <div key={c} style={{ display: 'flex', gap: 8, alignItems: 'center', background: BRAND.cream, borderRadius: 10, padding: '10px 12px' }}>
            <span style={{ flex: 1, fontSize: 14 }}>{c}</span>
            <CopyButton text={c} t={t} />
          </div>
        ))}
      </div>
      {campaigns.length === 0 ? (
        <p style={{ fontSize: 14, color: BRAND.muted, margin: 0 }}>{t('materials.none')}</p>
      ) : campaigns.map((c) => {
        const code = codes.find((x) => x.campaign_id === c.id && x.is_active)
        return (
          <div key={c.id} style={{ borderTop: `1px dashed ${BRAND.line}`, paddingTop: 12, marginTop: 12 }}>
            <div style={{ fontWeight: 800 }}>{c.name}</div>
            {c.description && <p style={{ fontSize: 14, color: BRAND.muted, margin: '4px 0 8px' }}>{c.description}</p>}
            {code && <div style={{ fontSize: 13, marginBottom: 6 }}>{t('materials.campaignLink')}: <code>{`${baseUrl}/r/${code.code}`}</code></div>}
            <ul style={{ margin: 0, paddingLeft: 18 }}>
              {(c.materials ?? []).map((m) => (
                <li key={m.url} style={{ fontSize: 14 }}>
                  <a href={m.url} target="_blank" rel="noopener noreferrer" style={{ color: BRAND.orange, fontWeight: 600 }}>{m.title}</a>
                  <span style={{ color: BRAND.muted }}> · {m.kind}</span>
                </li>
              ))}
            </ul>
          </div>
        )
      })}
    </section>
  )
}

function fmtDate(iso: string, lang: string) {
  return new Date(iso).toLocaleDateString(lang === 'km' ? 'km-KH' : 'en-US', { month: 'short', day: 'numeric', year: 'numeric' })
}

function LedgerTable({ rows, t, lang }: { rows: LedgerRow[]; t: TFn; lang: string }) {
  return (
    <section style={card} aria-labelledby="ledger-title">
      <h2 id="ledger-title" style={{ fontSize: 18, margin: '0 0 12px', color: BRAND.ink }}>{t('ledger.title')}</h2>
      {rows.length === 0 ? (
        <p style={{ color: BRAND.muted, margin: 0 }}>{t('ledger.empty')}</p>
      ) : (
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14 }}>
            <thead>
              <tr style={{ textAlign: 'left', color: BRAND.muted, fontSize: 12 }}>
                <th style={{ padding: '6px 8px' }}>{t('ledger.date')}</th>
                <th style={{ padding: '6px 8px' }}>{t('ledger.type')}</th>
                <th style={{ padding: '6px 8px' }}>{t('ledger.status')}</th>
                <th style={{ padding: '6px 8px', textAlign: 'right' }}>{t('ledger.amount')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const st = r.status === 'available' && r.payout_id ? 'processing' : r.status
                return (
                  <tr key={r.id} style={{ borderTop: `1px solid ${BRAND.line}`, opacity: r.status === 'reversed' ? 0.55 : 1 }}>
                    <td style={{ padding: '8px', whiteSpace: 'nowrap' }}>{fmtDate(r.created_at, lang)}</td>
                    <td style={{ padding: '8px' }}>{t(`kind.${r.kind}` as AmbKey)}</td>
                    <td style={{ padding: '8px' }}>
                      <StatusPill status={st} label={t(`ledger.status.${st}` as AmbKey)} />
                      {r.held
                        ? <div style={{ fontSize: 11, color: '#B45309', marginTop: 2, fontWeight: 700 }}>{t('ledger.inReview')}</div>
                        : r.status === 'pending' && <div style={{ fontSize: 11, color: BRAND.muted, marginTop: 2 }}>{t('ledger.availableOn', { date: fmtDate(r.available_at, lang) })}</div>}
                    </td>
                    <td style={{ padding: '8px', textAlign: 'right', fontWeight: 800, color: r.amount_cents < 0 ? '#B91C1C' : BRAND.ink, textDecoration: r.status === 'reversed' ? 'line-through' : 'none' }}>
                      {formatCents(r.amount_cents)}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}

function PayoutHistory({ payouts, t, lang }: { payouts: Payout[]; t: TFn; lang: string }) {
  return (
    <section style={card} aria-labelledby="payouts-title">
      <h2 id="payouts-title" style={{ fontSize: 18, margin: '0 0 12px', color: BRAND.ink }}>{t('payouts.title')}</h2>
      {payouts.length === 0 ? <p style={{ color: BRAND.muted, margin: 0 }}>{t('payouts.empty')}</p> : (
        <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
          {payouts.map((p) => (
            <li key={p.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, padding: '10px 0', borderTop: `1px solid ${BRAND.line}` }}>
              <span>
                <strong>{formatCents(p.amount_cents)}</strong>
                <span style={{ color: BRAND.muted, fontSize: 13 }}> · {fmtDate(p.paid_at ?? p.created_at, lang)} · {p.method}</span>
              </span>
              <StatusPill status={p.status === 'approved' ? 'processing' : p.status} label={t(`payouts.status.${p.status}` as AmbKey)} />
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function PayoutPreference({ method, details, t }: { method: string | null; details: string | null; t: TFn }) {
  const [m, setM] = useState(method ?? 'zelle')
  const [d, setD] = useState(details ?? '')
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  const [msg, setMsg] = useState('')
  async function save() {
    setState('saving')
    const res = await fetch('/api/ambassador/me', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ payout_method: m, payout_details: d }) }).catch(() => null)
    const body = await res?.json().catch(() => ({}))
    if (res?.ok) { setState('saved'); setTimeout(() => setState('idle'), 1500) } else { setState('error'); setMsg(body?.error || t('state.error')) }
  }
  return (
    <section style={card} aria-labelledby="pref-title">
      <h2 id="pref-title" style={{ fontSize: 18, margin: '0 0 12px', color: BRAND.ink }}>{t('payouts.how')}</h2>
      <label style={{ display: 'block', marginBottom: 10 }}>
        <span style={{ display: 'block', fontSize: 13, fontWeight: 700, marginBottom: 4 }}>{t('payouts.method')}</span>
        <select value={m} onChange={(e) => setM(e.target.value)} style={input}>
          <option value="zelle">Zelle</option>
          <option value="paypal">PayPal</option>
          <option value="check">Check</option>
        </select>
      </label>
      <label style={{ display: 'block', marginBottom: 12 }}>
        <span style={{ display: 'block', fontSize: 13, fontWeight: 700, marginBottom: 4 }}>{t('payouts.details')}</span>
        <input value={d} onChange={(e) => setD(e.target.value)} maxLength={200} style={input} />
      </label>
      <button type="button" onClick={save} disabled={state === 'saving'} style={{ ...primaryBtn, padding: '10px 18px', fontSize: 14 }}>
        {state === 'saved' ? t('payouts.saved') : t('payouts.save')}
      </button>
      {state === 'error' && <p role="alert" style={{ color: '#B91C1C', fontSize: 13 }}>{msg}</p>}
    </section>
  )
}

function AgreementBanner({ version, lang, t, onAccepted }: { version: string; lang: AmbLang; t: TFn; onAccepted: () => void }) {
  const [checked, setChecked] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  async function accept() {
    setBusy(true); setErr('')
    const res = await fetch('/api/ambassador/me', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ accept_agreement: version }) }).catch(() => null)
    setBusy(false)
    if (res?.ok) onAccepted(); else setErr(t('state.error'))
  }
  return (
    <section role="alert" style={{ ...card, borderColor: '#FDBA74', background: '#FFF7ED' }}>
      <p style={{ marginTop: 0, fontWeight: 700, color: '#9A3412' }}>{t('agreement.update')}</p>
      <AgreementBox lang={lang} checked={checked} onChange={setChecked} label={t('agreement.label')} />
      <button type="button" disabled={!checked || busy} onClick={accept} style={{ ...primaryBtn, marginTop: 12, padding: '10px 18px', fontSize: 14, opacity: !checked || busy ? 0.6 : 1 }}>
        {t('agreement.accept')}
      </button>
      {err && <p style={{ color: '#B91C1C', fontSize: 13 }}>{err}</p>}
    </section>
  )
}

const TAX_CLASSES: [string, string][] = [
  ['individual', 'Individual / sole proprietor'],
  ['llc_single', 'Single-member LLC'],
  ['llc', 'LLC (partnership or corporation)'],
  ['c_corp', 'C corporation'],
  ['s_corp', 'S corporation'],
  ['partnership', 'Partnership'],
]

function W9Card({ onFile, t, onSaved }: { onFile: boolean; t: TFn; onSaved: () => void }) {
  const [open, setOpen] = useState(!onFile)
  const [f, setF] = useState({ legal_name: '', business_name: '', tax_classification: 'individual', address: '', city: '', state: 'TX', zip: '', tax_id_type: 'ssn', tax_id: '' })
  const [certify, setCertify] = useState(false)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }))

  async function submit() {
    setBusy(true); setMsg(null)
    const res = await fetch('/api/ambassador/w9', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(f) }).catch(() => null)
    const body = await res?.json().catch(() => ({}))
    setBusy(false)
    if (res?.ok) { setMsg({ ok: true, text: t('w9.saved') }); setF((x) => ({ ...x, tax_id: '' })); setOpen(false); onSaved() }
    else setMsg({ ok: false, text: body?.error || t('state.error') })
  }

  const field = (k: keyof typeof f, label: AmbKey, props: Record<string, unknown> = {}) => (
    <label style={{ display: 'block' }}>
      <span style={{ display: 'block', fontSize: 13, fontWeight: 700, marginBottom: 4 }}>{t(label)}</span>
      <input value={f[k]} onChange={set(k)} style={input} {...props} />
    </label>
  )
  const complete = f.legal_name.trim() && f.address.trim() && f.city.trim() && f.state.trim() && f.zip.trim() && f.tax_id.replace(/\D/g, '').length === 9 && certify

  return (
    <section style={card} aria-labelledby="w9-title">
      <h2 id="w9-title" style={{ fontSize: 18, margin: '0 0 8px', color: BRAND.ink }}>{t('w9.title')}</h2>
      {onFile
        ? <p style={{ margin: '0 0 10px', color: '#065F46', fontWeight: 700 }}>✅ {t('w9.onFile')}</p>
        : <p style={{ margin: '0 0 10px', color: '#92400E' }}>{t('w9.needed')}</p>}
      {msg && <p role={msg.ok ? 'status' : 'alert'} style={{ color: msg.ok ? '#065F46' : '#B91C1C', fontSize: 13 }}>{msg.text}</p>}
      {!open ? (
        <button type="button" onClick={() => setOpen(true)} style={{ ...ghostBtn, padding: '8px 16px', fontSize: 14 }}>{onFile ? t('w9.update') : t('w9.start')}</button>
      ) : (
        <div style={{ display: 'grid', gap: 12 }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
            {field('legal_name', 'w9.legalName', { autoComplete: 'name', maxLength: 120 })}
            {field('business_name', 'w9.businessName', { maxLength: 120 })}
            <label style={{ display: 'block' }}>
              <span style={{ display: 'block', fontSize: 13, fontWeight: 700, marginBottom: 4 }}>{t('w9.classification')}</span>
              <select value={f.tax_classification} onChange={set('tax_classification')} style={input}>
                {TAX_CLASSES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </label>
            {field('address', 'w9.address', { autoComplete: 'street-address', maxLength: 200 })}
            {field('city', 'w9.city', { autoComplete: 'address-level2', maxLength: 80 })}
            {field('state', 'w9.state', { autoComplete: 'address-level1', maxLength: 2 })}
            {field('zip', 'w9.zip', { autoComplete: 'postal-code', maxLength: 10, inputMode: 'numeric' })}
            <label style={{ display: 'block' }}>
              <span style={{ display: 'block', fontSize: 13, fontWeight: 700, marginBottom: 4 }}>{t('w9.taxIdType')}</span>
              <select value={f.tax_id_type} onChange={set('tax_id_type')} style={input}>
                <option value="ssn">SSN</option>
                <option value="ein">EIN</option>
              </select>
            </label>
            {field('tax_id', 'w9.taxId', { type: 'password', autoComplete: 'off', inputMode: 'numeric', maxLength: 11 })}
          </div>
          <label style={{ display: 'flex', gap: 10, alignItems: 'flex-start', fontSize: 13, lineHeight: 1.5 }}>
            <input type="checkbox" checked={certify} onChange={(e) => setCertify(e.target.checked)} style={{ marginTop: 3 }} />
            <span>{t('w9.certify')}</span>
          </label>
          <div>
            <button type="button" disabled={!complete || busy} onClick={submit} style={{ ...primaryBtn, padding: '10px 18px', fontSize: 14, opacity: !complete || busy ? 0.6 : 1 }}>
              {t('w9.submit')}
            </button>
          </div>
        </div>
      )}
    </section>
  )
}
