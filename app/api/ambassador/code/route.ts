import { NextRequest, NextResponse } from 'next/server'
import { createServiceClient } from '@/lib/supabase/server'
import { checkRateLimit } from '@/lib/rate-limit'
import { getClientIp } from '@/lib/client-ip'
import { normalizeCode, isValidCodeFormat } from '@/lib/ambassador/core'

export const dynamic = 'force-dynamic'

/**
 * GET /api/ambassador/code?code=AMB… — is this a live ambassador code?
 * For the checkout field. Returns only the ambassador's first name, and is
 * rate-limited so it cannot be used to enumerate codes.
 */
export async function GET(req: NextRequest) {
  const { allowed } = await checkRateLimit(`amb-code:${getClientIp(req.headers)}`, 20, 60_000)
  if (!allowed) return NextResponse.json({ valid: false, error: 'Too many attempts.' }, { status: 429 })

  const code = normalizeCode(req.nextUrl.searchParams.get('code'))
  if (!isValidCodeFormat(code)) return NextResponse.json({ valid: false })

  const svc = createServiceClient()
  const { data } = await svc
    .from('dd_referral_codes')
    .select('is_active, ambassador:dd_ambassadors(name, status)')
    .eq('code', code)
    .maybeSingle()
  const amb = data?.ambassador as unknown as { name: string; status: string } | null
  if (!data?.is_active || amb?.status !== 'approved') return NextResponse.json({ valid: false })
  return NextResponse.json({ valid: true, code, ambassador: (amb.name || '').split(/\s+/)[0] || 'a DonutDash ambassador' })
}
