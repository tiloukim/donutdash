import { NextRequest, NextResponse } from 'next/server'
import { checkRateLimit } from '@/lib/rate-limit'
import { currentUser, dbMessage } from '@/lib/ambassador/server'

export const dynamic = 'force-dynamic'

/**
 * POST /api/ambassador/vanity { code } — choose a custom referral code.
 * The database checks format, reserved words, collisions and the cooldown;
 * the previous code keeps working.
 */
export async function POST(req: NextRequest) {
  const ctx = await currentUser()
  if (!ctx) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { allowed } = await checkRateLimit(`amb-vanity:${ctx.user.id}`, 10, 3600_000)
  if (!allowed) return NextResponse.json({ error: 'Too many attempts. Try again later.' }, { status: 429 })

  let body: Record<string, unknown>
  try { body = await req.json() } catch { return NextResponse.json({ error: 'Invalid request' }, { status: 400 }) }

  const { data: amb } = await ctx.svc.from('dd_ambassadors').select('id').eq('user_id', ctx.user.id).maybeSingle()
  if (!amb) return NextResponse.json({ error: 'No ambassador account.' }, { status: 404 })

  const { data, error } = await ctx.svc.rpc('dd_amb_set_vanity_code', {
    p_ambassador: amb.id, p_code: String(body.code ?? ''), p_actor: ctx.user.id, p_is_admin: false,
  })
  if (error) return NextResponse.json({ error: dbMessage(error, 'Could not save that code.') }, { status: 400 })
  return NextResponse.json({ ok: true, code: (data as { code: string }).code })
}
