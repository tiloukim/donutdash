'use client'

import { useCallback, useEffect, useState } from 'react'
import { parseDollarsToCents } from '@/lib/ambassador/core'
import { api, btn, card, td, th, inputStyle, Empty, Notice } from './shared'

interface Rule { id: string; rule_type: string; campaign_id: string | null; campaign: { name: string } | null; amount_cents: number; min_order_cents: number; pending_days: number; window_days: number | null; max_count: number | null; is_active: boolean }
interface Level { key: string; name: string; min_referrals: number; bonus_cents: number; sort_order: number }
interface Campaign { id: string; name: string }

const RULE_INFO: Record<string, { label: string; window?: string; count?: string; hasMin: boolean }> = {
  first_order: { label: 'First completed customer order', window: 'Days after referral to place it', hasMin: true },
  repeat_order: { label: 'Repeat order', window: 'Days after first order that count', count: 'Max repeats per customer', hasMin: true },
  merchant_active: { label: 'New active merchant (first completed online order)', window: 'Days after referral to go live', hasMin: true },
  merchant_pos_paid: { label: 'New paying POS merchant (admin confirms)', hasMin: false },
  level_bonus: { label: 'Level bonuses (amounts set per level below)', hasMin: false },
}

type Draft = { amount: string; min: string; pending: string; window: string; max: string; active: boolean }
const cents = (c: number) => (c / 100).toFixed(2)

export default function RulesTab({ money: canEdit }: { money: boolean }) {
  const [rules, setRules] = useState<Rule[] | null>(null)
  const [levels, setLevels] = useState<Level[]>([])
  const [drafts, setDrafts] = useState<Record<string, Draft>>({})
  const [levelDrafts, setLevelDrafts] = useState<Record<string, { name: string; min: string; bonus: string }>>({})
  const [campaigns, setCampaigns] = useState<Campaign[]>([])
  const [newOverride, setNewOverride] = useState({ rule_type: 'first_order', campaign_id: '' })
  const [err, setErr] = useState('')
  const [ok, setOk] = useState('')
  const [busy, setBusy] = useState(false)

  const load = useCallback(() => {
    api<{ rules: Rule[]; levels: Level[] }>('/api/admin/ambassadors/rules').then((d) => {
      setRules(d.rules)
      setLevels(d.levels)
      setDrafts(Object.fromEntries(d.rules.map((r) => [r.id, {
        amount: cents(r.amount_cents), min: cents(r.min_order_cents), pending: String(r.pending_days),
        window: r.window_days == null ? '' : String(r.window_days), max: r.max_count == null ? '' : String(r.max_count), active: r.is_active,
      }])))
      setLevelDrafts(Object.fromEntries(d.levels.map((l) => [l.key, { name: l.name, min: String(l.min_referrals), bonus: cents(l.bonus_cents) }])))
    }).catch((e) => setErr(e.message))
    api<{ campaigns: Campaign[] }>('/api/admin/ambassadors/campaigns').then((d) => setCampaigns(d.campaigns)).catch(() => {})
  }, [])
  useEffect(() => { load() }, [load])

  async function save() {
    setErr(''); setOk('')
    const outRules = []
    for (const r of rules ?? []) {
      const d = drafts[r.id]
      const amount = parseDollarsToCents(d.amount)
      const min = parseDollarsToCents(d.min)
      if (amount === null || min === null) { setErr(`Check the dollar amounts for “${RULE_INFO[r.rule_type]?.label ?? r.rule_type}”.`); return }
      outRules.push({ id: r.id, amount_cents: amount, min_order_cents: min, pending_days: Number(d.pending), window_days: d.window === '' ? null : Number(d.window), max_count: d.max === '' ? null : Number(d.max), is_active: d.active })
    }
    const outLevels = []
    for (const l of levels) {
      const d = levelDrafts[l.key]
      const bonus = parseDollarsToCents(d.bonus)
      if (bonus === null) { setErr(`Check the bonus for ${l.name}.`); return }
      outLevels.push({ key: l.key, name: d.name, min_referrals: Number(d.min), bonus_cents: bonus, sort_order: l.sort_order })
    }
    setBusy(true)
    try {
      await api('/api/admin/ambassadors/rules', { method: 'PUT', json: { rules: outRules, levels: outLevels } })
      setOk('Saved. New rates apply to orders completed from now on; existing commissions keep their amounts.')
      load()
    } catch (e) { setErr((e as Error).message) } finally { setBusy(false) }
  }

  async function addOverride() {
    const base = rules?.find((r) => r.rule_type === newOverride.rule_type && !r.campaign_id)
    if (!base || !newOverride.campaign_id) return
    setBusy(true); setErr('')
    try {
      await api('/api/admin/ambassadors/rules', { method: 'PUT', json: { rules: [{ ...base, id: undefined, campaign_id: newOverride.campaign_id }] } })
      setOk('Campaign override added — edit its values below.')
      load()
    } catch (e) { setErr((e as Error).message) } finally { setBusy(false) }
  }

  if (!rules) return err ? <Notice kind="error">{err}</Notice> : <Empty>Loading…</Empty>
  const set = (id: string, k: keyof Draft, v: string | boolean) => setDrafts((x) => ({ ...x, [id]: { ...x[id], [k]: v } }))
  const ordered = [...rules].sort((a, b) => Object.keys(RULE_INFO).indexOf(a.rule_type) - Object.keys(RULE_INFO).indexOf(b.rule_type) || (a.campaign_id ? 1 : 0) - (b.campaign_id ? 1 : 0))

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      {err && <Notice kind="error">{err}</Notice>}
      {ok && <Notice kind="ok">{ok}</Notice>}
      {!canEdit && <Notice kind="error">Only an admin or general manager can change rates. You can view them.</Notice>}

      <section style={{ ...card, overflowX: 'auto' }}>
        <h2 style={{ fontSize: 16, margin: '0 0 4px' }}>Commission rules</h2>
        <p style={{ fontSize: 13, color: '#6B7280', margin: '0 0 10px' }}>
          Order value = food subtotal minus promo discount minus refunds (fees and tips never count). Pending days hold a commission before it can be paid, so refunds can reverse it first.
        </p>
        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead><tr>
            <th style={th}>Rule</th><th style={th}>Amount ($)</th><th style={th}>Min order ($)</th><th style={th}>Pending days</th>
            <th style={th}>Window (days)</th><th style={th}>Cap</th><th style={th}>Active</th>
          </tr></thead>
          <tbody>
            {ordered.map((r) => {
              const info = RULE_INFO[r.rule_type] ?? { label: r.rule_type, hasMin: true }
              const d = drafts[r.id]
              if (!d) return null
              return (
                <tr key={r.id}>
                  <td style={td}><strong>{info.label}</strong>{r.campaign && <div style={{ fontSize: 12, color: '#4F46E5' }}>Campaign override: {r.campaign.name}</div>}</td>
                  <td style={td}>{r.rule_type === 'level_bonus' ? '—' : <input disabled={!canEdit} value={d.amount} onChange={(e) => set(r.id, 'amount', e.target.value)} style={{ ...inputStyle, width: 80 }} inputMode="decimal" />}</td>
                  <td style={td}>{info.hasMin ? <input disabled={!canEdit} value={d.min} onChange={(e) => set(r.id, 'min', e.target.value)} style={{ ...inputStyle, width: 80 }} inputMode="decimal" /> : '—'}</td>
                  <td style={td}><input disabled={!canEdit} value={d.pending} onChange={(e) => set(r.id, 'pending', e.target.value)} style={{ ...inputStyle, width: 60 }} inputMode="numeric" /></td>
                  <td style={td}>{info.window ? <input disabled={!canEdit} value={d.window} onChange={(e) => set(r.id, 'window', e.target.value)} placeholder="none" title={info.window} style={{ ...inputStyle, width: 70 }} inputMode="numeric" /> : '—'}</td>
                  <td style={td}>{info.count ? <input disabled={!canEdit} value={d.max} onChange={(e) => set(r.id, 'max', e.target.value)} placeholder="none" title={info.count} style={{ ...inputStyle, width: 60 }} inputMode="numeric" /> : '—'}</td>
                  <td style={td}><input type="checkbox" disabled={!canEdit} checked={d.active} onChange={(e) => set(r.id, 'active', e.target.checked)} aria-label="Active" /></td>
                </tr>
              )
            })}
          </tbody>
        </table>
        {canEdit && campaigns.length > 0 && (
          <div style={{ display: 'flex', gap: 6, marginTop: 12, alignItems: 'center', flexWrap: 'wrap', fontSize: 13 }}>
            Add a campaign-specific rate:
            <select value={newOverride.rule_type} onChange={(e) => setNewOverride((o) => ({ ...o, rule_type: e.target.value }))} style={inputStyle}>
              {['first_order', 'repeat_order', 'merchant_active', 'merchant_pos_paid'].map((k) => <option key={k} value={k}>{RULE_INFO[k].label}</option>)}
            </select>
            <select value={newOverride.campaign_id} onChange={(e) => setNewOverride((o) => ({ ...o, campaign_id: e.target.value }))} style={inputStyle}>
              <option value="">Campaign…</option>
              {campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
            <button type="button" disabled={busy || !newOverride.campaign_id} onClick={addOverride} style={btn('ghost', busy || !newOverride.campaign_id)}>Add</button>
          </div>
        )}
      </section>

      <section style={card}>
        <h2 style={{ fontSize: 16, margin: '0 0 4px' }}>Levels</h2>
        <p style={{ fontSize: 13, color: '#6B7280', margin: '0 0 10px' }}>
          Set by qualifying referrals (first-order commissions) in the calendar month, US Central. A level’s bonus is paid once per ambassador per month when they reach it; bonuses are not taken back if later refunds drop them below the threshold.
        </p>
        <table style={{ borderCollapse: 'collapse' }}>
          <thead><tr><th style={th}>Level</th><th style={th}>From (referrals / month)</th><th style={th}>Bonus ($)</th></tr></thead>
          <tbody>
            {levels.map((l) => {
              const d = levelDrafts[l.key]
              if (!d) return null
              return (
                <tr key={l.key}>
                  <td style={td}><input disabled={!canEdit} value={d.name} onChange={(e) => setLevelDrafts((x) => ({ ...x, [l.key]: { ...d, name: e.target.value } }))} style={{ ...inputStyle, width: 120 }} /></td>
                  <td style={td}><input disabled={!canEdit} value={d.min} onChange={(e) => setLevelDrafts((x) => ({ ...x, [l.key]: { ...d, min: e.target.value } }))} style={{ ...inputStyle, width: 80 }} inputMode="numeric" /></td>
                  <td style={td}><input disabled={!canEdit} value={d.bonus} onChange={(e) => setLevelDrafts((x) => ({ ...x, [l.key]: { ...d, bonus: e.target.value } }))} style={{ ...inputStyle, width: 90 }} inputMode="decimal" /></td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </section>

      {canEdit && <div><button type="button" disabled={busy} onClick={save} style={btn('primary', busy)}>{busy ? 'Saving…' : 'Save rules and levels'}</button></div>}

      <ProgramSettings canEdit={canEdit} />
    </div>
  )
}

type SettingDef = { label: string; kind: 'cents' | 'int' | 'bool'; def: number | boolean; min?: number; max?: number }

/** Program-wide knobs stored in dd_platform_settings. */
function ProgramSettings({ canEdit }: { canEdit: boolean }) {
  const [defs, setDefs] = useState<Record<string, SettingDef> | null>(null)
  const [vals, setVals] = useState<Record<string, string | boolean>>({})
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    api<{ settings: Record<string, SettingDef>; values: Record<string, number | boolean> }>('/api/admin/ambassadors/settings')
      .then((d) => {
        setDefs(d.settings)
        setVals(Object.fromEntries(Object.entries(d.values).map(([k, v]) =>
          [k, typeof v === 'boolean' ? v : d.settings[k]?.kind === 'cents' ? (v / 100).toFixed(2) : String(v)])))
      })
      .catch((e) => setMsg({ kind: 'error', text: e.message }))
  }, [])

  async function save() {
    if (!defs) return
    const values: Record<string, number | boolean> = {}
    for (const [k, d] of Object.entries(defs)) {
      const v = vals[k]
      if (d.kind === 'bool') { values[k] = v === true; continue }
      const n = d.kind === 'cents' ? parseDollarsToCents(String(v)) : Number(v)
      if (n == null || !Number.isInteger(n)) { setMsg({ kind: 'error', text: `${d.label}: enter a number.` }); return }
      values[k] = n
    }
    setBusy(true); setMsg(null)
    try { await api('/api/admin/ambassadors/settings', { method: 'PUT', json: { values } }); setMsg({ kind: 'ok', text: 'Program settings saved.' }) }
    catch (e) { setMsg({ kind: 'error', text: (e as Error).message }) }
    setBusy(false)
  }

  return (
    <section style={card}>
      <h2 style={{ fontSize: 16, margin: '0 0 10px' }}>Program settings</h2>
      {msg && <Notice kind={msg.kind}>{msg.text}</Notice>}
      {!defs ? <Empty>Loading…</Empty> : (
        <div style={{ display: 'grid', gap: 10, maxWidth: 560 }}>
          {Object.entries(defs).map(([k, d]) => (
            <label key={k} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, fontSize: 13 }}>
              <span>{d.label}</span>
              {d.kind === 'bool'
                ? <input type="checkbox" checked={vals[k] === true} disabled={!canEdit} onChange={(e) => setVals({ ...vals, [k]: e.target.checked })} />
                : <span>{d.kind === 'cents' && '$ '}<input value={String(vals[k] ?? '')} disabled={!canEdit} inputMode="decimal"
                    onChange={(e) => setVals({ ...vals, [k]: e.target.value })} style={{ ...inputStyle, width: 90, textAlign: 'right' }} /></span>}
            </label>
          ))}
          {canEdit && <div><button type="button" disabled={busy} onClick={save} style={btn('primary', busy)}>{busy ? 'Saving…' : 'Save settings'}</button></div>}
        </div>
      )}
    </section>
  )
}
