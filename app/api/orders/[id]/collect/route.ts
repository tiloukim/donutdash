import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { applyOrderTransition } from '@/lib/order-transition'

// POST /api/orders/:id/collect
// The customer slides "Slide to collect" on their phone at the counter — the
// Too Good To Go handover. Only for their own Surprise Box order, while it is
// still active, and only inside the shop's pickup window.
// Goes through the same transition as the register's Picked up button, so the
// order closes on the register and the customer gets the same confirmation.

export async function POST(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const svc = createServiceClient()
  const { data: ddUser } = await svc.from('dd_users').select('id').eq('auth_id', user.id).single()
  if (!ddUser) return NextResponse.json({ error: 'User not found' }, { status: 404 })

  const { data: order } = await svc
    .from('dd_orders')
    .select('*, shop:dd_shops(lat, lng, timezone), surprise_drop:dd_surprise_drops(pickup_start, pickup_end)')
    .eq('id', id)
    .single()
  if (!order || order.customer_id !== ddUser.id) {
    return NextResponse.json({ error: 'Order not found' }, { status: 404 })
  }
  if (!order.surprise_drop_id) {
    return NextResponse.json({ error: 'Only Surprise Box orders can be collected this way.' }, { status: 400 })
  }
  if (order.status === 'picked_up') return NextResponse.json({ ok: true, order })

  const drop = Array.isArray(order.surprise_drop) ? order.surprise_drop[0] : order.surprise_drop
  if (drop?.pickup_start && Date.now() < new Date(drop.pickup_start).getTime()) {
    return NextResponse.json({ error: 'Pickup hasn\'t started yet — come back during your pickup time.' }, { status: 400 })
  }
  if (drop?.pickup_end && Date.now() > new Date(drop.pickup_end).getTime()) {
    return NextResponse.json({ error: 'The pickup time for this box has ended.' }, { status: 400 })
  }

  const result = await applyOrderTransition({ svc, order, status: 'picked_up' })
  if (result.error) return NextResponse.json({ error: result.error }, { status: result.status })
  return NextResponse.json({ ok: true, order: result.order })
}
