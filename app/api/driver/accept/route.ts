import { NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'

export async function POST(req: Request) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const svc = createServiceClient()
  const { data: ddUser } = await svc.from('dd_users').select('*').eq('auth_id', user.id).single()
  if (!ddUser || (ddUser.role !== 'driver' && ddUser.role !== 'admin')) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })

  // Unapproved / pending / rejected drivers can't take work even if
  // they bypass the UI and POST directly.
  if (ddUser.role === 'driver' && ddUser.driver_status !== 'approved') {
    return NextResponse.json({ error: 'Driver account is not approved for deliveries' }, { status: 403 })
  }

  const { delivery_id } = await req.json()

  // Atomically assign - only works if driver_id is still null
  const { data, error } = await svc.from('dd_deliveries')
    // Denormalize name/phone so the POS can show the driver without reading
    // dd_users (RLS-blocked for the cashier session).
    .update({ driver_id: ddUser.id, driver_name: ddUser.name ?? null, driver_phone: ddUser.phone ?? null, status: 'assigned' })
    .eq('id', delivery_id)
    .is('driver_id', null)
    // A cancelled delivery has no driver either. Without this, accepting a
    // run the shop had just cancelled flipped it back to 'assigned' on an
    // order that was already refunded.
    .eq('status', 'pending')
    .select()
    .single()

  if (error || !data) {
    return NextResponse.json({ error: 'This delivery is no longer available. It was taken by another driver or the order was cancelled.' }, { status: 409 })
  }

  return NextResponse.json(data)
}
