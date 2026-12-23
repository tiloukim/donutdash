import { NextRequest, NextResponse } from 'next/server'
import { randomUUID } from 'crypto'
import { createServiceClient } from '@/lib/supabase/server'
import { checkRateLimit } from '@/lib/rate-limit'
import { getClientIp } from '@/lib/client-ip'
import { normalizeCode, isValidCodeFormat, normalizeChannel } from '@/lib/ambassador/core'
import { hashIp, REF_COOKIE, REF_PENDING_COOKIE, REF_COOKIE_MAX_AGE, VISITOR_COOKIE, CHANNEL_COOKIE } from '@/lib/ambassador/server'

export const dynamic = 'force-dynamic'

/**
 * GET /api/ambassador/track?code=AMBXXXXX[&for=shop]
 *
 * Where /r/<code> sends ambassador links. Records the click, remembers the
 * code for 30 days (so attribution survives browsing, signup and email
 * confirmation), and redirects to the invite card at /r/<code>?welcome=1 —
 * or, with for=shop, to the shop signup with the code prefilled.
 */
export async function GET(req: NextRequest) {
  const code = normalizeCode(req.nextUrl.searchParams.get('code'))
  const forShop = req.nextUrl.searchParams.get('for') === 'shop'
  const channel = normalizeChannel(req.nextUrl.searchParams.get('s'))
  const home = new URL('/', req.nextUrl.origin)
  if (!isValidCodeFormat(code)) return NextResponse.redirect(home)

  const svc = createServiceClient()
  const { data: row } = await svc
    .from('dd_referral_codes')
    .select('id, ambassador_id, is_active, ambassador:dd_ambassadors(status)')
    .eq('code', code)
    .maybeSingle()

  const amb = row?.ambassador as unknown as { status: string } | null
  if (!row || !row.is_active || amb?.status !== 'approved') return NextResponse.redirect(home)

  // Customers see the invite card (who invited them + the welcome offer),
  // which links on to the campaign's landing page. Shop owners go straight
  // to shop signup with the code prefilled.
  const dest = forShop
    ? `/shop?ref=${encodeURIComponent(code)}`
    : `/r/${encodeURIComponent(code)}?welcome=1`
  const res = NextResponse.redirect(new URL(dest, req.nextUrl.origin))

  const visitor = req.cookies.get(VISITOR_COOKIE)?.value || randomUUID()
  const ip = getClientIp(req.headers)

  // Count the click, unless this visitor is hammering the link (a refresh
  // loop should not inflate anyone's numbers). The redirect happens anyway.
  const { allowed } = await checkRateLimit(`amb-click:${code}:${ip}`, 20, 3600_000)
  if (allowed) {
    await svc.from('dd_referral_events').insert({
      ambassador_id: row.ambassador_id,
      code_id: row.id,
      event_type: 'click',
      visitor_id: visitor.slice(0, 64),
      ip_hash: hashIp(ip),
      user_agent: (req.headers.get('user-agent') || '').slice(0, 400) || null,
      referrer: (req.headers.get('referer') || '').slice(0, 400) || null,
      channel,
      metadata: forShop ? { for: 'shop' } : {},
    }).then(({ error }) => { if (error) console.error('[ambassador] click insert failed', error.message) })
  }

  const secure = req.nextUrl.protocol === 'https:'
  res.cookies.set(VISITOR_COOKIE, visitor, { path: '/', maxAge: 365 * 24 * 3600, httpOnly: true, sameSite: 'lax', secure })
  if (!forShop) {
    res.cookies.set(REF_COOKIE, code, { path: '/', maxAge: REF_COOKIE_MAX_AGE, httpOnly: true, sameSite: 'lax', secure })
    res.cookies.set(REF_PENDING_COOKIE, '1', { path: '/', maxAge: REF_COOKIE_MAX_AGE, httpOnly: false, sameSite: 'lax', secure })
    if (channel) res.cookies.set(CHANNEL_COOKIE, channel, { path: '/', maxAge: REF_COOKIE_MAX_AGE, httpOnly: true, sameSite: 'lax', secure })
    else res.cookies.set(CHANNEL_COOKIE, '', { path: '/', maxAge: 0 })
  }
  return res
}
