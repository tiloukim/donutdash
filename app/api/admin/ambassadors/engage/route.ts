import { NextRequest, NextResponse } from 'next/server'
import { fetchAllRows } from '@/lib/supabase/fetch-all'
import { ambassadorAdmin } from '@/lib/ambassador/server'

export const dynamic = 'force-dynamic'

const METRICS = ['first_orders', 'new_merchants', 'completed_orders'] as const
const isoOrNull = (v: unknown) => {
  if (typeof v !== 'string' || !v) return null
  const d = new Date(v)
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString()
}

/**
 * Challenges (bonuses — admin or general manager) and announcements (anyone
 * with access to the page).
 *   GET                                   both lists
 *   POST  { type: 'challenge', name, description?, metric, target, reward_cents, starts_at?, ends_at? }
 *   POST  { type: 'announcement', title, body, link_url?, send_email? }
 *   PATCH { type, id, is_active }
 */
export async function GET() {
  const ctx = await ambassadorAdmin()
  if (!ctx) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  const [challenges, announcements] = await Promise.all([
    ctx.svc.from('dd_ambassador_challenges').select('*').order('created_at', { ascending: false }).limit(100),
    ctx.svc.from('dd_ambassador_announcements').select('*').order('created_at', { ascending: false }).limit(100),
  ])
  const ids = (challenges.data ?? []).map((c) => c.id)
  const winners: Record<string, number> = {}
  if (ids.length) {
    const data = await fetchAllRows<{ metadata: unknown }>((a, b) => ctx.svc.from('dd_commission_ledger').select('id, metadata')
      .eq('kind', 'challenge_bonus').neq('status', 'reversed').order('id').range(a, b))
    for (const r of data) {
      const cid = String((r.metadata as { challenge_id?: string })?.challenge_id ?? '')
      winners[cid] = (winners[cid] ?? 0) + 1
    }
  }
  return NextResponse.json({
    challenges: (challenges.data ?? []).map((c) => ({ ...c, winners: winners[c.id] ?? 0 })),
    announcements: announcements.data ?? [],
    money: ctx.access.money,
  })
}

export async function POST(req: NextRequest) {
  const ctx = await ambassadorAdmin()
  if (!ctx) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  let b: Record<string, unknown>
  try { b = await req.json() } catch { return NextResponse.json({ error: 'Invalid request' }, { status: 400 }) }

  if (b.type === 'challenge') {
    if (!ctx.access.money) return NextResponse.json({ error: 'Only an admin or general manager can create paid challenges.' }, { status: 403 })
    const name = String(b.name ?? '').trim().slice(0, 120)
    const metric = String(b.metric ?? '')
    const target = Number(b.target)
    const reward = Number(b.reward_cents)
    const starts = isoOrNull(b.starts_at)
    const ends = isoOrNull(b.ends_at)
    if (!name) return NextResponse.json({ error: 'Give the challenge a name.' }, { status: 400 })
    if (!(METRICS as readonly string[]).includes(metric)) return NextResponse.json({ error: 'Choose what counts.' }, { status: 400 })
    if (!Number.isInteger(target) || target < 1 || target > 100000) return NextResponse.json({ error: 'Target must be 1 or more.' }, { status: 400 })
    if (!Number.isInteger(reward) || reward < 1 || reward > 1000000) return NextResponse.json({ error: 'Reward must be between $0.01 and $10,000.' }, { status: 400 })
    if (starts === undefined || ends === undefined) return NextResponse.json({ error: 'Invalid date.' }, { status: 400 })
    if (starts && ends && ends <= starts) return NextResponse.json({ error: 'The end must be after the start.' }, { status: 400 })
    const { data, error } = await ctx.svc.from('dd_ambassador_challenges').insert({
      name, description: String(b.description ?? '').trim().slice(0, 1000) || null, metric, target, reward_cents: reward,
      starts_at: starts, ends_at: ends, created_by: ctx.adminId,
    }).select('*').single()
    if (error) return NextResponse.json({ error: error.message }, { status: 400 })
    await ctx.svc.rpc('dd_amb_audit', { p_actor: ctx.adminId, p_ambassador: null, p_action: 'challenge_created', p_details: { id: data.id, name, metric, target, reward_cents: reward } })
    return NextResponse.json({ ok: true, challenge: data })
  }

  if (b.type === 'announcement') {
    const title = String(b.title ?? '').trim().slice(0, 120)
    const body = String(b.body ?? '').trim().slice(0, 2000)
    const link = String(b.link_url ?? '').trim()
    if (!title || !body) return NextResponse.json({ error: 'Add a title and a message.' }, { status: 400 })
    if (link && !/^https:\/\/\S+$/.test(link) && !/^\/[^/]\S*$/.test(link)) return NextResponse.json({ error: 'Links must start with https:// or /' }, { status: 400 })
    const { data, error } = await ctx.svc.from('dd_ambassador_announcements').insert({
      title, body, link_url: link || null, send_email: b.send_email === true, created_by: ctx.adminId,
    }).select('*').single()
    if (error) return NextResponse.json({ error: error.message }, { status: 400 })
    await ctx.svc.rpc('dd_amb_audit', { p_actor: ctx.adminId, p_ambassador: null, p_action: 'announcement_posted', p_details: { id: data.id, title, email: data.send_email } })
    return NextResponse.json({ ok: true, announcement: data })
  }
  return NextResponse.json({ error: 'Unknown type' }, { status: 400 })
}

export async function PATCH(req: NextRequest) {
  const ctx = await ambassadorAdmin()
  if (!ctx) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  let b: Record<string, unknown>
  try { b = await req.json() } catch { return NextResponse.json({ error: 'Invalid request' }, { status: 400 }) }
  const table = b.type === 'challenge' ? 'dd_ambassador_challenges' : b.type === 'announcement' ? 'dd_ambassador_announcements' : null
  if (!table) return NextResponse.json({ error: 'Unknown type' }, { status: 400 })
  if (b.type === 'challenge' && !ctx.access.money) return NextResponse.json({ error: 'Only an admin or general manager can change challenges.' }, { status: 403 })
  const { error } = await ctx.svc.from(table).update({ is_active: b.is_active === true }).eq('id', String(b.id ?? ''))
  if (error) return NextResponse.json({ error: error.message }, { status: 400 })
  await ctx.svc.rpc('dd_amb_audit', { p_actor: ctx.adminId, p_ambassador: null, p_action: `${b.type}_${b.is_active ? 'enabled' : 'disabled'}`, p_details: { id: b.id } })
  return NextResponse.json({ ok: true })
}
