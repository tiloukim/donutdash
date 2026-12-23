import { NextRequest, NextResponse } from 'next/server'
import { ambassadorAdmin } from '@/lib/ambassador/server'

export const dynamic = 'force-dynamic'

// Program settings stored in dd_platform_settings (text values). The
// database reads them through dd_amb_setting_int with the same defaults.
const AMBASSADOR_SETTINGS = {
  ambassador_min_payout_cents:     { label: 'Minimum payout', kind: 'cents', def: 2500, min: 0, max: 100000 },
  ambassador_velocity_limit:       { label: 'Hold for review after this many new customers in 24 hours', kind: 'int', def: 10, min: 1, max: 1000 },
  ambassador_vanity_cooldown_days: { label: 'Days between custom code changes', kind: 'int', def: 30, min: 0, max: 365 },
  ambassador_bonus_pending_days:   { label: 'Pending days for challenge bonuses', kind: 'int', def: 14, min: 0, max: 120 },
  ambassador_leaderboard_enabled:  { label: 'Show the monthly leaderboard to ambassadors', kind: 'bool', def: true },
} as const
type Key = keyof typeof AMBASSADOR_SETTINGS

export async function GET() {
  const ctx = await ambassadorAdmin()
  if (!ctx) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  const { data } = await ctx.svc.from('dd_platform_settings').select('key, value').in('key', Object.keys(AMBASSADOR_SETTINGS))
  const stored = Object.fromEntries((data ?? []).map((r) => [r.key, r.value]))
  const values = Object.fromEntries(Object.entries(AMBASSADOR_SETTINGS).map(([k, d]) => {
    const v = stored[k]
    if (d.kind === 'bool') return [k, v === undefined ? d.def : v !== 'false']
    return [k, v !== undefined && /^\d{1,9}$/.test(v) ? Number(v) : d.def]
  }))
  return NextResponse.json({ settings: AMBASSADOR_SETTINGS, values, access: ctx.access })
}

/** PUT { values: { key: value } } — admin or general manager. */
export async function PUT(req: NextRequest) {
  const ctx = await ambassadorAdmin()
  if (!ctx) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  if (!ctx.access.money) return NextResponse.json({ error: 'Only an admin or general manager can change program settings.' }, { status: 403 })
  let body: { values?: Record<string, unknown> }
  try { body = await req.json() } catch { return NextResponse.json({ error: 'Invalid request' }, { status: 400 }) }
  const rows: { key: string; value: string }[] = []
  for (const [k, raw] of Object.entries(body.values ?? {})) {
    const d = AMBASSADOR_SETTINGS[k as Key]
    if (!d) continue
    if (d.kind === 'bool') { rows.push({ key: k, value: raw === true ? 'true' : 'false' }); continue }
    const n = Number(raw)
    if (!Number.isInteger(n) || n < d.min || n > d.max) return NextResponse.json({ error: `${d.label}: enter a whole number from ${d.min} to ${d.max}.` }, { status: 400 })
    rows.push({ key: k, value: String(n) })
  }
  if (!rows.length) return NextResponse.json({ ok: true })
  const now = new Date().toISOString()
  const { error } = await ctx.svc.from('dd_platform_settings').upsert(rows.map((r) => ({ ...r, updated_at: now })), { onConflict: 'key' })
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  await ctx.svc.rpc('dd_amb_audit', { p_actor: ctx.adminId, p_ambassador: null, p_action: 'settings_updated', p_details: Object.fromEntries(rows.map((r) => [r.key, r.value])) })
  return NextResponse.json({ ok: true })
}
