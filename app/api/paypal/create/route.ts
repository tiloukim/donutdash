import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { createPayPalOrder } from '@/lib/paypal'
import { SERVICE_FEE_RATE, DEFAULT_DELIVERY_FEE, SHOP_COMMISSION_RATE } from '@/lib/constants'
import { isShopOpen } from '@/lib/shop-hours'
import { notifyAdmins, sendEmail, sendSMS, buildOrderEmailHtml } from '@/lib/sms'
import { checkRateLimit } from '@/lib/rate-limit'
import { computeWelcomePromo } from '@/lib/promo'

export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user: authUser } } = await supabase.auth.getUser()
    if (!authUser) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const { data: ddUser } = await supabase
      .from('dd_users').select('id, email, name, phone').eq('auth_id', authUser.id).single()
    if (!ddUser) return NextResponse.json({ error: 'User not found' }, { status: 404 })

    const { allowed } = await checkRateLimit(`checkout:${ddUser.id}`, 10, 60000)
    if (!allowed) return NextResponse.json({ error: 'Too many requests.' }, { status: 429 })

    const body = await request.json()
    const {
      shopId, items, delivery_address, delivery_city,
      delivery_instructions, tip, promo_code, scheduled_for,
      fulfillment_type,
    } = body

    const fulfillmentType: 'delivery' | 'pickup' = fulfillment_type === 'pickup' ? 'pickup' : 'delivery'
    const isPickup = fulfillmentType === 'pickup'

    if (!shopId || !items || items.length === 0) {
      return NextResponse.json({ error: 'Missing required fields' }, { status: 400 })
    }
    if (!isPickup && !delivery_address) {
      return NextResponse.json({ error: 'Missing delivery address' }, { status: 400 })
    }

    // Check shop open
    if (!scheduled_for) {
      const shopStatus = await isShopOpen(shopId)
      if (!shopStatus.open) {
        return NextResponse.json({ error: `Sorry, this shop is currently closed. ${shopStatus.message}` }, { status: 400 })
      }
    }

    const svc = createServiceClient()
    const { data: shop } = await svc.from('dd_shops')
      .select('name, service_fee_pct, delivery_fee, min_order, tax_rate, lat, lng, owner_id, paused, pause_reason, pause_until')
      .eq('id', shopId).single()

    if (shop?.paused) {
      if (shop.pause_until && new Date(shop.pause_until) <= new Date()) {
        await svc.from('dd_shops').update({ paused: false, pause_reason: null, pause_until: null }).eq('id', shopId)
      } else {
        return NextResponse.json({ error: shop.pause_reason || 'Shop temporarily not accepting orders.' }, { status: 400 })
      }
    }

    const shopFeeRate = shop ? shop.service_fee_pct / 100 : SERVICE_FEE_RATE
    const shopTaxRate = shop?.tax_rate ? shop.tax_rate / 100 : 0

    // Geocode (skipped for pickup orders)
    let deliveryLat: number | null = null
    let deliveryLng: number | null = null
    if (!isPickup) {
      try {
        const fullAddress = `${delivery_address}, ${delivery_city || ''}`
        const geoRes = await fetch(
          `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(fullAddress)}&limit=1`,
          { headers: { 'User-Agent': 'DonutDash/1.0' } }
        )
        const geoData = await geoRes.json()
        if (geoData?.[0]) {
          deliveryLat = parseFloat(geoData[0].lat)
          deliveryLng = parseFloat(geoData[0].lon)
        }
      } catch {}
    }

    // Use shop's flat delivery fee (or platform default); pickup orders are free.
    const deliveryFeeQuoted = isPickup ? 0 : (shop?.delivery_fee ?? DEFAULT_DELIVERY_FEE)

    // SECURITY: never trust client-supplied prices — look up the real price for
    // each item from dd_menu_items for this shop (else a caller could pay 1¢).
    const menuIds = [...new Set(items.map((i: { menu_item_id: string }) => i.menu_item_id))]
    const { data: menuRows } = await svc
      .from('dd_menu_items')
      .select('id, name, price, is_available, available_for_online')
      .eq('shop_id', shopId)
      .in('id', menuIds)
    const priceMap = new Map((menuRows || []).map((m: { id: string; name: string; price: number; is_available: boolean; available_for_online?: boolean | null }) => [m.id, m]))
    for (const it of items as { menu_item_id: string; price: number; name: string; quantity: number }[]) {
      const m = priceMap.get(it.menu_item_id) as { name: string; price: number; is_available: boolean; available_for_online?: boolean | null } | undefined
      if (!m || m.is_available === false || m.available_for_online === false) {
        return NextResponse.json({ error: `"${it.name || 'An item'}" is no longer available. Please refresh your cart.` }, { status: 400 })
      }
      it.price = Number(m.price)
      it.name = m.name
    }

    const subtotal = items.reduce(
      (sum: number, item: { price: number; quantity: number }) => sum + item.price * item.quantity, 0
    )
    const tax = Math.round(subtotal * shopTaxRate * 100) / 100
    const serviceFee = Math.round(subtotal * shopFeeRate * 100) / 100
    const tipAmount = isPickup ? 0 : (tip || 0)
    // Recompute the promo server-side from the real subtotal — client value is
    // never trusted. PayPal charges this single total, so subtracting here
    // reduces the actual amount captured. marginCap (service fee + commission;
    // tax/tip/delivery excluded) keeps the discount inside platform earnings.
    const platformMargin = serviceFee + subtotal * SHOP_COMMISSION_RATE
    const promo = await computeWelcomePromo({ svc, customerId: ddUser.id, phone: ddUser.phone, deliveryAddress: delivery_address, deliveryCity: delivery_city, subtotal, code: promo_code, marginCap: platformMargin })
    const promoDiscountAmt = promo?.discount ?? 0
    const promoCode = promo?.code ?? null
    // Free-delivery welcome promo waives the customer's delivery fee (driver is
    // still paid from the weekly payout). Zero it before the captured total.
    const deliveryFee = (promo?.freeDelivery && !isPickup) ? 0 : deliveryFeeQuoted
    const total = Math.round((subtotal + tax + deliveryFee + serviceFee + tipAmount - promoDiscountAmt) * 100) / 100

    // Create order in DB
    const { data: order, error: orderError } = await supabase
      .from('dd_orders')
      .insert({
        customer_id: ddUser.id,
        customer_name: ddUser.name ?? null,
        customer_phone: ddUser.phone ?? null,
        shop_id: shopId,
        status: 'pending',
        fulfillment_type: fulfillmentType,
        subtotal, tax,
        delivery_fee: deliveryFee,
        service_fee: serviceFee,
        tip: tipAmount,
        total,
        payment_method: 'paypal',
        delivery_address: isPickup ? null : delivery_address,
        delivery_city: isPickup ? null : (delivery_city || ''),
        delivery_lat: isPickup ? null : deliveryLat,
        delivery_lng: isPickup ? null : deliveryLng,
        delivery_instructions: isPickup ? null : (delivery_instructions || null),
        promo_code: promoCode,
        promo_discount: promoDiscountAmt || 0,
        scheduled_for: scheduled_for || null,
      })
      .select().single()

    if (orderError) return NextResponse.json({ error: orderError.message }, { status: 500 })

    // Insert order items
    const orderItems = items.map((item: any) => ({
      order_id: order.id,
      menu_item_id: item.menu_item_id,
      name: item.name,
      price: item.price,
      quantity: item.quantity,
      image_url: item.image_url || null,
      special_instructions: item.special_instructions || null,
    }))
    const { error: itemsError } = await supabase.from('dd_order_items').insert(orderItems)
    if (itemsError) {
      await supabase.from('dd_orders').delete().eq('id', order.id)
      return NextResponse.json({ error: itemsError.message }, { status: 500 })
    }

    // Create PayPal order
    const origin = request.headers.get('origin') || process.env.NEXT_PUBLIC_BASE_URL || 'https://www.donutdash.app'
    const shopName = shop?.name || 'Order'

    const paypalOrder = await createPayPalOrder({
      orderId: order.id,
      amount: total,
      description: `DonutDash Order #${order.id.slice(0, 8)} - ${shopName}`,
      returnUrl: `${origin}/checkout/paypal-success?order_id=${order.id}`,
      cancelUrl: `${origin}/checkout?cancelled=true`,
    })

    // Find the approval URL
    const approveUrl = paypalOrder.links?.find((l: any) => l.rel === 'payer-action')?.href
      || paypalOrder.links?.find((l: any) => l.rel === 'approve')?.href

    if (!approveUrl) {
      console.error('No PayPal approve URL:', paypalOrder)
      return NextResponse.json({ error: 'Failed to create PayPal checkout' }, { status: 500 })
    }

    // Save PayPal order ID
    await supabase.from('dd_orders').update({ payment_id: paypalOrder.id }).eq('id', order.id)

    // Notify admin + shop (fire and forget)
    const itemCount = items.reduce((sum: number, i: any) => sum + (i.quantity || 1), 0)
    const smsMsg = `New DonutDash Order (PayPal)!\n$${total.toFixed(2)} - ${itemCount} items from ${shopName}\nOrder #${order.id.slice(0, 8)}`
    notifyAdmins(smsMsg).catch(() => {})

    if (shop?.owner_id) {
      (async () => {
        const { data: owner } = await svc.from('dd_users').select('email, phone').eq('id', shop.owner_id).single()
        if (owner?.phone) {
          sendSMS(owner.phone.startsWith('+') ? owner.phone : `+1${owner.phone.replace(/\D/g, '')}`,
            `New DonutDash order! ${itemCount} items - $${total.toFixed(2)}. Open: donutdash.app/shop/orders`
          ).catch(() => {})
        }
      })().catch(() => {})
    }

    return NextResponse.json({
      paypalOrderId: paypalOrder.id,
      approveUrl,
      orderId: order.id,
    })
  } catch (err: any) {
    console.error('PayPal create error:', err)
    return NextResponse.json({ error: err.message || 'Internal server error' }, { status: 500 })
  }
}
