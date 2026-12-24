import { NextRequest, NextResponse } from 'next/server'
import { fetchAllRows, fetchInChunks } from '@/lib/supabase/fetch-all'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { canAccessAdminPortal } from '@/lib/admin-auth'

export const dynamic = 'force-dynamic'

export async function GET() {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const svc = createServiceClient()
    const { data: ddUser } = await svc.from('dd_users').select('*').eq('auth_id', user.id).single()
    if (!ddUser || !canAccessAdminPortal(ddUser.role)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })

    // Get all drivers
    // Paged everywhere: one select stops at 1,000 rows, and driver ids go
    // in the URL of the follow-up queries, so those are chunked.
    /* eslint-disable @typescript-eslint/no-explicit-any */
    let drivers: any[]
    try {
      drivers = await fetchAllRows<any>((a, b) => svc
        .from('dd_users')
        .select('*')
        .eq('role', 'driver')
        .order('created_at', { ascending: false })
        .order('id')
        .range(a, b))
    } catch (e) {
      return NextResponse.json({ error: (e as Error).message }, { status: 500 })
    }

    // Get delivery stats for each driver
    const driverIds: string[] = drivers.map(d => d.id)
    const byDrivers = (build: (ids: string[], a: number, b: number) => any) =>
      fetchInChunks<any, string>(driverIds, (ids) => fetchAllRows<any>((a, b) => build(ids, a, b)))
    const deliveries = await byDrivers((ids, a, b) => svc
      .from('dd_deliveries')
      .select('id, driver_id, status, driver_earnings')
      .in('driver_id', ids)
      .eq('status', 'delivered')
      .order('id').range(a, b))

    // Aggregate stats
    const statsMap: Record<string, { deliveryCount: number; totalEarnings: number }> = {}
    for (const d of deliveries || []) {
      if (!statsMap[d.driver_id]) {
        statsMap[d.driver_id] = { deliveryCount: 0, totalEarnings: 0 }
      }
      if (d.status === 'delivered') {
        statsMap[d.driver_id].deliveryCount++
        statsMap[d.driver_id].totalEarnings += Number(d.driver_earnings || 0)
      }
    }

    // Get online status from driver locations
    const locations = await byDrivers((ids, a, b) => svc
      .from('dd_driver_locations')
      .select('driver_id, is_online, lat, lng, updated_at')
      .in('driver_id', ids)
      .order('driver_id').order('updated_at').range(a, b))

    const locationMap: Record<string, { is_online: boolean; lat: number; lng: number; updated_at: string }> = {}
    for (const loc of locations || []) {
      locationMap[loc.driver_id] = { is_online: loc.is_online, lat: loc.lat, lng: loc.lng, updated_at: loc.updated_at }
    }

    // Latest approved selfie per driver — used as a fallback avatar for drivers who
    // haven't uploaded a custom profile photo yet. Sorted desc so the first row per
    // driver_id is the most recent.
    const selfies = await byDrivers((ids, a, b) => svc
      .from('dd_driver_documents')
      .select('id, driver_id, file_url, uploaded_at')
      .eq('doc_type', 'selfie')
      .eq('status', 'approved')
      .in('driver_id', ids)
      .order('uploaded_at', { ascending: false })
      .order('id')
      .range(a, b))
    /* eslint-enable @typescript-eslint/no-explicit-any */
    const selfieMap: Record<string, string> = {}
    for (const s of selfies || []) {
      if (!selfieMap[s.driver_id] && s.file_url) selfieMap[s.driver_id] = s.file_url
    }

    // Treat is_online as false if the last ping is older than the staleness window —
    // protects the UI/assigner from rows the offline-stale-drivers cron hasn't cleaned up yet.
    const STALE_MS = 2 * 60 * 1000
    const now = Date.now()
    const isFresh = (updatedAt: string | undefined) =>
      !!updatedAt && now - new Date(updatedAt).getTime() < STALE_MS

    // Can this driver actually be paid? Payout info is complete for their chosen
    // method. Surfaced so the admin can spot who to chase before payday.
    const payoutReady = (d: { payout_method?: string | null; paypal_email?: string | null; venmo_handle?: string | null; cashapp_handle?: string | null; bank_account_holder?: string | null; bank_routing_number?: string | null; bank_account_number?: string | null }) => {
      switch (d.payout_method) {
        case 'paypal': return !!d.paypal_email
        case 'venmo': return !!d.venmo_handle
        case 'cashapp': return !!d.cashapp_handle
        case 'ach': return !!(d.bank_account_holder && d.bank_routing_number && d.bank_account_number)
        default: return false
      }
    }

    const driversWithStats = (drivers || []).map(driver => {
      const loc = locationMap[driver.id]
      const effectivelyOnline = !!loc?.is_online && isFresh(loc?.updated_at)
      return {
        ...driver,
        avatar_url: driver.avatar_url || null,
        selfie_url: selfieMap[driver.id] || null,
        deliveryCount: statsMap[driver.id]?.deliveryCount || 0,
        totalEarnings: statsMap[driver.id]?.totalEarnings || 0,
        is_online: effectivelyOnline,
        lat: loc?.lat ?? null,
        lng: loc?.lng ?? null,
        last_seen: loc?.updated_at || null,
        payout_ready: payoutReady(driver),
      }
    })

    return NextResponse.json({ drivers: driversWithStats })
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

// PATCH — approve/update driver status
export async function PATCH(req: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const svc = createServiceClient()
  const { data: ddUser } = await svc.from('dd_users').select('*').eq('auth_id', user.id).single()
  if (!ddUser || (!canAccessAdminPortal(ddUser.role))) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const { driverId, driver_status } = await req.json()
  if (!driverId || !['pending_documents', 'pending_approval', 'approved'].includes(driver_status)) {
    return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
  }

  const { error } = await svc.from('dd_users').update({ driver_status }).eq('id', driverId)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  return NextResponse.json({ success: true })
}
