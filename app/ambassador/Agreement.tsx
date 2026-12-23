'use client'

import { AGREEMENT_SECTIONS, AGREEMENT_SUMMARY, AGREEMENT_ENGLISH_GOVERNS_KM, AGREEMENT_VERSION } from '@/lib/ambassador/agreement'
import type { AmbLang } from '@/lib/ambassador/i18n'
import { BRAND } from './ui'

/** The full agreement (collapsible) and the acceptance checkbox. */
export default function AgreementBox({ lang, checked, onChange, label }: {
  lang: AmbLang
  checked: boolean
  onChange: (v: boolean) => void
  label: string
}) {
  return (
    <div style={{ border: `1px solid ${BRAND.line}`, borderRadius: 12, padding: '12px 14px', background: BRAND.cream }}>
      <details>
        <summary style={{ cursor: 'pointer', fontWeight: 700, color: BRAND.ink, fontSize: 14 }}>
          {label} <span style={{ fontWeight: 400, color: BRAND.muted, fontSize: 12 }}>(v{AGREEMENT_VERSION})</span>
        </summary>
        {lang === 'km' && <p style={{ fontSize: 13, color: BRAND.muted }}>{AGREEMENT_ENGLISH_GOVERNS_KM}</p>}
        <div lang="en" style={{ maxHeight: 280, overflowY: 'auto', marginTop: 10, paddingRight: 6 }}>
          {AGREEMENT_SECTIONS.map((s) => (
            <div key={s.title} style={{ marginBottom: 10 }}>
              <div style={{ fontWeight: 700, fontSize: 13, color: BRAND.ink }}>{s.title}</div>
              <div style={{ fontSize: 13, color: '#4B5563', lineHeight: 1.55 }}>{s.body}</div>
            </div>
          ))}
        </div>
      </details>
      <label style={{ display: 'flex', gap: 10, alignItems: 'flex-start', fontSize: 13, color: BRAND.ink, lineHeight: 1.5, marginTop: 10 }}>
        <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} style={{ marginTop: 3 }} />
        <span>{AGREEMENT_SUMMARY[lang]}</span>
      </label>
    </div>
  )
}
