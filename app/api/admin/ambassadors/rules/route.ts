import { NextRequest, NextResponse } from 'next/server'
import { ambassadorAdmin } from '@/lib/ambassador/server'

export const dynamic = 'force-dynamic'

const RULE_TYPES = ['first_order', 'repeat_order', 'merchant_active', 'merchant_pos_paid', 'level_bonus'] as const

function int(v: unknown, min: number, max: number): number | null {
  const n = Number(v)
  return Number.isInteger(n) && n >= min && n <= max ? n : null
}
function optInt(v: unknown, min: number, max: number): number | null | undefined {
  if (v === null || v === '' || v === undefined) return null
  const n = int(v, min, max)
  return n === null ? undefined : n
}

/** GET — every rule (global and campaign overrides) and the levels. */
export async function GET() {
  const ctx = await ambassadorAdmin()
  if (!ctx) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  const [rules, levels] = await Promise.all([
    ctx.svc.from('dd_commission_rules').select('*, campaign:dd_ambassador_campaigns(name)').order('rule_type'),
    ctx.svc.from('dd_ambassador_levels').select('*').order('min_referrals'),
  ])
  return NextResponse.json({ rules: rules.data ?? [], levels: levels.data ?? [], access: ctx.access })
}

/**
 * PUT { rules?: [...], levels?: [...] } — admin or general manager.
 * A rule with an id is updated; one without an id but with campaign_id
 * creates that campaign's override. Amounts are integer cents.
 */
export async function PUT(req: NextRequest) {
  const ctx = await ambassadorAdmin()
  if (!ctx) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  if (!ctx.access.money) return NextResponse.json({ error: 'Only an admin or general manager can change commission rules.' }, { status: 403 })
  let body: { rules?: Record<string, unknown>[]; levels?: Record<string, unknown>[] }
  try { body = await req.json() } catch { return NextResponse.json({ error: 'Invalid request' }, { status: 400 }) }
  const { svc, adminId } = ctx
  const changes: Record<string, unknown>[] = []

  for (const r of (body.rules ?? []).slice(0, 50)) {
    const fields = {
      amount_cents: int(r.amount_cents, 0, 1_000_000),
      min_order_cents: int(r.min_order_cents, 0, 10_000_000),
      pending_days: int(r.pending_days, 0, 365),
      window_days: optInt(r.window_days, 1, 3650),
      max_count: optInt(r.max_count, 0, 100_000),
      is_active: r.is_active !== false,
    }
    if (fields.amount_cents === null || fields.min_order_cents === null || fields.pending_days === null
        || fields.window_days === undefined || fields.max_count === undefined) {
      return NextResponse.json({ error: 'Rule values out of range.' }, { status: 400 })
    }
    const row = { ...fields, updated_by: adminId, updated_at: new Date().toISOString() }
    if (typeof r.id === 'string' && r.id) {
      const { error } = await svc.from('dd_commission_rules').update(row).eq('id', r.id)
      if (error) return NextResponse.json({ error: 'Could not save a rule.' }, { status: 500 })
      changes.push({ rule_id: r.id, ...fields })
    } else {
      if (!(RULE_TYPES as readonly string[]).includes(String(r.rule_type)) || typeof r.campaign_id !== 'string') {
        return NextResponse.json({ error: 'A new rule needs a rule type and a campaign.' }, { status: 400 })
      }
      const { error } = await svc.from('dd_commission_rules').insert({ ...row, rule_type: r.rule_type, campaign_id: r.campaign_id })
      if (error) return NextResponse.json({ error: error.code === '23505' ? 'That campaign already has this rule.' : 'Could not add the rule.' }, { status: 400 })
      changes.push({ rule_type: r.rule_type, campaign_id: r.campaign_id, ...fields })
    }
  }

  for (const l of (body.levels ?? []).slice(0, 20)) {
    const key = String(l.key ?? '')
    const min = int(l.min_referrals, 1, 1_000_000)
    const bonus = int(l.bonus_cents, 0, 10_000_000)
    const name = String(l.name ?? '').trim().slice(0, 40)
    if (!/^[a-z0-9_]{1,32}$/.test(key) || min === null || bonus === null || !name) {
      return NextResponse.json({ error: 'Level values out of range.' }, { status: 400 })
    }
    const { error } = await svc.from('dd_ambassador_levels')
      .upsert({ key, name, min_referrals: min, bonus_cents: bonus, sort_order: int(l.sort_order, 0, 100) ?? 0, updated_at: new Date().toISOString() })
    if (error) return NextResponse.json({ error: 'Could not save a level.' }, { status: 500 })
    changes.push({ level: key, min_referrals: min, bonus_cents: bonus })
  }

  if (changes.length) await svc.rpc('dd_amb_audit', { p_actor: adminId, p_ambassador: null, p_action: 'rules_updated', p_details: { changes } })
  return NextResponse.json({ ok: true, changed: changes.length })
}
