import { NextRequest, NextResponse } from 'next/server'
import { checkRateLimit } from '@/lib/rate-limit'
import { normalizeCode, isValidCodeFormat, isFinalAttributionReason, ATTRIBUTION_REASON_MESSAGE } from '@/lib/ambassador/core'
import { currentUser, tagAttributionChannel, REF_COOKIE, REF_PENDING_COOKIE, CHANNEL_COOKIE } from '@/lib/ambassador/server'

export const dynamic = 'force-dynamic'

/**
 * POST /api/ambassador/attribute  { code? }
 *
 * Ties the signed-in customer to an ambassador: the code in the body, or the
 * one /r/<code> remembered in the httpOnly cookie. Called by
 * AmbassadorReferralApplier right after sign-in/sign-up. The database does
 * every check (first touch, self-referral, new customers only); a final
 * answer clears the remembered code so the call is not repeated.
 */
export async function POST(req: NextRequest) {
  const ctx = await currentUser({ allowGuest: true })
  if (!ctx) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { allowed } = await checkRateLimit(`amb-attr:${ctx.user.id}`, 10, 3600_000)
  if (!allowed) return NextResponse.json({ error: 'Too many attempts.' }, { status: 429 })

  let body: Record<string, unknown> = {}
  try { body = await req.json() } catch { /* empty body is fine */ }
  const fromBody = normalizeCode(body.code)
  const fromCookie = normalizeCode(req.cookies.get(REF_COOKIE)?.value)
  const code = fromBody || fromCookie

  const clear = (res: NextResponse) => {
    res.cookies.set(REF_COOKIE, '', { path: '/', maxAge: 0 })
    res.cookies.set(REF_PENDING_COOKIE, '', { path: '/', maxAge: 0 })
    res.cookies.set(CHANNEL_COOKIE, '', { path: '/', maxAge: 0 })
    return res
  }

  if (!isValidCodeFormat(code)) {
    return clear(NextResponse.json({ ok: false, reason: 'invalid_code', message: ATTRIBUTION_REASON_MESSAGE.invalid_code }, { status: 400 }))
  }

  const { data, error } = await ctx.svc.rpc('dd_amb_attribute_customer', {
    p_customer: ctx.user.id, p_code: code, p_source: fromBody ? 'signup_code' : 'link',
  })
  if (error || !data) {
    console.error('[ambassador] attribution failed', error?.message)
    return NextResponse.json({ error: 'Could not apply the code right now.' }, { status: 500 })
  }
  const result = data as { ok: boolean; reason: string }
  if (result.reason === 'attributed' && !fromBody) {
    await tagAttributionChannel(ctx.svc, ctx.user.id, req.cookies.get(CHANNEL_COOKIE)?.value)
  }
  const res = NextResponse.json({ ok: result.ok, reason: result.reason, message: ATTRIBUTION_REASON_MESSAGE[result.reason] ?? '' })
  return isFinalAttributionReason(result.reason) ? clear(res) : res
}
