import { NextRequest, NextResponse } from 'next/server'
import { createServiceClient } from '@/lib/supabase/server'

// After a Surprise Box pickup window ends:
//  - the drop closes, so it drops off the site;
//  - box orders nobody collected become 'no_show'. They are not refunded —
//    the shop keeps the money, as the checkout fine print says.
// Runs every 10 minutes (vercel.json). Auth: Bearer CRON_SECRET.

const ACTIVE_STATUSES = ['pending', 'confirmed', 'preparing', 'ready_for_pickup']

export async function GET(req: NextRequest) {
  if (req.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const svc = createServiceClient()
  const now = new Date().toISOString()

  const { data: ended, error } = await svc
    .from('dd_surprise_drops')
    .select('id')
    .in('status', ['live', 'closed'])
    .lt('pickup_end', now)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  const ids = (ended || []).map((d) => d.id)
  if (ids.length === 0) return NextResponse.json({ closed: 0, noShows: 0 })

  const { count: closed } = await svc
    .from('dd_surprise_drops')
    .update({ status: 'closed', updated_at: now }, { count: 'exact' })
    .in('id', ids)
    .eq('status', 'live')

  const { count: noShows } = await svc
    .from('dd_orders')
    .update({ status: 'no_show', updated_at: now }, { count: 'exact' })
    .in('surprise_drop_id', ids)
    .in('status', ACTIVE_STATUSES)

  return NextResponse.json({ closed: closed ?? 0, noShows: noShows ?? 0 })
}
