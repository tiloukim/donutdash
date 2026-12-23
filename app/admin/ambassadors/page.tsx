'use client'

/**
 * Ambassador program admin. View access follows Role Access for
 * /admin/ambassadors; money actions (rules, payouts, POS confirmations,
 * exports) need admin or general manager — enforced by the API, and the
 * matching controls are hidden here.
 */

import { useEffect, useState } from 'react'
import { ACCENT, api } from './shared'
import AmbassadorsTab from './AmbassadorsTab'
import PayoutsTab from './PayoutsTab'
import RulesTab from './RulesTab'
import CampaignsTab from './CampaignsTab'
import AuditTab from './AuditTab'
import OverviewTab from './OverviewTab'
import ReviewTab from './ReviewTab'
import EngageTab from './EngageTab'

const TABS = [
  { key: 'overview', label: 'Overview' },
  { key: 'ambassadors', label: 'Ambassadors' },
  { key: 'review', label: 'Review', money: true },
  { key: 'payouts', label: 'Payouts', money: true },
  { key: 'engage', label: 'Challenges & news' },
  { key: 'rules', label: 'Rules & settings' },
  { key: 'campaigns', label: 'Campaigns' },
  { key: 'audit', label: 'Audit history' },
] as const
type TabKey = (typeof TABS)[number]['key']

export default function AdminAmbassadorsPage() {
  const [tab, setTab] = useState<TabKey>('overview')
  const [access, setAccess] = useState<{ view: boolean; money: boolean } | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    api<{ access: { view: boolean; money: boolean } }>('/api/admin/ambassadors?status=pending')
      .then((d) => setAccess(d.access))
      .catch((e) => setError(e.message))
  }, [])

  if (error) return <div style={{ padding: 24, color: '#991B1B' }}>{error === 'Forbidden' ? 'You do not have access to the ambassador program.' : error}</div>
  if (!access) return <div style={{ padding: 24, color: '#6B7280' }}>Loading…</div>

  return (
    <div style={{ padding: 24, maxWidth: 1200 }}>
      <h1 style={{ fontSize: 24, fontWeight: 800, margin: '0 0 4px' }}>🤝 Ambassadors</h1>
      <p style={{ color: '#6B7280', fontSize: 13, margin: '0 0 16px' }}>
        Applications, referral performance, commissions and manual payouts. No payment is ever sent from here — pay outside DonutDash, then record it.
      </p>
      <div role="tablist" style={{ display: 'flex', gap: 4, borderBottom: '1px solid #E5E7EB', marginBottom: 16, overflowX: 'auto' }}>
        {TABS.filter((t) => !('money' in t) || access.money).map((t) => (
          <button key={t.key} role="tab" aria-selected={tab === t.key} type="button" onClick={() => setTab(t.key)}
            style={{
              padding: '10px 14px', border: 'none', background: 'none', cursor: 'pointer', fontSize: 14, fontWeight: 700, whiteSpace: 'nowrap',
              color: tab === t.key ? ACCENT : '#6B7280', borderBottom: `2px solid ${tab === t.key ? ACCENT : 'transparent'}`, marginBottom: -1,
            }}>
            {t.label}
          </button>
        ))}
      </div>
      {tab === 'overview' && <OverviewTab />}
      {tab === 'ambassadors' && <AmbassadorsTab money={access.money} />}
      {tab === 'review' && access.money && <ReviewTab />}
      {tab === 'engage' && <EngageTab />}
      {tab === 'payouts' && access.money && <PayoutsTab />}
      {tab === 'rules' && <RulesTab money={access.money} />}
      {tab === 'campaigns' && <CampaignsTab />}
      {tab === 'audit' && <AuditTab />}
    </div>
  )
}
