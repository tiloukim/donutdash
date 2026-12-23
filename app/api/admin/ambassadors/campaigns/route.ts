import { NextRequest, NextResponse } from 'next/server'
import { safeNextPath } from '@/lib/ambassador/core'
import { ambassadorAdmin } from '@/lib/ambassador/server'

export const dynamic = 'force-dynamic'

interface Material { title: string; url: string; kind: string }

function materials(raw: unknown): Material[] | null {
  if (raw === undefined) return []
  if (!Array.isArray(raw)) return null
  const out: Material[] = []
  for (const m of raw.slice(0, 20)) {
    const title = String((m as Material)?.title ?? '').trim().slice(0, 120)
    const url = String((m as Material)?.url ?? '').trim().slice(0, 500)
    const kind = ['image', 'pdf', 'video', 'text', 'link'].includes(String((m as Material)?.kind)) ? String((m as Material).kind) : 'link'
    if (!title || !url) continue
    if (!/^https:\/\//i.test(url) && safeNextPath(url, '') === '') return null
    out.push({ title, url, kind })
  }
  return out
}

function campaignFields(b: Record<string, unknown>) {
  const name = String(b.name ?? '').trim().slice(0, 120)
  const slug = String(b.slug ?? name).toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 63)
  const destination_path = safeNextPath(b.destination_path, '/')
  const mats = materials(b.materials)
  const starts_at = b.starts_at ? new Date(String(b.starts_at)) : null
  const ends_at = b.ends_at ? new Date(String(b.ends_at)) : null
  if (!name || !slug || mats === null) return null
  if ((starts_at && isNaN(starts_at.getTime())) || (ends_at && isNaN(ends_at.getTime()))) return null
  return {
    name, slug, destination_path, materials: mats,
    description: String(b.description ?? '').trim().slice(0, 2000) || null,
    starts_at: starts_at?.toISOString() ?? null,
    ends_at: ends_at?.toISOString() ?? null,
    is_active: b.is_active !== false,
  }
}

export async function GET() {
  const ctx = await ambassadorAdmin()
  if (!ctx) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  const { data } = await ctx.svc.from('dd_ambassador_campaigns').select('*').order('created_at', { ascending: false })
  return NextResponse.json({ campaigns: data ?? [] })
}

/** POST — create a campaign. */
export async function POST(req: NextRequest) {
  const ctx = await ambassadorAdmin()
  if (!ctx) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  let body: Record<string, unknown>
  try { body = await req.json() } catch { return NextResponse.json({ error: 'Invalid request' }, { status: 400 }) }
  const f = campaignFields(body)
  if (!f) return NextResponse.json({ error: 'Check the name, dates, landing page and material links (https only).' }, { status: 400 })
  const { data, error } = await ctx.svc.from('dd_ambassador_campaigns').insert({ ...f, created_by: ctx.adminId }).select().single()
  if (error) return NextResponse.json({ error: error.code === '23505' ? 'That slug is taken.' : 'Could not create the campaign.' }, { status: 400 })
  await ctx.svc.rpc('dd_amb_audit', { p_actor: ctx.adminId, p_ambassador: null, p_action: 'campaign_created', p_details: { campaign_id: data.id, name: f.name } })
  return NextResponse.json({ ok: true, campaign: data })
}

/** PATCH { id, ...fields } — update a campaign. */
export async function PATCH(req: NextRequest) {
  const ctx = await ambassadorAdmin()
  if (!ctx) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  let body: Record<string, unknown>
  try { body = await req.json() } catch { return NextResponse.json({ error: 'Invalid request' }, { status: 400 }) }
  const f = campaignFields(body)
  if (!f || typeof body.id !== 'string') return NextResponse.json({ error: 'Check the campaign fields.' }, { status: 400 })
  const { error } = await ctx.svc.from('dd_ambassador_campaigns').update({ ...f, updated_at: new Date().toISOString() }).eq('id', body.id)
  if (error) return NextResponse.json({ error: error.code === '23505' ? 'That slug is taken.' : 'Could not save the campaign.' }, { status: 400 })
  await ctx.svc.rpc('dd_amb_audit', { p_actor: ctx.adminId, p_ambassador: null, p_action: 'campaign_updated', p_details: { campaign_id: body.id, is_active: f.is_active } })
  return NextResponse.json({ ok: true })
}
