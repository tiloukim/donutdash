import { NextRequest, NextResponse } from 'next/server'
import { normalizeSocialLink } from '@/lib/ambassador/core'
import { isPayoutMethod } from '@/lib/ambassador/payouts'
import { currentUser } from '@/lib/ambassador/server'
import { AGREEMENT_VERSION } from '@/lib/ambassador/agreement'
import { welcomeOfferForReceipt } from '@/lib/promo'

export const dynamic = 'force-dynamic'

// What an ambassador may see about their own application. Never admin_notes
// or reviewed_by.
const SELF_COLUMNS =
  'id, name, email, phone, city, social_links, motivation, status, status_reason, payout_method, payout_details, agreement_version, agreement_accepted_at, applied_at, reviewed_at, approved_at'

/**
 * GET /api/ambassador/me — the caller's application, and once approved,
 * everything the dashboard shows: codes, stats, earnings, payouts, campaigns.
 * Ledger rows carry no customer details: an ambassador sees that an order
 * earned, not who placed it.
 */
export async function GET(req: NextRequest) {
  const ctx = await currentUser({ allowGuest: true })
  if (!ctx) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (ctx.isGuest) return NextResponse.json({ application: null, guest: true })
  const { svc, user } = ctx

  const { data: amb } = await svc.from('dd_ambassadors').select(SELF_COLUMNS).eq('user_id', user.id).maybeSingle()
  const profile = { name: user.name, email: user.email, phone: user.phone }
  if (!amb) return NextResponse.json({ application: null, profile })
  if (amb.status !== 'approved' && amb.status !== 'suspended') {
    return NextResponse.json({ application: amb, profile })
  }

  await svc.rpc('dd_amb_release_due')
  const [stats, codes, ledger, payouts, campaigns, levels, rules, w9, welcome] = await Promise.all([
    svc.rpc('dd_amb_stats', { p_ambassador: amb.id }),
    svc.from('dd_referral_codes').select('code, is_primary, is_active, campaign_id').eq('ambassador_id', amb.id).order('is_primary', { ascending: false }),
    svc.from('dd_commission_ledger')
      .select('id, kind, amount_cents, status, description, available_at, created_at, reversed_at, payout_id')
      .eq('ambassador_id', amb.id).order('created_at', { ascending: false }).limit(100),
    svc.from('dd_ambassador_payouts')
      .select('id, amount_cents, status, method, reference, created_at, paid_at')
      .eq('ambassador_id', amb.id).neq('status', 'cancelled').order('created_at', { ascending: false }).limit(50),
    svc.from('dd_ambassador_campaigns')
      .select('id, name, slug, description, destination_path, materials, starts_at, ends_at')
      .eq('is_active', true).order('created_at', { ascending: false }),
    svc.from('dd_ambassador_levels').select('key, name, min_referrals, bonus_cents').order('min_referrals'),
    svc.from('dd_commission_rules')
      .select('rule_type, amount_cents, min_order_cents, pending_days, window_days')
      .is('campaign_id', null).eq('is_active', true),
    svc.from('dd_users').select('w9_submitted_at, w9_tax_id').eq('id', user.id).maybeSingle(),
    welcomeOfferForReceipt(svc).catch(() => null),
  ])

  const now = Date.now()
  const liveCampaigns = (campaigns.data ?? []).filter((c) =>
    (!c.starts_at || new Date(c.starts_at).getTime() <= now) && (!c.ends_at || new Date(c.ends_at).getTime() > now))

  return NextResponse.json({
    application: amb,
    profile,
    base_url: process.env.NEXT_PUBLIC_SITE_URL || req.nextUrl.origin,
    stats: stats.data,
    codes: codes.data ?? [],
    ledger: ledger.data ?? [],
    payouts: payouts.data ?? [],
    campaigns: liveCampaigns,
    levels: levels.data ?? [],
    rules: rules.data ?? [],
    agreement: { current_version: AGREEMENT_VERSION, accepted: amb.agreement_version === AGREEMENT_VERSION },
    // Only whether a W-9 is on file — never the tax ID itself.
    w9_on_file: !!(w9.data?.w9_submitted_at && w9.data?.w9_tax_id),
    welcome_offer: welcome?.headline ?? null,
  })
}

/** PATCH /api/ambassador/me — payout preference and profile links. */
export async function PATCH(req: NextRequest) {
  const ctx = await currentUser()
  if (!ctx) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  let body: Record<string, unknown>
  try { body = await req.json() } catch { return NextResponse.json({ error: 'Invalid request' }, { status: 400 }) }

  const update: Record<string, unknown> = { updated_at: new Date().toISOString() }
  if ('accept_agreement' in body) {
    if (body.accept_agreement !== AGREEMENT_VERSION) return NextResponse.json({ error: 'Please accept the current agreement.' }, { status: 400 })
    update.agreement_version = AGREEMENT_VERSION
    update.agreement_accepted_at = new Date().toISOString()
  }
  if ('payout_method' in body) {
    // Stripe Connect is set up by DonutDash, not chosen by the ambassador.
    if (!isPayoutMethod(body.payout_method) || body.payout_method === 'stripe_connect') {
      return NextResponse.json({ error: 'Choose PayPal, Zelle or check.' }, { status: 400 })
    }
    update.payout_method = body.payout_method
  }
  if ('payout_details' in body) {
    const d = String(body.payout_details ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim()
    if (d.length > 200) return NextResponse.json({ error: 'Payout details are too long.' }, { status: 400 })
    update.payout_details = d || null
  }
  if ('social_links' in body) {
    const raw = Array.isArray(body.social_links) ? body.social_links.slice(0, 5) : []
    const links = raw.map((l) => normalizeSocialLink(String(l ?? ''))).filter(Boolean)
    if (links.length !== raw.filter((l) => String(l ?? '').trim()).length) {
      return NextResponse.json({ error: 'One of the links is not valid.' }, { status: 400 })
    }
    update.social_links = links
  }

  const { data, error } = await ctx.svc.from('dd_ambassadors').update(update).eq('user_id', ctx.user.id).select(SELF_COLUMNS).maybeSingle()
  if (error || !data) return NextResponse.json({ error: 'Could not save.' }, { status: error ? 500 : 404 })
  await ctx.svc.rpc('dd_amb_audit', { p_actor: ctx.user.id, p_ambassador: data.id, p_action: 'profile_updated', p_details: { fields: Object.keys(update).filter((k) => k !== 'updated_at') } })
  return NextResponse.json({ ok: true, application: data })
}
