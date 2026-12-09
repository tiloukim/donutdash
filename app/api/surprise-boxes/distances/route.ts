import { NextRequest, NextResponse } from 'next/server'
import { createServiceClient } from '@/lib/supabase/server'
import { getRoute, haversineDistance } from '@/lib/osrm'

// POST /api/surprise-boxes/distances { lat, lng, shop_ids: string[] }
// Driving distance and time from the customer to each shop — what they will
// actually drive, not the straight line (a shop across Lake Palestine is 5 mi
// as the crow flies and 13 mi by road). Falls back to the straight line,
// flagged, when the routing service doesn't answer.
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}))
  const lat = Number(body.lat)
  const lng = Number(body.lng)
  const ids: string[] = Array.isArray(body.shop_ids) ? body.shop_ids.slice(0, 25) : []
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || ids.length === 0) {
    return NextResponse.json({ error: 'lat, lng and shop_ids required' }, { status: 400 })
  }

  const svc = createServiceClient()
  const { data: shops } = await svc.from('dd_shops').select('id, lat, lng').in('id', ids)

  const out: Record<string, { miles: number; minutes: number | null; driving: boolean }> = {}
  await Promise.all((shops || []).map(async (s) => {
    if (s.lat == null || s.lng == null) return
    const route = await getRoute(lat, lng, Number(s.lat), Number(s.lng))
    out[s.id] = route
      ? { miles: route.distance_miles, minutes: route.duration_minutes, driving: true }
      : { miles: haversineDistance(lat, lng, Number(s.lat), Number(s.lng)), minutes: null, driving: false }
  }))
  return NextResponse.json({ distances: out })
}
