import { NextRequest, NextResponse } from 'next/server'
import { createServiceClient } from '@/lib/supabase/server'

export const dynamic = 'force-dynamic'

/**
 * Daily: move ambassador commissions whose pending period has ended from
 * pending to available. (Payout creation and the dashboards also release
 * on read, so this only keeps the stored status tidy.) Auth: Bearer CRON_SECRET.
 */
export async function GET(req: NextRequest) {
  if (!process.env.CRON_SECRET || req.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const svc = createServiceClient()
  const { data, error } = await svc.rpc('dd_amb_release_due')
  if (error) {
    console.error('[ambassador-release]', error.message)
    return NextResponse.json({ error: 'release failed' }, { status: 500 })
  }
  return NextResponse.json({ released: data ?? 0 })
}
