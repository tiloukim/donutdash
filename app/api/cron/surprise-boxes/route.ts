import { NextRequest, NextResponse } from 'next/server'
import { createServiceClient } from '@/lib/supabase/server'
import { ensureDailyDrop, type SurpriseSettings } from '@/lib/surprise-boxes-server'

// After a Surprise Box pickup window ends:
//  - the drop closes, so it drops off the site;
//  - box orders nobody collected become 'no_show'. They are not refunded —
//    the shop keeps the money, as the checkout fine print says.
// Then every shop with daily boxes on gets its next drop posted.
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
    // Only recent windows — older no-shows were settled on an earlier run.
    .gt('pickup_end', new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString())
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  const ids = (ended || []).map((d) => d.id)
  let closed = 0
  let noShows = 0
  if (ids.length) {
    const c = await svc
      .from('dd_surprise_drops')
      .update({ status: 'closed', updated_at: now }, { count: 'exact' })
      .in('id', ids)
      .eq('status', 'live')
    closed = c.count ?? 0
    const n = await svc
      .from('dd_orders')
      .update({ status: 'no_show', updated_at: now }, { count: 'exact' })
      .in('surprise_drop_id', ids)
      .in('status', ACTIVE_STATUSES)
    noShows = n.count ?? 0
  }

  const { data: daily } = await svc
    .from('dd_surprise_settings')
    .select('*, shop:dd_shops!inner(timezone)')
    .eq('enabled', true)
  let posted = 0
  for (const row of daily || []) {
    const { shop, ...s } = row as SurpriseSettings & { shop: { timezone: string | null } }
    if (await ensureDailyDrop(svc, s, shop?.timezone ?? null)) posted++
  }

  return NextResponse.json({ closed, noShows, posted })
}
