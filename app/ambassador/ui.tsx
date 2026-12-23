'use client'

// Small shared pieces for the ambassador pages: brand tokens, cards, the
// language toggle, and the loading / error / empty states.

import type { CSSProperties, ReactNode } from 'react'
import type { AmbLang } from '@/lib/ambassador/i18n'

export const BRAND = {
  orange: '#FF8C00',
  pink: '#FF1493',
  ink: '#1A1A2E',
  muted: '#6B7280',
  line: '#F0E6DA',
  cream: '#FFF8F0',
  bg: 'linear-gradient(135deg, #FFF0F5 0%, #FFF5EE 50%, #FFFAF0 100%)',
}

export const card: CSSProperties = {
  background: '#fff',
  borderRadius: 18,
  border: `1px solid ${BRAND.line}`,
  padding: '20px 20px',
  boxShadow: '0 6px 24px rgba(255,140,0,0.06)',
}

export const input: CSSProperties = {
  width: '100%',
  padding: '12px 14px',
  borderRadius: 12,
  border: '1px solid #E5E7EB',
  fontSize: 15,
  background: '#fff',
  boxSizing: 'border-box',
}

export const primaryBtn: CSSProperties = {
  display: 'inline-block',
  padding: '14px 22px',
  borderRadius: 12,
  border: 'none',
  background: BRAND.orange,
  color: '#fff',
  fontSize: 16,
  fontWeight: 800,
  textDecoration: 'none',
  cursor: 'pointer',
  boxShadow: '0 8px 20px rgba(255,140,0,0.25)',
}

export const ghostBtn: CSSProperties = {
  ...primaryBtn,
  background: '#fff',
  color: BRAND.pink,
  border: `2px solid ${BRAND.pink}`,
  boxShadow: 'none',
}

export function LangToggle({ lang, setLang }: { lang: AmbLang; setLang: (l: AmbLang) => void }) {
  return (
    <button
      type="button"
      onClick={() => setLang(lang === 'en' ? 'km' : 'en')}
      aria-label={lang === 'en' ? 'Switch to Khmer' : 'Switch to English'}
      style={{ background: '#fff', border: `1px solid ${BRAND.line}`, borderRadius: 999, padding: '6px 14px', fontSize: 13, fontWeight: 700, color: BRAND.ink, cursor: 'pointer' }}
    >
      🌐 {lang === 'en' ? 'ខ្មែរ' : 'English'}
    </button>
  )
}

export function Centered({ children }: { children: ReactNode }) {
  return <div style={{ minHeight: '50vh', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24, textAlign: 'center' }}>{children}</div>
}

export function Loading({ label }: { label: string }) {
  return (
    <Centered>
      <div role="status" aria-live="polite" style={{ color: BRAND.muted, fontSize: 15 }}>
        <div style={{ fontSize: 40, marginBottom: 8, animation: 'spin 1.2s linear infinite' }}>🍩</div>
        {label}
        <style>{'@keyframes spin{to{transform:rotate(360deg)}}'}</style>
      </div>
    </Centered>
  )
}

export function ErrorState({ message, retry, retryLabel }: { message: string; retry?: () => void; retryLabel?: string }) {
  return (
    <Centered>
      <div role="alert" style={{ ...card, maxWidth: 420 }}>
        <div style={{ fontSize: 32, marginBottom: 8 }}>😕</div>
        <p style={{ margin: '0 0 14px', color: BRAND.ink }}>{message}</p>
        {retry && <button type="button" onClick={retry} style={primaryBtn}>{retryLabel ?? 'Try again'}</button>}
      </div>
    </Centered>
  )
}

export function StatusPill({ status, label }: { status: string; label: string }) {
  const colors: Record<string, [string, string]> = {
    pending: ['#FEF3C7', '#92400E'],
    approved: ['#D1FAE5', '#065F46'],
    rejected: ['#FEE2E2', '#991B1B'],
    suspended: ['#E5E7EB', '#374151'],
    available: ['#D1FAE5', '#065F46'],
    paid: ['#DBEAFE', '#1E40AF'],
    processing: ['#E0E7FF', '#3730A3'],
    reversed: ['#F3F4F6', '#6B7280'],
  }
  const [bg, fg] = colors[status] ?? ['#F3F4F6', '#374151']
  return <span style={{ background: bg, color: fg, fontSize: 12, fontWeight: 700, padding: '3px 10px', borderRadius: 999, whiteSpace: 'nowrap' }}>{label}</span>
}
