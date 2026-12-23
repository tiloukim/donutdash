'use client'

import { useEffect, useState } from 'react'
import { api, card, th, td, inputStyle, money, Empty, Notice } from './shared'

interface Overview {
  ambassadors_approved: number; applications_pending: number; ambassadors_active: number
  clicks: number; attributed_customers: number; new_customers: number; new_merchants: number
  referred_gmv_cents: number; earned_cents?: number; paid_cents?: number; owed_cents?: number
  held_cents?: number; held_count: number; cost_per_new_customer_cents?: number | null
  top: { id: string; name: string; city: string | null; first_orders: number; earned_cents: number }[]
  campaigns: { name: string; first_orders: number; earned_cents: number }[]
  weekly: { week_start: string; first_orders: number; earned_cents: number }[]
}
interface Channel { channel: string; clicks: number; new_customers: number; first_orders: number }

function Kpi({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div style={{ ...card, padding: 14 }}>
      <div style={{ fontSize: 12, color: '#6B7280', fontWeight: 700 }}>{label}</div>
      <div style={{ fontSize: 22, fontWeight: 900, marginTop: 2 }}>{value}</div>
      {hint && <div style={{ fontSize: 12, color: '#6B7280', marginTop: 2 }}>{hint}</div>}
    </div>
  )
}

export default function OverviewTab() {
  const [days, setDays] = useState(30)
  const [data, setData] = useState<{ overview: Overview; channels: Channel[]; money: boolean } | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let live = true
    api<{ overview: Overview; channels: Channel[]; money: boolean }>(`/api/admin/ambassadors/overview?days=${days}`)
      .then((d) => { if (live) { setData(d); setError('') } })
      .catch((e) => { if (live) setError(e.message) })
    return () => { live = false }
  }, [days])

  if (error) return <Notice kind="error">{error}</Notice>
  if (!data) return <Empty>Loading…</Empty>
  const o = data.overview
  const conv = o.clicks > 0 ? `${((o.new_customers / o.clicks) * 100).toFixed(1)}% of clicks` : undefined
  const maxWeek = Math.max(1, ...o.weekly.map((w) => w.first_orders))

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <label style={{ fontSize: 13, color: '#374151' }}>Period
          <select value={days} onChange={(e) => setDays(Number(e.target.value))} style={{ ...inputStyle, marginLeft: 8 }}>
            {[7, 30, 90, 365].map((d) => <option key={d} value={d}>Last {d} days</option>)}
          </select>
        </label>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 12 }}>
        <Kpi label="New customers" value={o.new_customers.toLocaleString()} hint={conv} />
        <Kpi label="New shops" value={o.new_merchants.toLocaleString()} />
        <Kpi label="Referred sales" value={money(o.referred_gmv_cents)} hint="Completed orders by referred customers" />
        {data.money && <Kpi label="Commissions earned" value={money(o.earned_cents)} />}
        {data.money && <Kpi label="Cost per new customer" value={o.cost_per_new_customer_cents == null ? '—' : money(o.cost_per_new_customer_cents)} hint="All commissions ÷ new customers" />}
        {data.money && <Kpi label="Paid out" value={money(o.paid_cents)} />}
        {data.money && <Kpi label="Owed now" value={money(o.owed_cents)} hint="Pending + available" />}
        <Kpi label="On hold for review" value={o.held_count.toLocaleString()} hint={data.money ? money(o.held_cents) : undefined} />
        <Kpi label="Active ambassadors" value={`${o.ambassadors_active} / ${o.ambassadors_approved}`} hint="With a new customer this period" />
        <Kpi label="Applications waiting" value={o.applications_pending.toLocaleString()} />
        <Kpi label="Link clicks" value={o.clicks.toLocaleString()} />
      </div>

      <section style={card}>
        <h2 style={{ fontSize: 16, margin: '0 0 12px' }}>New customers by week</h2>
        {o.weekly.length === 0 ? <Empty>No referrals in this period yet.</Empty> : (
          <div role="img" aria-label={o.weekly.map((w) => `${w.week_start}: ${w.first_orders}`).join(', ')} style={{ display: 'flex', alignItems: 'flex-end', gap: 6, height: 140 }}>
            {o.weekly.map((w) => (
              <div key={w.week_start} style={{ flex: 1, textAlign: 'center' }} title={`Week of ${w.week_start}: ${w.first_orders} new customers, ${money(w.earned_cents)}`}>
                <div style={{ fontSize: 11, color: '#6B7280' }}>{w.first_orders}</div>
                <div style={{ height: `${Math.max(3, (w.first_orders / maxWeek) * 110)}px`, background: '#6366F1', borderRadius: '4px 4px 0 0' }} />
                <div style={{ fontSize: 10, color: '#9CA3AF', marginTop: 2 }}>{w.week_start.slice(5)}</div>
              </div>
            ))}
          </div>
        )}
      </section>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: 16 }}>
        <section style={card}>
          <h2 style={{ fontSize: 16, margin: '0 0 8px' }}>Top ambassadors</h2>
          {o.top.length === 0 ? <Empty>No referrals in this period yet.</Empty> : (
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead><tr><th style={th}>Ambassador</th><th style={{ ...th, textAlign: 'right' }}>New customers</th>{data.money && <th style={{ ...th, textAlign: 'right' }}>Earned</th>}</tr></thead>
              <tbody>{o.top.map((t) => (
                <tr key={t.id}><td style={td}><strong>{t.name}</strong>{t.city && <span style={{ color: '#6B7280' }}> · {t.city}</span>}</td>
                  <td style={{ ...td, textAlign: 'right' }}>{t.first_orders}</td>{data.money && <td style={{ ...td, textAlign: 'right' }}>{money(t.earned_cents)}</td>}</tr>))}
              </tbody>
            </table>
          )}
        </section>
        <section style={card}>
          <h2 style={{ fontSize: 16, margin: '0 0 8px' }}>Channels (all time)</h2>
          {data.channels.length === 0 ? <Empty>No tagged clicks yet.</Empty> : (
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead><tr><th style={th}>Channel</th><th style={{ ...th, textAlign: 'right' }}>Clicks</th><th style={{ ...th, textAlign: 'right' }}>Customers</th><th style={{ ...th, textAlign: 'right' }}>Ordered</th></tr></thead>
              <tbody>{data.channels.map((c) => (
                <tr key={c.channel}><td style={{ ...td, textTransform: 'capitalize' }}>{c.channel}</td><td style={{ ...td, textAlign: 'right' }}>{c.clicks}</td>
                  <td style={{ ...td, textAlign: 'right' }}>{c.new_customers}</td><td style={{ ...td, textAlign: 'right' }}>{c.first_orders}</td></tr>))}
              </tbody>
            </table>
          )}
        </section>
        <section style={card}>
          <h2 style={{ fontSize: 16, margin: '0 0 8px' }}>Campaigns</h2>
          {o.campaigns.length === 0 ? <Empty>No referrals in this period yet.</Empty> : (
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead><tr><th style={th}>Campaign</th><th style={{ ...th, textAlign: 'right' }}>New customers</th>{data.money && <th style={{ ...th, textAlign: 'right' }}>Earned</th>}</tr></thead>
              <tbody>{o.campaigns.map((c) => (
                <tr key={c.name}><td style={td}>{c.name}</td><td style={{ ...td, textAlign: 'right' }}>{c.first_orders}</td>{data.money && <td style={{ ...td, textAlign: 'right' }}>{money(c.earned_cents)}</td>}</tr>))}
              </tbody>
            </table>
          )}
        </section>
      </div>
    </div>
  )
}
