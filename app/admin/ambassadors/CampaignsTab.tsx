'use client'

import { useCallback, useEffect, useState } from 'react'
import { api, btn, card, inputStyle, when, Pill, Empty, Notice } from './shared'

interface Material { title: string; url: string; kind: string }
interface Campaign { id: string; name: string; slug: string; description: string | null; destination_path: string; materials: Material[]; starts_at: string | null; ends_at: string | null; is_active: boolean; created_at: string }

// YYYY-MM-DD of a timestamp in the admin's own timezone. Slicing the UTC
// string read 11:59pm Central as the next day, so each save moved the end.
const localYmd = (iso: string | null) => {
  if (!iso) return ''
  const d = new Date(iso)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
const blank = { id: '', name: '', slug: '', description: '', destination_path: '/', starts_at: '', ends_at: '', is_active: true, materials: '' }
type Form = typeof blank

function toForm(c: Campaign): Form {
  return {
    id: c.id, name: c.name, slug: c.slug, description: c.description ?? '', destination_path: c.destination_path,
    starts_at: localYmd(c.starts_at), ends_at: localYmd(c.ends_at), is_active: c.is_active,
    materials: (c.materials ?? []).map((m) => `${m.title} | ${m.url} | ${m.kind}`).join('\n'),
  }
}

export default function CampaignsTab() {
  const [list, setList] = useState<Campaign[] | null>(null)
  const [form, setForm] = useState<Form | null>(null)
  const [err, setErr] = useState('')
  const [ok, setOk] = useState('')
  const [busy, setBusy] = useState(false)

  const load = useCallback(() => {
    api<{ campaigns: Campaign[] }>('/api/admin/ambassadors/campaigns').then((d) => setList(d.campaigns)).catch((e) => setErr(e.message))
  }, [])
  useEffect(() => { load() }, [load])

  async function save() {
    if (!form) return
    setBusy(true); setErr(''); setOk('')
    const materials = form.materials.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
      const [title, url, kind] = l.split('|').map((x) => x.trim())
      return { title, url, kind: kind || 'link' }
    })
    const json = {
      ...form, materials,
      // The admin's own local midnight (DST-aware), not a fixed -06:00.
      starts_at: form.starts_at ? new Date(`${form.starts_at}T00:00:00`).toISOString() : null,
      ends_at: form.ends_at ? new Date(`${form.ends_at}T23:59:59.999`).toISOString() : null,
    }
    try {
      await api('/api/admin/ambassadors/campaigns', { method: form.id ? 'PATCH' : 'POST', json })
      setOk(form.id ? 'Campaign saved.' : 'Campaign created. Give ambassadors a campaign code from their detail panel, or add a campaign rate in Commission rules.')
      setForm(null); load()
    } catch (e) { setErr((e as Error).message) } finally { setBusy(false) }
  }

  const field = (k: keyof Form, label: string, props: Record<string, unknown> = {}) => (
    <label style={{ display: 'block', fontSize: 13 }}>
      <span style={{ display: 'block', fontWeight: 700, marginBottom: 4 }}>{label}</span>
      <input value={String(form?.[k] ?? '')} onChange={(e) => setForm((f) => f && ({ ...f, [k]: e.target.value }))} style={{ ...inputStyle, width: '100%' }} {...props} />
    </label>
  )

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      {err && <Notice kind="error">{err}</Notice>}
      {ok && <Notice kind="ok">{ok}</Notice>}

      {form ? (
        <section style={card}>
          <h2 style={{ fontSize: 16, margin: '0 0 12px' }}>{form.id ? 'Edit campaign' : 'New campaign'}</h2>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
            {field('name', 'Name', { maxLength: 120 })}
            {field('slug', 'Slug (letters, digits, dashes)', { maxLength: 63, placeholder: 'from the name' })}
            {field('destination_path', 'Landing page (path on donutdash.app)', { placeholder: '/shops' })}
            {field('starts_at', 'Starts', { type: 'date' })}
            {field('ends_at', 'Ends', { type: 'date' })}
          </div>
          <label style={{ display: 'block', fontSize: 13, marginTop: 12 }}>
            <span style={{ display: 'block', fontWeight: 700, marginBottom: 4 }}>Description (shown to ambassadors)</span>
            <textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} rows={2} maxLength={2000} style={{ ...inputStyle, width: '100%' }} />
          </label>
          <label style={{ display: 'block', fontSize: 13, marginTop: 12 }}>
            <span style={{ display: 'block', fontWeight: 700, marginBottom: 4 }}>Marketing materials — one per line: Title | https://link | image/pdf/video/text/link</span>
            <textarea value={form.materials} onChange={(e) => setForm({ ...form, materials: e.target.value })} rows={4} style={{ ...inputStyle, width: '100%', fontFamily: 'monospace' }} placeholder="Holiday flyer | https://…/flyer.pdf | pdf" />
          </label>
          <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13, marginTop: 12 }}>
            <input type="checkbox" checked={form.is_active} onChange={(e) => setForm({ ...form, is_active: e.target.checked })} /> Active
          </label>
          <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
            <button type="button" disabled={busy || !form.name.trim()} onClick={save} style={btn('primary', busy || !form.name.trim())}>{busy ? 'Saving…' : 'Save'}</button>
            <button type="button" onClick={() => setForm(null)} style={btn('ghost')}>Cancel</button>
          </div>
        </section>
      ) : (
        <div><button type="button" onClick={() => setForm({ ...blank })} style={btn('primary')}>New campaign</button></div>
      )}

      <section style={card}>
        {!list ? <Empty>Loading…</Empty> : list.length === 0 ? <Empty>No campaigns yet. Campaigns give ambassadors materials, a landing page and, optionally, special rates.</Empty> : (
          <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
            {list.map((c) => (
              <li key={c.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, padding: '10px 0', borderTop: '1px solid #F3F4F6', flexWrap: 'wrap' }}>
                <div>
                  <strong>{c.name}</strong> <Pill status={c.is_active ? 'approved' : 'cancelled'} label={c.is_active ? 'active' : 'off'} />
                  <div style={{ fontSize: 12, color: '#6B7280' }}>
                    /{c.slug} → {c.destination_path} · {c.starts_at ? when(c.starts_at) : 'no start'} – {c.ends_at ? when(c.ends_at) : 'no end'} · {c.materials?.length ?? 0} materials
                  </div>
                </div>
                <button type="button" onClick={() => setForm(toForm(c))} style={btn('ghost')}>Edit</button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}
