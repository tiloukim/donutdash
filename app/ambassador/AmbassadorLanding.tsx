'use client'

import { useCallback, useEffect, useState, type FormEvent } from 'react'
import Link from 'next/link'
import Navbar from '@/components/Navbar'
import { useAuth } from '@/lib/auth-context'
import { useAmbLang, type AmbKey } from '@/lib/ambassador/i18n'
import { formatCents } from '@/lib/ambassador/core'
import { BRAND, card, input, primaryBtn, ghostBtn, LangToggle, StatusPill } from './ui'
import AgreementBox from './Agreement'
import { AGREEMENT_VERSION } from '@/lib/ambassador/agreement'
import type { AmbLang } from '@/lib/ambassador/i18n'

interface Rule { rule_type: string; amount_cents: number; min_order_cents: number; pending_days: number; window_days: number | null }
interface Level { key: string; name: string; min_referrals: number; bonus_cents: number }
interface Application {
  status: 'pending' | 'approved' | 'rejected' | 'suspended'
  status_reason: string | null
  name: string; email: string; phone: string | null; city: string | null
  social_links: string[]; motivation: string | null
}

const RULE_ORDER = ['first_order', 'repeat_order', 'merchant_active', 'merchant_pos_paid'] as const

export default function AmbassadorLanding() {
  const { user, loading: authLoading } = useAuth()
  const { lang, setLang, t } = useAmbLang()
  const [program, setProgram] = useState<{ rules: Rule[]; levels: Level[] } | null>(null)
  const [me, setMe] = useState<{ application: Application | null; guest?: boolean; profile?: { name: string | null; email: string | null; phone: string | null } } | null>(null)
  const [meError, setMeError] = useState(false)
  const [reapplying, setReapplying] = useState(false)

  useEffect(() => {
    fetch('/api/ambassador/program').then((r) => r.json()).then(setProgram).catch(() => setProgram({ rules: [], levels: [] }))
  }, [])

  const loadMe = useCallback(() => {
    fetch('/api/ambassador/me')
      .then(async (r) => {
        if (r.status === 401) { setMe({ application: null }); setMeError(false); return }
        if (!r.ok) throw new Error()
        setMe(await r.json())
        setMeError(false)
      })
      .catch(() => setMeError(true))
  }, [])
  useEffect(() => { if (user) loadMe() }, [user, loadMe])

  const isGuest = me?.guest === true
  const rules = new Map((program?.rules ?? []).map((r) => [r.rule_type, r]))
  const first = rules.get('first_order')

  return (
    <div lang={lang === 'km' ? 'km' : 'en'} style={{ minHeight: '100vh', background: BRAND.bg }}>
      <Navbar />
      <main style={{ maxWidth: 980, margin: '0 auto', padding: '24px 16px 64px' }}>
        <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 8 }}>
          <LangToggle lang={lang} setLang={setLang} />
        </div>

        {/* Hero */}
        <section style={{ textAlign: 'center', padding: '24px 4px 36px' }}>
          <div style={{ fontSize: 56 }} aria-hidden>🍩🤝</div>
          <div style={{ color: BRAND.orange, fontWeight: 800, letterSpacing: 1.5, fontSize: 13, margin: '8px 0' }}>{t('hero.kicker')}</div>
          <h1 style={{ fontSize: 'clamp(28px, 5vw, 44px)', lineHeight: 1.15, margin: '0 auto 14px', maxWidth: 720, color: BRAND.ink, fontWeight: 900 }}>
            {t('hero.title')}
          </h1>
          <p style={{ fontSize: 17, color: BRAND.muted, maxWidth: 620, margin: '0 auto 24px', lineHeight: 1.6 }}>{t('hero.body')}</p>
          {me?.application?.status === 'approved' || me?.application?.status === 'suspended'
            ? <Link href="/ambassador/dashboard" style={primaryBtn}>{t('hero.dashboard')}</Link>
            : <a href="#apply" style={primaryBtn}>{t('hero.apply')}</a>}
        </section>

        {/* How it works */}
        <section aria-labelledby="how" style={{ marginBottom: 28 }}>
          <h2 id="how" style={{ fontSize: 22, color: BRAND.ink, margin: '0 0 12px' }}>{t('how.title')}</h2>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 14 }}>
            {(['1', '2', '3'] as const).map((n, i) => (
              <div key={n} style={card}>
                <div style={{ fontSize: 30 }} aria-hidden>{['📝', '📲', '💸'][i]}</div>
                <div style={{ fontWeight: 800, fontSize: 17, margin: '6px 0 4px', color: BRAND.ink }}>{t(`how.${n}.title` as AmbKey)}</div>
                <div style={{ color: BRAND.muted, fontSize: 14, lineHeight: 1.5 }}>{t(`how.${n}.body` as AmbKey)}</div>
              </div>
            ))}
          </div>
        </section>

        {/* What you earn */}
        <section aria-labelledby="earn" style={{ ...card, marginBottom: 28 }}>
          <h2 id="earn" style={{ fontSize: 22, color: BRAND.ink, margin: '0 0 12px' }}>{t('earn.title')}</h2>
          {!program ? (
            <div style={{ color: BRAND.muted }}>{t('state.loading')}</div>
          ) : (
            <>
              <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
                {RULE_ORDER.filter((k) => (rules.get(k)?.amount_cents ?? 0) > 0).map((k) => {
                  const r = rules.get(k)!
                  return (
                    <li key={k} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, padding: '12px 0', borderBottom: `1px dashed ${BRAND.line}` }}>
                      <span style={{ color: BRAND.ink }}>{t(`earn.${k}` as AmbKey, { days: r.window_days ?? 30 })}</span>
                      <strong style={{ color: BRAND.orange, fontSize: 18, whiteSpace: 'nowrap' }}>{formatCents(r.amount_cents)}</strong>
                    </li>
                  )
                })}
              </ul>
              {first && (
                <p style={{ fontSize: 13, color: BRAND.muted, margin: '12px 0 0', lineHeight: 1.5 }}>
                  {first.min_order_cents > 0 && <>{t('earn.min_order', { amount: formatCents(first.min_order_cents) })} </>}
                  {first.pending_days > 0 && t('earn.pending', { days: first.pending_days })}
                </p>
              )}
              {program.levels.length > 0 && (
                <div style={{ marginTop: 18 }}>
                  <div style={{ fontWeight: 800, color: BRAND.ink }}>{t('earn.levels')}</div>
                  <div style={{ fontSize: 13, color: BRAND.muted, marginBottom: 10 }}>{t('earn.levels.body')}</div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10 }}>
                    {program.levels.map((l) => (
                      <div key={l.key} style={{ background: BRAND.cream, borderRadius: 12, padding: '10px 12px', border: `1px solid ${BRAND.line}` }}>
                        <div style={{ fontWeight: 800 }}>{levelIcon(l.key)} {l.name}</div>
                        <div style={{ fontSize: 13, color: BRAND.muted }}>{t('earn.referrals', { n: l.min_referrals })}</div>
                        {l.bonus_cents > 0 && <div style={{ fontSize: 13, color: BRAND.orange, fontWeight: 700 }}>{t('earn.bonus', { amount: formatCents(l.bonus_cents) })}</div>}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </section>

        {/* Apply / status */}
        <section id="apply" aria-labelledby="apply-title" style={{ ...card, scrollMarginTop: 80 }}>
          <h2 id="apply-title" style={{ fontSize: 22, color: BRAND.ink, margin: '0 0 12px' }}>
            {me?.application && !reapplying ? t('status.title') : t('apply.title')}
          </h2>
          {authLoading || (user && !me && !meError) ? (
            <div style={{ color: BRAND.muted }}>{t('state.loading')}</div>
          ) : meError ? (
            <div role="alert">
              <p style={{ color: '#B91C1C' }}>{t('state.error')}</p>
              <button type="button" onClick={() => { setMeError(false); loadMe() }} style={primaryBtn}>{t('state.retry')}</button>
            </div>
          ) : !user || isGuest ? (
            <div>
              <p style={{ color: BRAND.muted, marginTop: 0 }}>{isGuest ? t('apply.guest') : t('apply.signin')}</p>
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                <Link href="/signup?next=/ambassador%23apply" style={primaryBtn}>{t('apply.signup')}</Link>
                <Link href="/login?next=/ambassador%23apply" style={ghostBtn}>{t('apply.login')}</Link>
              </div>
            </div>
          ) : me?.application && !reapplying ? (
            <ApplicationStatus app={me.application} t={t} onReapply={() => setReapplying(true)} />
          ) : (
            <ApplyForm
              t={t}
              lang={lang}
              initial={me?.application ?? {
                name: me?.profile?.name ?? '', email: me?.profile?.email ?? '', phone: me?.profile?.phone ?? '',
                city: '', social_links: [], motivation: '',
              }}
              onDone={() => { setReapplying(false); loadMe() }}
            />
          )}
        </section>
      </main>
    </div>
  )
}

function levelIcon(key: string) {
  return ({ bronze: '🥉', silver: '🥈', gold: '🥇', platinum: '💎' } as Record<string, string>)[key] ?? '⭐'
}

type TFn = (key: AmbKey, vars?: Record<string, string | number>) => string

function ApplicationStatus({ app, t, onReapply }: { app: Application; t: TFn; onReapply: () => void }) {
  return (
    <div>
      <div style={{ marginBottom: 10 }}><StatusPill status={app.status} label={t(`status.label.${app.status}` as AmbKey)} /></div>
      <p style={{ color: BRAND.ink, lineHeight: 1.6, margin: '0 0 12px' }}>{t(`status.${app.status}` as AmbKey)}</p>
      {app.status === 'rejected' && app.status_reason && (
        <p style={{ fontSize: 14, color: BRAND.muted, background: BRAND.cream, padding: '10px 12px', borderRadius: 10 }}>{app.status_reason}</p>
      )}
      {app.status === 'approved' && <Link href="/ambassador/dashboard" style={primaryBtn}>{t('hero.dashboard')}</Link>}
      {app.status === 'rejected' && <button type="button" onClick={onReapply} style={ghostBtn}>{t('status.reapply')}</button>}
    </div>
  )
}

function ApplyForm({ t, lang, initial, onDone }: {
  t: TFn
  lang: AmbLang
  initial: Pick<Application, 'name' | 'email' | 'phone' | 'city' | 'social_links' | 'motivation'>
  onDone: () => void
}) {
  const [form, setForm] = useState({
    name: initial.name ?? '', email: initial.email ?? '', phone: initial.phone ?? '', city: initial.city ?? '',
    social: (initial.social_links ?? []).join('\n'), motivation: initial.motivation ?? '',
  })
  const [agree, setAgree] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<{ field?: string; message: string } | null>(null)
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }))

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!agree) return
    setBusy(true)
    setError(null)
    try {
      const res = await fetch('/api/ambassador/apply', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: form.name, email: form.email, phone: form.phone, city: form.city,
          social_links: form.social.split(/\n+/).map((s) => s.trim()).filter(Boolean),
          motivation: form.motivation,
          agreement_version: AGREEMENT_VERSION,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok && res.status !== 409) { setError({ field: data.field, message: data.error || t('state.error') }); return }
      onDone()
    } catch {
      setError({ message: t('state.error') })
    } finally {
      setBusy(false)
    }
  }

  const field = (k: keyof typeof form, label: AmbKey, props: Record<string, unknown> = {}) => (
    <label style={{ display: 'block' }}>
      <span style={{ display: 'block', fontSize: 14, fontWeight: 700, color: BRAND.ink, marginBottom: 6 }}>{t(label)}</span>
      <input value={form[k]} onChange={set(k)} aria-invalid={error?.field === k} style={{ ...input, borderColor: error?.field === k ? '#DC2626' : '#E5E7EB' }} {...props} />
    </label>
  )

  return (
    <form onSubmit={submit} noValidate style={{ display: 'grid', gap: 14 }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 14 }}>
        {field('name', 'apply.name', { required: true, autoComplete: 'name', maxLength: 120 })}
        {field('email', 'apply.email', { required: true, type: 'email', autoComplete: 'email', maxLength: 254 })}
        {field('phone', 'apply.phone', { type: 'tel', autoComplete: 'tel', maxLength: 32 })}
        {field('city', 'apply.city', { autoComplete: 'address-level2', maxLength: 120 })}
      </div>
      <label style={{ display: 'block' }}>
        <span style={{ display: 'block', fontSize: 14, fontWeight: 700, color: BRAND.ink, marginBottom: 6 }}>{t('apply.social')}</span>
        <textarea value={form.social} onChange={set('social')} rows={3} placeholder="instagram.com/yourname" aria-invalid={error?.field === 'social_links'}
          style={{ ...input, resize: 'vertical', borderColor: error?.field === 'social_links' ? '#DC2626' : '#E5E7EB' }} />
        <span style={{ fontSize: 12, color: BRAND.muted }}>{t('apply.social.hint')}</span>
      </label>
      <label style={{ display: 'block' }}>
        <span style={{ display: 'block', fontSize: 14, fontWeight: 700, color: BRAND.ink, marginBottom: 6 }}>{t('apply.motivation')}</span>
        <textarea value={form.motivation} onChange={set('motivation')} rows={3} maxLength={2000} style={{ ...input, resize: 'vertical' }} />
      </label>
      <AgreementBox lang={lang} checked={agree} onChange={setAgree} label={t('agreement.label')} />
      {error && <p role="alert" style={{ color: '#B91C1C', margin: 0 }}>{error.message}</p>}
      <div>
        <button type="submit" disabled={busy || !agree} style={{ ...primaryBtn, opacity: busy || !agree ? 0.6 : 1, cursor: busy || !agree ? 'not-allowed' : 'pointer' }}>
          {busy ? t('apply.submitting') : t('apply.submit')}
        </button>
      </div>
    </form>
  )
}
