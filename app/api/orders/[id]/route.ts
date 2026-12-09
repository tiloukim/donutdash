import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { assignNextDriver } from '@/lib/delivery-assignment'
import { haversineDistance } from '@/lib/osrm'
import { getPayConfig } from '@/lib/pay-config'
import { refundSquareOrder } from '@/lib/square-refund'
import { cancelDeliveryForOrder } from '@/lib/cancel-delivery'
import { computeDriverEarnings } from '@/lib/constants'

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const svc = createServiceClient()
  const { data: ddUser } = await svc.from('dd_users').select('id, role').eq('auth_id', user.id).single()
  if (!ddUser) return NextResponse.json({ error: 'User not found' }, { status: 404 })

  const { data: order } = await svc
    .from('dd_orders')
    .select('*, dd_order_items(*), shop:dd_shops(name, address, city, lat, lng, phone, timezone), delivery:dd_deliveries(delivery_photo_url, pickup_photo_url), surprise_drop:dd_surprise_drops(pickup_start, pickup_end)')
    .eq('id', id)
    .single()

  if (!order) return NextResponse.json({ error: 'Order not found' }, { status: 404 })

  // Only allow the customer, shop owner, driver, or admin to view
  if (ddUser.role !== 'admin' && order.customer_id !== ddUser.id) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  // delivery can be an array or single object depending on Supabase join
  const delivery = order.delivery as any
  const deliveryRow = Array.isArray(delivery) ? delivery[0] : delivery
  const deliveryPhotoUrl = deliveryRow?.delivery_photo_url || null
  const pickupPhotoUrl = deliveryRow?.pickup_photo_url || null

  return NextResponse.json({
    ...order,
    items: order.dd_order_items,
    delivery_photo_url: deliveryPhotoUrl,
    pickup_photo_url: pickupPhotoUrl,
  })
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const svc = createServiceClient()
  const { data: ddUser } = await svc.from('dd_users').select('id, role').eq('auth_id', user.id).single()
  if (!ddUser) return NextResponse.json({ error: 'User not found' }, { status: 404 })

  const body = await req.json()

  // Get current order to check status
  const { data: currentOrder } = await svc
    .from('dd_orders')
    .select('status, shop_id, customer_id, total, original_total, payment_id, surprise_drop_id')
    .eq('id', id)
    .single()

  // Handle customer cancellation
  if (body.action === 'cancel') {
    if (!currentOrder) return NextResponse.json({ error: 'Order not found' }, { status: 404 })
    // Only the customer who placed the order can cancel
    if (currentOrder.customer_id !== ddUser.id && ddUser.role !== 'admin') {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }
    // A Surprise Box can be cancelled until its pickup window opens; after
    // that the shop has packed it and it can only be collected or missed.
    let boxQty = 0
    if (currentOrder.surprise_drop_id) {
      const { data: drop } = await svc
        .from('dd_surprise_drops')
        .select('pickup_start')
        .eq('id', currentOrder.surprise_drop_id)
        .maybeSingle()
      if (drop?.pickup_start && Date.now() >= new Date(drop.pickup_start).getTime()) {
        return NextResponse.json({ error: 'Pickup has started, so this Surprise Box can no longer be cancelled.' }, { status: 400 })
      }
      const { data: lines } = await svc.from('dd_order_items').select('quantity').eq('order_id', id)
      boxQty = (lines || []).reduce((n, l) => n + (l.quantity || 0), 0)
    }
    const cancellableStatuses = ['pending', 'confirmed', 'adjusted']
    if (!cancellableStatuses.includes(currentOrder.status)) {
      return NextResponse.json(
        { error: 'Order cannot be cancelled. It is already being prepared or further along.' },
        { status: 400 }
      )
    }
    const { data: cancelled, error: cancelErr } = await svc
      .from('dd_orders')
      .update({
        status: 'cancelled',
        cancellation_reason: body.cancellation_reason || null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', id)
      .select()
      .single()
    if (cancelErr) return NextResponse.json({ error: cancelErr.message }, { status: 500 })

    // Also cancel any associated delivery record
    await cancelDeliveryForOrder(id, { reason: body.cancellation_reason ?? 'Cancelled by customer' })

    // Put a cancelled Surprise Box back on sale for someone else.
    if (currentOrder.surprise_drop_id && boxQty > 0) {
      await svc.rpc('release_surprise_boxes', { p_drop: currentOrder.surprise_drop_id, p_qty: boxQty })
    }

    // Refund the customer if the order was already paid. Only pending/confirmed/
    // adjusted orders are cancellable here — i.e. the shop hasn't started
    // preparing — so a full refund is fair. payment_id is set once a Square
    // payment (or hosted link) exists; unpaid orders skip this.
    if (currentOrder.payment_id) {
      const result = await refundSquareOrder({
        orderId: id,
        paymentId: currentOrder.payment_id,
        amountCents: Math.round(Number(currentOrder.total) * 100),
        reason: body.cancellation_reason
          ? `Cancelled by customer: ${body.cancellation_reason}`
          : 'Cancelled by customer',
        idempotencyKey: `refund-customer-cancel-${id}`,
      })
      if (result.success) {
        await svc.from('dd_orders').update({ refund_amount: Number(currentOrder.total), refunded_at: new Date().toISOString() }).eq('id', id)
      } else {
        console.error('[orders] customer-cancel refund failed — reconcile', id, result.error)
      }
    }

    return NextResponse.json({ order: cancelled, cancelled: true })
  }

  if (!currentOrder) return NextResponse.json({ error: 'Order not found' }, { status: 404 })

  // Customer can confirm or cancel an adjusted order
  if (currentOrder.status === 'adjusted' && currentOrder.customer_id === ddUser.id) {
    if (body.status === 'confirmed' || body.status === 'cancelled') {
      const { data: updated, error: updateErr } = await svc
        .from('dd_orders')
        .update({
          status: body.status,
          ...(body.cancellation_reason ? { cancellation_reason: body.cancellation_reason } : {}),
          updated_at: new Date().toISOString(),
        })
        .eq('id', id)
        .select()
        .single()
      if (updateErr) return NextResponse.json({ error: updateErr.message }, { status: 500 })

      // Issue partial refund for the price difference (via the shared helper,
      // which refunds by the stored payment_id — reliable at any scale).
      if (body.status === 'confirmed' && currentOrder.original_total && currentOrder.total < currentOrder.original_total) {
        const refundAmount = Math.round((currentOrder.original_total - currentOrder.total) * 100) // cents
        const r = await refundSquareOrder({
          orderId: id,
          paymentId: currentOrder.payment_id,
          amountCents: refundAmount,
          reason: 'Order adjusted — item(s) out of stock',
          idempotencyKey: `refund-adjust-${id}`,
        })
        if (r.success) {
          await svc.from('dd_orders').update({
            refund_amount: currentOrder.original_total - currentOrder.total,
          }).eq('id', id)
        } else {
          console.error('[orders] partial adjust refund failed — reconcile', id, r.error)
        }
      }

      // Full refund if the customer declined the adjusted order.
      if (body.status === 'cancelled') {
        await cancelDeliveryForOrder(id, { reason: 'Customer declined the adjusted order' })
        const refundTotal = Math.round((currentOrder.original_total || currentOrder.total) * 100)
        const r = await refundSquareOrder({
          orderId: id,
          paymentId: currentOrder.payment_id,
          amountCents: refundTotal,
          reason: 'Customer declined adjusted order',
          idempotencyKey: `refund-cancel-${id}`,
        })
        if (r.success) {
          await svc.from('dd_orders').update({ refund_amount: (currentOrder.original_total || currentOrder.total) }).eq('id', id)
        } else {
          console.error('[orders] declined-adjust refund failed — reconcile', id, r.error)
        }
      }

      return NextResponse.json({ order: updated })
    }
  }

  // Only admin or shop owner can update order status
  if (ddUser.role !== 'admin') {
    // Check if user is the shop owner
    const { data: shop } = await svc.from('dd_shops').select('owner_id').eq('id', currentOrder.shop_id).single()
    if (!shop || shop.owner_id !== ddUser.id) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }
  }

  // Only allow status updates, not arbitrary field changes
  if (!body.status) {
    return NextResponse.json({ error: 'Only status updates are allowed' }, { status: 400 })
  }

  const { data: order, error } = await svc
    .from('dd_orders')
    .update({ status: body.status, updated_at: new Date().toISOString() })
    .eq('id', id)
    .select('*, shop:dd_shops(lat, lng)')
    .single()

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  // When shop accepts order (pending → confirmed), create delivery and assign driver
  if (currentOrder?.status === 'pending' && body.status === 'confirmed' && order) {
    try {
      console.log('[ORDER ACCEPT] Order', id, '- Shop accepted, starting driver assignment')
      console.log('[ORDER ACCEPT] Shop coords:', order.shop?.lat, order.shop?.lng)
      console.log('[ORDER ACCEPT] Delivery coords:', order.delivery_lat, order.delivery_lng)

      // Check if delivery record already exists
      const { data: existingDelivery } = await svc
        .from('dd_deliveries')
        .select('id')
        .eq('order_id', id)
        .maybeSingle()

      let deliveryId: string

      if (existingDelivery) {
        deliveryId = existingDelivery.id
        console.log('[ORDER ACCEPT] Existing delivery found:', deliveryId)
      } else {
        // Calculate distance and earnings
        const shopLat = order.shop?.lat || 0
        const shopLng = order.shop?.lng || 0
        const dropLat = order.delivery_lat || 0
        const dropLng = order.delivery_lng || 0
        // No coordinate fallback — pay base only when coords are missing rather
        // than invent a 2-mile default that overpays vs the customer's charge.
        const dist = (shopLat && shopLng && dropLat && dropLng)
          ? haversineDistance(shopLat, shopLng, dropLat, dropLng) : 0
        const cfg = await getPayConfig()
        const tip = order.tip || 0
        const earnings = computeDriverEarnings({ basePay: cfg.driverBasePay, perMile: cfg.driverPerMile, freeMiles: cfg.driverFreeMiles, miles: dist, tip })

        console.log('[ORDER ACCEPT] Creating delivery - distance:', dist, 'earnings:', earnings)

        const { data: delivery, error: deliveryError } = await svc
          .from('dd_deliveries')
          .insert({
            order_id: id,
            status: 'pending',
            pickup_lat: order.shop?.lat,
            pickup_lng: order.shop?.lng,
            dropoff_lat: order.delivery_lat,
            dropoff_lng: order.delivery_lng,
            distance_miles: dist,
            driver_earnings: earnings,
            base_pay: cfg.driverBasePay,
          })
          .select()
          .single()

        if (deliveryError) {
          console.error('[ORDER ACCEPT] Failed to create delivery:', deliveryError)
          deliveryId = ''
        } else if (delivery) {
          deliveryId = delivery.id
          console.log('[ORDER ACCEPT] Delivery created:', deliveryId)
        } else {
          deliveryId = ''
        }
      }

      // Auto-assign nearest driver
      if (deliveryId) {
        console.log('[ORDER ACCEPT] Calling assignNextDriver for delivery:', deliveryId)
        const result = await assignNextDriver(deliveryId)
        console.log('[ORDER ACCEPT] assignNextDriver result:', result ? 'offer sent' : 'no driver found')
      } else {
        console.log('[ORDER ACCEPT] No delivery ID, skipping driver assignment')
      }
    } catch (err) {
      console.error('[ORDER ACCEPT] Auto-assign driver error:', err)
      // Don't fail the order update if driver assignment fails
    }
  }

  return NextResponse.json({ order })
}
