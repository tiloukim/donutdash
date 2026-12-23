import { NextRequest, NextResponse } from 'next/server'
import { createServiceClient } from '@/lib/supabase/server'
import { drainAmbassadorNotifications } from '@/lib/ambassador/notify'

export const dynamic = 'force-dynamic'

/**
 * Every 10 minutes: pay any challenge bonuses that are now earned, then send
 * queued ambassador notifications (email + web push). Auth: Bearer CRON_SECRET.
 */
export async function GET(req: NextRequest) {
  if (!process.env.CRON_SECRET || req.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const svc = createServiceClient()
  const { data: bonuses, error } = await svc.rpc('dd_amb_award_challenges')
  if (error) console.error('[ambassador-notify] challenges', error.message)
  const result = await drainAmbassadorNotifications(svc)
  return NextResponse.json({ challenge_bonuses: bonuses ?? 0, ...result })
}
