import { NextRequest, NextResponse } from 'next/server'
import { fetchAllRows } from '@/lib/supabase/fetch-all'
import { normalizeSocialLink, maskName } from '@/lib/ambassador/core'
import { isPayoutMethod } from '@/lib/ambassador/payouts'
import { currentUser } from '@/lib/ambassador/server'
import { AGREEMENT_VERSION } from '@/lib/ambassador/agreement'
import { welcomeOfferForReceipt } from '@/lib/promo'

export const dynamic = 'force-dynamic'

// What an ambassador may see about their own application. Never admin_notes
// or reviewed_by.
const SELF_COLUMNS =
  'id, name, email, phone, city, social_links, motivation, status, status_reason, payout_method, payout_details, agreement_version, agreement_accepted_at, applied_at, reviewed_at, approved_at, notify_email, notify_push, lang, leaderboard_opt_in, invite_message, payout_requested_at, code_changed_at'

const SETTING_DEFAULTS: Record<string, number> = {
  ambassador_min_payout_cents: 2500,
  ambassador_vanity_cooldown_days: 30,
}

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
  const [stats, codes, ledger, payouts, campaigns, levels, rules, w9, welcome,
         series, channels, attributions, challenges, notifications, announcements, settings, rank] = await Promise.all([
    svc.rpc('dd_amb_stats', { p_ambassador: amb.id }),
    svc.from('dd_referral_codes').select('code, is_primary, is_active, campaign_id').eq('ambassador_id', amb.id).order('is_primary', { ascending: false }),
    svc.from('dd_commission_ledger')
      .select('id, kind, amount_cents, status, description, available_at, created_at, reversed_at, payout_id, held')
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
    svc.rpc('dd_amb_series', { p_ambassador: amb.id, p_weeks: 12 }),
    svc.rpc('dd_amb_channels', { p_ambassador: amb.id }),
    svc.from('dd_referral_attributions')
      .select('id, subject_type, attributed_at, first_order_at, channel, customer:dd_users!dd_referral_attributions_customer_id_fkey(name), shop:dd_shops(name, is_active, pos_enabled)')
      .eq('ambassador_id', amb.id).order('attributed_at', { ascending: false }).limit(200),
    svc.from('dd_ambassador_challenges')
      .select('id, name, description, metric, target, reward_cents, starts_at, ends_at')
      .eq('is_active', true).order('created_at', { ascending: false }),
    svc.from('dd_ambassador_notifications')
      .select('id, kind, payload, created_at').eq('ambassador_id', amb.id).order('created_at', { ascending: false }).limit(20),
    svc.from('dd_ambassador_announcements')
      .select('id, title, body, link_url, created_at').eq('is_active', true).order('created_at', { ascending: false }).limit(5),
    svc.from('dd_platform_settings').select('key, value')
      .in('key', [...Object.keys(SETTING_DEFAULTS), 'ambassador_leaderboard_enabled']),
    svc.rpc('dd_amb_my_rank', { p_ambassador: amb.id }),
  ])

  const setting = (k: string) => {
    const v = (settings.data ?? []).find((r) => r.key === k)?.value
    return v && /^\d{1,9}$/.test(v) ? Number(v) : SETTING_DEFAULTS[k]
  }
  const leaderboardEnabled = (settings.data ?? []).find((r) => r.key === 'ambassador_leaderboard_enabled')?.value !== 'false'
  const leaderboard = leaderboardEnabled ? await svc.rpc('dd_amb_leaderboard', { p_limit: 10 }) : { data: [] }

  // Who they referred — first name and initial only, never contact details.
  const earnedBy = new Map<string, { orders: number; cents: number }>()
  // Paged: an active ambassador passes 1,000 ledger entries.
  const attrEarnings = await fetchAllRows<{ attribution_id: string | null; shop_id: string | null; kind: string; amount_cents: number }>((a, b) => svc.from('dd_commission_ledger')
    .select('id, attribution_id, shop_id, kind, amount_cents')
    .eq('ambassador_id', amb.id).neq('status', 'reversed').gt('amount_cents', 0)
    .in('kind', ['first_order', 'repeat_order', 'merchant_active', 'merchant_pos_paid'])
    .order('id').range(a, b))
  for (const e of attrEarnings) {
    const k = e.attribution_id ?? `shop:${e.shop_id}`
    const cur = earnedBy.get(k) ?? { orders: 0, cents: 0 }
    if (e.kind === 'first_order' || e.kind === 'repeat_order') cur.orders++
    cur.cents += Number(e.amount_cents)
    earnedBy.set(k, cur)
  }
  type AttrRow = { id: string; subject_type: string; attributed_at: string; first_order_at: string | null; channel: string | null; customer: { name: string } | null; shop: { name: string; is_active: boolean; pos_enabled: boolean } | null }
  const attrs = (attributions.data ?? []) as unknown as AttrRow[]
  const merchantIds = new Map<string, string>()
  if (attrs.some((a) => a.subject_type === 'merchant')) {
    const m = await fetchAllRows<{ id: string; shop_id: string }>((a, b) => svc.from('dd_referral_attributions').select('id, shop_id').eq('ambassador_id', amb.id).eq('subject_type', 'merchant').order('id').range(a, b))
    for (const r of m) merchantIds.set(r.id, r.shop_id)
  }
  const referrals = attrs.map((a) => {
    const earned = a.subject_type === 'customer' ? earnedBy.get(a.id) : earnedBy.get(`shop:${merchantIds.get(a.id)}`)
    return a.subject_type === 'customer'
      ? { type: 'customer', name: maskName(a.customer?.name), joined_at: a.attributed_at, first_order_at: a.first_order_at, channel: a.channel, orders: earned?.orders ?? 0, earned_cents: earned?.cents ?? 0 }
      : { type: 'merchant', name: a.shop?.name ?? 'Shop', joined_at: a.attributed_at, first_order_at: a.first_order_at, channel: a.channel, active: !!a.shop?.is_active, pos: !!a.shop?.pos_enabled, earned_cents: earned?.cents ?? 0 }
  })

  const now = Date.now()
  const bonusRows = await fetchAllRows<{ metadata: unknown }>((a, b) => svc.from('dd_commission_ledger').select('id, metadata')
    .eq('ambassador_id', amb.id).eq('kind', 'challenge_bonus').neq('status', 'reversed')
    .order('id').range(a, b))
  const completedIds = new Set(bonusRows.map((b) => String((b.metadata as { challenge_id?: string })?.challenge_id ?? '')))
  const liveChallenges = await Promise.all((challenges.data ?? [])
    .filter((c) => (!c.starts_at || new Date(c.starts_at).getTime() <= now + 14 * 86400_000) && (!c.ends_at || new Date(c.ends_at).getTime() > now))
    .map(async (c) => {
      const { data: progress } = await svc.rpc('dd_amb_challenge_progress', { p_ambassador: amb.id, p_challenge: c.id })
      return { ...c, progress: Number(progress ?? 0), completed: completedIds.has(c.id) }
    }))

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
    series: series.data ?? [],
    channels: channels.data ?? [],
    referrals,
    challenges: liveChallenges,
    notifications: notifications.data ?? [],
    announcements: announcements.data ?? [],
    leaderboard: { enabled: leaderboardEnabled, rows: (leaderboard.data ?? []).map((r: { rank: number; ambassador_id: string; display_name: string; referrals: number }) => ({ rank: r.rank, name: r.display_name, referrals: r.referrals, me: r.ambassador_id === amb.id })), my_rank: rank.data ?? null },
    settings: { min_payout_cents: setting('ambassador_min_payout_cents'), vanity_cooldown_days: setting('ambassador_vanity_cooldown_days') },
  })
}

/**
 * PATCH /api/ambassador/me — payout preference, profile links, notification
 * and leaderboard settings, invite message, payout request, leaving the
 * program, accepting a new agreement.
 */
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

  for (const k of ['notify_email', 'notify_push', 'leaderboard_opt_in'] as const) {
    if (k in body) {
      if (typeof body[k] !== 'boolean') return NextResponse.json({ error: 'Invalid setting.' }, { status: 400 })
      update[k] = body[k]
    }
  }
  if ('lang' in body) {
    if (body.lang !== 'en' && body.lang !== 'km') return NextResponse.json({ error: 'Invalid language.' }, { status: 400 })
    update.lang = body.lang
  }
  if ('invite_message' in body) {
    const m = String(body.invite_message ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim()
    if (m.length > 200) return NextResponse.json({ error: 'Keep your message under 200 characters.' }, { status: 400 })
    if (/https?:\/\/|www\./i.test(m)) return NextResponse.json({ error: 'Links are not allowed in your message.' }, { status: 400 })
    update.invite_message = m || null
  }

  const { data: current } = await ctx.svc.from('dd_ambassadors').select('id, status').eq('user_id', ctx.user.id).maybeSingle()
  if (!current) return NextResponse.json({ error: 'No ambassador account.' }, { status: 404 })

  if (body.request_payout === true) {
    if (current.status !== 'approved') return NextResponse.json({ error: 'Only active ambassadors can request a payout.' }, { status: 400 })
    update.payout_requested_at = new Date().toISOString()
  }
  if (body.leave_program === true) {
    if (current.status !== 'approved') return NextResponse.json({ error: 'Your account is not active.' }, { status: 400 })
    const { error: leaveErr } = await ctx.svc.rpc('dd_amb_set_status', {
      p_ambassador: current.id, p_status: 'suspended', p_actor: ctx.user.id, p_reason: 'Left the program (by the ambassador)',
    })
    if (leaveErr) return NextResponse.json({ error: 'Could not update your account.' }, { status: 500 })
  }

  const { data, error } = await ctx.svc.from('dd_ambassadors').update(update).eq('user_id', ctx.user.id).select(SELF_COLUMNS).maybeSingle()
  if (error || !data) return NextResponse.json({ error: 'Could not save.' }, { status: error ? 500 : 404 })
  await ctx.svc.rpc('dd_amb_audit', { p_actor: ctx.user.id, p_ambassador: data.id, p_action: 'profile_updated', p_details: { fields: Object.keys(update).filter((k) => k !== 'updated_at') } })
  return NextResponse.json({ ok: true, application: data })
}
