import { NextRequest, NextResponse } from 'next/server'
import { normalizeCode, isValidCodeFormat } from '@/lib/ambassador/core'
import { ambassadorAdmin, dbMessage } from '@/lib/ambassador/server'

export const dynamic = 'force-dynamic'

const STATUSES = ['pending', 'approved', 'rejected', 'suspended'] as const
const PAGE_SIZE = 50

/** Characters that would break a PostgREST or() filter. */
function searchTerm(raw: string | null): string {
  return (raw ?? '').replace(/[%,()*\\:."']/g, ' ').trim().slice(0, 80)
}

/**
 * GET /api/admin/ambassadors
 *   ?status=pending|approved|rejected|suspended  ?q=name/email/city/code  ?page=0
 *   ?id=<ambassador id>  → one ambassador in detail
 */
export async function GET(req: NextRequest) {
  const ctx = await ambassadorAdmin()
  if (!ctx) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  const { svc } = ctx
  const sp = req.nextUrl.searchParams

  const id = sp.get('id')
  if (id) return detail(svc, id, ctx.access)

  // Shop picker for "attribute a shop": names only, never owner or bank details.
  const shopQ = searchTerm(sp.get('shop_q'))
  if (sp.has('shop_q')) {
    if (shopQ.length < 2) return NextResponse.json({ shops: [] })
    const { data } = await svc.from('dd_shops').select('id, name, city, is_active, pos_enabled').ilike('name', `%${shopQ}%`).order('name').limit(10)
    return NextResponse.json({ shops: data ?? [] })
  }

  const status = sp.get('status')
  const q = searchTerm(sp.get('q'))
  const page = Math.max(0, Number(sp.get('page')) || 0)

  let query = svc
    .from('dd_ambassadors')
    .select('id, name, email, phone, city, status, applied_at, approved_at, social_links, territory, tags, payout_requested_at, codes:dd_referral_codes(code, is_primary)', { count: 'exact' })
    .order('applied_at', { ascending: false })
    .range(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE - 1)
  if (status && (STATUSES as readonly string[]).includes(status)) query = query.eq('status', status)
  if (q) {
    const { data: byCode } = await svc.from('dd_referral_codes').select('ambassador_id').ilike('code', `%${normalizeCode(q)}%`).limit(50)
    const ids = (byCode ?? []).map((r) => r.ambassador_id)
    const ors = [`name.ilike.%${q}%`, `email.ilike.%${q}%`, `city.ilike.%${q}%`, `territory.ilike.%${q}%`]
    if (ids.length) ors.push(`id.in.(${ids.join(',')})`)
    query = query.or(ors.join(','))
  }
  const { data: rows, count, error } = await query
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  const stats = await Promise.all((rows ?? []).map((r) =>
    r.status === 'approved' || r.status === 'suspended'
      ? svc.rpc('dd_amb_stats', { p_ambassador: r.id }).then((x) => x.data)
      : Promise.resolve(null)))

  const counts: Record<string, number> = {}
  await Promise.all(STATUSES.map(async (s) => {
    const { count: c } = await svc.from('dd_ambassadors').select('id', { count: 'exact', head: true }).eq('status', s)
    counts[s] = c ?? 0
  }))

  return NextResponse.json({
    ambassadors: (rows ?? []).map((r, i) => ({ ...r, stats: stats[i] })),
    total: count ?? 0,
    page,
    page_size: PAGE_SIZE,
    counts,
    access: ctx.access,
  })
}

async function detail(svc: NonNullable<Awaited<ReturnType<typeof ambassadorAdmin>>>['svc'], id: string, access: { view: boolean; money: boolean }) {
  const { data: amb } = await svc.from('dd_ambassadors').select('*, user:dd_users!dd_ambassadors_user_id_fkey(email, phone, role, w9_submitted_at)').eq('id', id).maybeSingle()
  if (!amb) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const [stats, codes, merchants, ledger, payouts, audit] = await Promise.all([
    svc.rpc('dd_amb_stats', { p_ambassador: id }),
    svc.from('dd_referral_codes').select('id, code, is_primary, is_active, campaign_id, created_at').eq('ambassador_id', id).order('created_at'),
    svc.from('dd_referral_attributions').select('id, shop_id, attributed_at, source, shop:dd_shops(name, pos_enabled, is_active)').eq('ambassador_id', id).eq('subject_type', 'merchant'),
    svc.from('dd_commission_ledger').select('id, kind, amount_cents, status, description, order_id, shop_id, payout_id, created_at, available_at, reversed_at, reversal_reason, held, risk_flags').eq('ambassador_id', id).order('created_at', { ascending: false }).limit(200),
    svc.from('dd_ambassador_payouts').select('*').eq('ambassador_id', id).order('created_at', { ascending: false }),
    svc.from('dd_ambassador_audit_log').select('id, action, details, created_at, actor:dd_users!dd_ambassador_audit_log_actor_user_id_fkey(name)').eq('ambassador_id', id).order('created_at', { ascending: false }).limit(100),
  ])
  const { count: customers } = await svc.from('dd_referral_attributions').select('id', { count: 'exact', head: true }).eq('ambassador_id', id).eq('subject_type', 'customer')
  return NextResponse.json({
    ambassador: amb,
    stats: stats.data,
    codes: codes.data ?? [],
    merchants: merchants.data ?? [],
    customer_count: customers ?? 0,
    ledger: ledger.data ?? [],
    payouts: payouts.data ?? [],
    audit: audit.data ?? [],
    access,
  })
}

/**
 * PATCH /api/admin/ambassadors  { id, action, ... }
 *   approve | reject | suspend | reinstate   { reason? }
 *   note            { notes }
 *   add_code        { code, campaign_id? }      vanity or campaign code
 *   toggle_code     { code_id, active }
 *   attribute_shop  { shop_id, code? }          money
 *   confirm_pos     { shop_id }                 money
 *   set_code        { code }                    make a custom code primary
 *   meta            { territory?, tags? }       admin-only labels
 *   adjust          { amount_cents, reason, key }  money: bonus (+) or deduction (−)
 *   forfeit         { reason }                  money: reverse everything unpaid
 *   bulk            { ids: [], status, reason? }  approve or reject many applications
 * suspend also accepts { forfeit: true } (money) to reverse unpaid commissions.
 */
export async function PATCH(req: NextRequest) {
  const ctx = await ambassadorAdmin()
  if (!ctx) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  const { svc, adminId, access } = ctx
  let body: Record<string, unknown>
  try { body = await req.json() } catch { return NextResponse.json({ error: 'Invalid request' }, { status: 400 }) }
  const id = String(body.id ?? '')
  const action = String(body.action ?? '')
  const reason = typeof body.reason === 'string' ? body.reason.slice(0, 1000) : null
  const audit = (a: string, details: Record<string, unknown>) =>
    svc.rpc('dd_amb_audit', { p_actor: adminId, p_ambassador: id, p_action: a, p_details: details })

  const statusFor: Record<string, string> = { approve: 'approved', reinstate: 'approved', reject: 'rejected', suspend: 'suspended' }
  if (statusFor[action]) {
    if (action === 'suspend' && body.forfeit === true && !access.money) {
      return NextResponse.json({ error: 'Only an admin or general manager can forfeit earnings.' }, { status: 403 })
    }
    const { data, error } = await svc.rpc('dd_amb_set_status', { p_ambassador: id, p_status: statusFor[action], p_actor: adminId, p_reason: reason })
    if (error) return NextResponse.json({ error: dbMessage(error, 'Could not update status') }, { status: 400 })
    let forfeited = 0
    if (action === 'suspend' && body.forfeit === true) {
      const { data: n, error: fErr } = await svc.rpc('dd_amb_forfeit_unpaid', { p_ambassador: id, p_actor: adminId, p_reason: reason || 'Forfeited on suspension' })
      if (fErr) return NextResponse.json({ error: dbMessage(fErr, 'Suspended, but could not forfeit earnings') }, { status: 500 })
      forfeited = Number(n ?? 0)
    }
    return NextResponse.json({ ok: true, ambassador: data, forfeited })
  }

  if (action === 'bulk') {
    const ids = Array.isArray(body.ids) ? body.ids.map(String).filter((x) => /^[0-9a-f-]{36}$/i.test(x)).slice(0, 100) : []
    const status = body.status === 'approved' || body.status === 'rejected' ? body.status : null
    if (!status || ids.length === 0) return NextResponse.json({ error: 'Choose applications and approve or reject.' }, { status: 400 })
    const results = await Promise.all(ids.map(async (ambId) => {
      const { error } = await svc.rpc('dd_amb_set_status', { p_ambassador: ambId, p_status: status, p_actor: adminId, p_reason: reason })
      return { id: ambId, ok: !error, error: error ? dbMessage(error) : undefined }
    }))
    return NextResponse.json({ ok: true, done: results.filter((r) => r.ok).length, failed: results.filter((r) => !r.ok) })
  }

  if (action === 'set_code') {
    const { data, error } = await svc.rpc('dd_amb_set_vanity_code', { p_ambassador: id, p_code: String(body.code ?? ''), p_actor: adminId, p_is_admin: true })
    if (error) return NextResponse.json({ error: dbMessage(error, 'Could not set code') }, { status: 400 })
    return NextResponse.json({ ok: true, code: (data as { code: string }).code })
  }

  if (action === 'meta') {
    const update: Record<string, unknown> = { updated_at: new Date().toISOString() }
    if ('territory' in body) update.territory = String(body.territory ?? '').trim().slice(0, 120) || null
    if ('tags' in body) {
      const tags = (Array.isArray(body.tags) ? body.tags : String(body.tags ?? '').split(','))
        .map((x) => String(x).trim().toLowerCase().replace(/[^a-z0-9 _-]/g, '').slice(0, 30)).filter(Boolean)
      update.tags = [...new Set(tags)].slice(0, 10)
    }
    const { error } = await svc.from('dd_ambassadors').update(update).eq('id', id)
    if (error) return NextResponse.json({ error: 'Could not save' }, { status: 500 })
    await audit('meta_updated', { territory: update.territory, tags: update.tags })
    return NextResponse.json({ ok: true })
  }

  if (action === 'adjust' || action === 'forfeit') {
    if (!access.money) return NextResponse.json({ error: 'Only an admin or general manager can do this.' }, { status: 403 })
    if (action === 'forfeit') {
      const { data, error } = await svc.rpc('dd_amb_forfeit_unpaid', { p_ambassador: id, p_actor: adminId, p_reason: reason })
      if (error) return NextResponse.json({ error: dbMessage(error) }, { status: 400 })
      return NextResponse.json({ ok: true, forfeited: data })
    }
    const amount = Number(body.amount_cents)
    const key = String(body.key ?? '')
    if (!Number.isInteger(amount) || amount === 0) return NextResponse.json({ error: 'Enter a non-zero amount.' }, { status: 400 })
    if (key.length < 8) return NextResponse.json({ error: 'Missing request key.' }, { status: 400 })
    const { data, error } = await svc.rpc('dd_amb_adjust', { p_ambassador: id, p_actor: adminId, p_amount: amount, p_reason: reason ?? '', p_key: key })
    if (error) return NextResponse.json({ error: dbMessage(error) }, { status: 400 })
    return NextResponse.json({ ok: true, entry: data })
  }

  if (action === 'note') {
    const notes = String(body.notes ?? '').slice(0, 4000)
    const { error } = await svc.from('dd_ambassadors').update({ admin_notes: notes || null, updated_at: new Date().toISOString() }).eq('id', id)
    if (error) return NextResponse.json({ error: 'Could not save notes' }, { status: 500 })
    await audit('notes_updated', {})
    return NextResponse.json({ ok: true })
  }

  if (action === 'add_code') {
    const code = normalizeCode(body.code)
    if (!isValidCodeFormat(code)) return NextResponse.json({ error: 'Codes are 4–20 letters and digits.' }, { status: 400 })
    if (code.startsWith('DRV') || code.startsWith('SHOP')) return NextResponse.json({ error: 'DRV and SHOP prefixes are reserved.' }, { status: 400 })
    const { data: amb } = await svc.from('dd_ambassadors').select('status').eq('id', id).maybeSingle()
    if (amb?.status !== 'approved') return NextResponse.json({ error: 'Approve the ambassador first.' }, { status: 400 })
    // A code must not shadow an existing customer/driver/shop referral code.
    const [{ data: u }, { data: s }] = await Promise.all([
      svc.from('dd_users').select('id').eq('referral_code', code).maybeSingle(),
      svc.from('dd_shops').select('id').eq('referral_code', code).maybeSingle(),
    ])
    if (u || s) return NextResponse.json({ error: 'That code is already used by another referral program.' }, { status: 409 })
    const campaign_id = typeof body.campaign_id === 'string' && body.campaign_id ? body.campaign_id : null
    const { error } = await svc.from('dd_referral_codes').insert({ ambassador_id: id, code, campaign_id })
    if (error) return NextResponse.json({ error: error.code === '23505' ? 'That code is taken.' : 'Could not add code' }, { status: 400 })
    await audit('code_added', { code, campaign_id })
    return NextResponse.json({ ok: true })
  }

  if (action === 'toggle_code') {
    const active = body.active === true
    const { data, error } = await svc.from('dd_referral_codes').update({ is_active: active }).eq('id', String(body.code_id ?? '')).eq('ambassador_id', id).select('code').maybeSingle()
    if (error || !data) return NextResponse.json({ error: 'Code not found' }, { status: 404 })
    await audit(active ? 'code_enabled' : 'code_disabled', { code: data.code })
    return NextResponse.json({ ok: true })
  }

  if (action === 'attribute_shop' || action === 'confirm_pos') {
    if (!access.money) return NextResponse.json({ error: 'Only an admin or general manager can do this.' }, { status: 403 })
    const shopId = String(body.shop_id ?? '')
    if (action === 'confirm_pos') {
      const { data, error } = await svc.rpc('dd_amb_confirm_pos_merchant', { p_shop: shopId, p_actor: adminId })
      if (error) return NextResponse.json({ error: dbMessage(error) }, { status: 400 })
      return NextResponse.json(data, { status: (data as { ok: boolean }).ok ? 200 : 400 })
    }
    let code = normalizeCode(body.code)
    if (!code) {
      const { data: primary } = await svc.from('dd_referral_codes').select('code').eq('ambassador_id', id).eq('is_primary', true).maybeSingle()
      code = primary?.code ?? ''
    }
    const { data, error } = await svc.rpc('dd_amb_attribute_shop', { p_shop: shopId, p_code: code, p_source: 'admin', p_actor: adminId })
    if (error) return NextResponse.json({ error: dbMessage(error) }, { status: 400 })
    return NextResponse.json(data, { status: (data as { ok: boolean }).ok ? 200 : 400 })
  }

  return NextResponse.json({ error: 'Unknown action' }, { status: 400 })
}
