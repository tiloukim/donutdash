import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { isAdmin } from '@/lib/admin-auth'
import { hotWalletBalances, solscanTx } from '@/lib/akc-chain'
import { withdrawalErrorMessage } from '@/lib/akc-wallet'

export const dynamic = 'force-dynamic'

/**
 * AKC withdrawals admin: the queue, the kill switch and limits, the invite
 * list, and the hot wallet's balances. Owner (admin role) only — managers do
 * not get this page, because every action here moves money.
 */
async function adminCtx() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return null
  const svc = createServiceClient()
  const { data: me } = await svc.from('dd_users').select('id, role').eq('auth_id', user.id).maybeSingle()
  if (!me || !isAdmin(me.role)) return null
  return { svc, adminId: me.id as string }
}

export async function GET() {
  const ctx = await adminCtx()
  if (!ctx) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  const { svc } = ctx
  const since = new Date(Date.now() - 24 * 3600_000).toISOString()

  const [{ data: settings }, { data: queue }, { data: recent }, { data: invites }, hot] = await Promise.all([
    svc.from('dd_akc_settings').select('*').eq('id', true).maybeSingle(),
    svc.from('dd_akc_withdrawals')
      .select('id, customer_id, address, amount, status, attempts, error, created_at, customer:dd_users!customer_id(name, phone)')
      .in('status', ['requested', 'approved', 'signing', 'sent'])
      .order('created_at'),
    svc.from('dd_akc_withdrawals')
      .select('id, amount, address, status, signature, error, created_at, confirmed_at, customer:dd_users!customer_id(name)')
      .in('status', ['confirmed', 'rejected', 'failed'])
      .order('updated_at', { ascending: false })
      .limit(30),
    svc.from('dd_akc_withdraw_invites').select('customer_id, added_at, customer:dd_users!customer_id(name, phone)'),
    hotWalletBalances(),
  ])
  const { data: today } = await svc.from('dd_akc_withdrawals')
    .select('amount').gte('created_at', since).not('status', 'in', '(rejected,failed)')

  return NextResponse.json({
    settings,
    queue: queue ?? [],
    recent: (recent ?? []).map((r) => ({ ...r, solscan: r.signature ? solscanTx(r.signature) : null })),
    invites: invites ?? [],
    hot_wallet: hot,
    today_total: (today ?? []).reduce((n, r) => n + Number(r.amount), 0),
  })
}

const SETTING_KEYS = [
  'withdrawals_enabled', 'invite_only', 'min_amount', 'daily_cap_per_user', 'daily_cap_global',
  'hold_days', 'min_account_age_days', 'min_completed_orders', 'auto_approve_below',
  'wallet_change_cooldown_hours', 'max_attempts', 'shop_earn_per_order',
] as const

export async function POST(req: NextRequest) {
  const ctx = await adminCtx()
  if (!ctx) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  const { svc, adminId } = ctx
  const body = await req.json().catch(() => ({}))
  const action = String(body?.action ?? '')

  if (action === 'approve' || action === 'reject') {
    const id = String(body?.id ?? '')
    const { data, error } = action === 'approve'
      ? await svc.rpc('dd_akc_approve_withdrawal', { p_id: id, p_admin: adminId })
      : await svc.rpc('dd_akc_reject_withdrawal', { p_id: id, p_admin: adminId, p_reason: String(body?.reason || 'declined') })
    if (error) {
      const m = withdrawalErrorMessage(error.message)
      return NextResponse.json({ error: m.error }, { status: m.status })
    }
    return NextResponse.json({ withdrawal: data })
  }

  if (action === 'settings') {
    const patch: Record<string, unknown> = {}
    for (const k of SETTING_KEYS) {
      if (body?.settings?.[k] === undefined) continue
      const v = body.settings[k]
      if (typeof v === 'boolean') patch[k] = v
      else if (Number.isFinite(Number(v)) && Number(v) >= 0) patch[k] = Math.floor(Number(v))
      else return NextResponse.json({ error: `Bad value for ${k}` }, { status: 400 })
    }
    if (!Object.keys(patch).length) return NextResponse.json({ error: 'Nothing to change' }, { status: 400 })
    const { data, error } = await svc.from('dd_akc_settings')
      .update({ ...patch, updated_at: new Date().toISOString(), updated_by: adminId })
      .eq('id', true).select().single()
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    await svc.from('dd_akc_admin_audit').insert({ actor_id: adminId, action: 'settings', detail: patch })
    return NextResponse.json({ settings: data })
  }

  if (action === 'invite' || action === 'uninvite') {
    // By phone, the identifier staff actually have for a customer.
    const phone = String(body?.phone ?? '').replace(/\D/g, '').slice(-10)
    // Any live account with that phone, the customer one first: the owner's own
    // accounts (admin role) must be invitable for the owner-only test stage.
    const { data: matches } = await svc.from('dd_users').select('id, role')
      .eq('phone_normalized', phone).is('merged_into', null)
    const u = (matches ?? []).sort((a, b) => Number(b.role === 'customer') - Number(a.role === 'customer'))[0]
    if (!u) return NextResponse.json({ error: 'No account with that phone number.' }, { status: 404 })
    const { error } = action === 'invite'
      ? await svc.from('dd_akc_withdraw_invites').upsert({ customer_id: u.id, added_by: adminId })
      : await svc.from('dd_akc_withdraw_invites').delete().eq('customer_id', u.id)
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    await svc.from('dd_akc_admin_audit').insert({ actor_id: adminId, action, target_id: u.id })
    return NextResponse.json({ ok: true })
  }

  return NextResponse.json({ error: 'Unknown action' }, { status: 400 })
}
