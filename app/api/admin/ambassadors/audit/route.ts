import { NextRequest, NextResponse } from 'next/server'
import { ambassadorAdmin } from '@/lib/ambassador/server'

export const dynamic = 'force-dynamic'

/** GET ?ambassador_id=&action=&before=<id> — the audit trail, newest first. */
export async function GET(req: NextRequest) {
  const ctx = await ambassadorAdmin()
  if (!ctx) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  const sp = req.nextUrl.searchParams
  let q = ctx.svc
    .from('dd_ambassador_audit_log')
    .select('id, action, details, created_at, ambassador_id, actor:dd_users!dd_ambassador_audit_log_actor_user_id_fkey(name, role), ambassador:dd_ambassadors(name)')
    .order('id', { ascending: false })
    .limit(100)
  const amb = sp.get('ambassador_id')
  if (amb) q = q.eq('ambassador_id', amb)
  const action = sp.get('action')
  if (action && /^[a-z_]{1,40}$/.test(action)) q = q.eq('action', action)
  const before = Number(sp.get('before'))
  if (Number.isInteger(before) && before > 0) q = q.lt('id', before)
  const { data, error } = await q
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ entries: data ?? [] })
}
