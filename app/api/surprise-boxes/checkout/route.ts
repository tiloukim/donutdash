import { NextRequest, NextResponse } from 'next/server'
import { SquareClient, SquareEnvironment } from 'square'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { checkRateLimit } from '@/lib/rate-limit'
import { notifyAdmins, sendEmail, sendSMS, sendOrderEmail, buildOrderEmailHtml } from '@/lib/sms'
import {
  DROP_COLUMNS, SURPRISE_BOX_MAX_PER_ORDER, surpriseBoxServiceFee, formatPickupWindow, isOnSale,
} from '@/lib/surprise-boxes'
import crypto from 'crypto'
import { getPayConfig } from '@/lib/pay-config'

function getSquareClient() {
  return new SquareClient({
    token: process.env.SQUARE_ACCESS_TOKEN!,
    environment: process.env.SQUARE_ENVIRONMENT === 'production'
      ? SquareEnvironment.Production
      : SquareEnvironment.Sandbox,
  })
}

const money = (v: number) => Math.round(v * 100) / 100

// POST /api/surprise-boxes/checkout
// { dropId, quantity, sourceId, idempotencyKey, customer_email? }
//
// Buys Surprise Boxes with an embedded Square card/wallet token. Each purchase
// is an ordinary pickup order tagged with surprise_drop_id:
//   subtotal    = box price × quantity        (all of it goes to the shop —
//                                               commission_pct is 0)
//   service_fee = $1 × quantity                (DonutDash's cut)
//   tax         = shop rate on subtotal + fee  (same basis as /api/checkout)
// Boxes are reserved BEFORE the charge and given back if the card declines,
// so the last box can never be sold twice.
export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user: authUser } } = await supabase.auth.getUser()
    if (!authUser) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const svc = createServiceClient()
    const { data: ddUser } = await svc
      .from('dd_users')
      .select('id, email, name, phone')
      .eq('auth_id', authUser.id)
      .single()
    if (!ddUser) return NextResponse.json({ error: 'User not found' }, { status: 404 })

    const { allowed } = await checkRateLimit(`checkout:${ddUser.id}`, 10, 60000)
    if (!allowed) return NextResponse.json({ error: 'Too many requests. Please try again later.' }, { status: 429 })

    const body = await request.json()
    const { dropId, sourceId, idempotencyKey, customer_email } = body
    const quantity = Math.floor(Number(body.quantity))
    if (!dropId || !sourceId) return NextResponse.json({ error: 'Missing required fields' }, { status: 400 })
    if (!(quantity >= 1 && quantity <= SURPRISE_BOX_MAX_PER_ORDER)) {
      return NextResponse.json({ error: `You can buy up to ${SURPRISE_BOX_MAX_PER_ORDER} boxes.` }, { status: 400 })
    }

    const receiptEmail: string | null =
      (typeof customer_email === 'string' && customer_email.trim()) ||
      (authUser.is_anonymous ? null : ddUser.email) ||
      null

    // A retried request whose response was lost: hand back the order it made.
    if (idempotencyKey) {
      const { data: dup } = await svc
        .from('dd_orders')
        .select('id')
        .eq('checkout_key', idempotencyKey)
        .neq('status', 'cancelled')
        .maybeSingle()
      if (dup) return NextResponse.json({ ok: true, orderId: dup.id })
    }

    const { data: drop } = await svc
      .from('dd_surprise_drops')
      .select(`${DROP_COLUMNS}, shop:dd_shops!inner(id, name, owner_id, tax_rate, timezone, paused, pause_reason)`)
      .eq('id', dropId)
      .maybeSingle()
    const shop = (drop as any)?.shop as {
      id: string; name: string; owner_id: string | null; tax_rate: number | null
      timezone: string | null; paused: boolean; pause_reason: string | null
    } | undefined
    if (!drop || !shop || !isOnSale(drop)) {
      return NextResponse.json({ error: 'Sorry, these Surprise Boxes are sold out or no longer available.' }, { status: 400 })
    }
    if (shop.paused) {
      return NextResponse.json({ error: shop.pause_reason || 'This shop is temporarily not accepting orders.' }, { status: 400 })
    }

    const price = Number(drop.price)
    const subtotal = money(price * quantity)
    const cfg = await getPayConfig()
    // Admin → Settings → Charge Tax on Surprise Boxes.
    const taxRate = cfg.surpriseBoxTaxable && shop.tax_rate ? Number(shop.tax_rate) / 100 : 0
    // DonutDash keeps surprise_box_fee per box; the card processing cost is
    // built into the one service fee (see surpriseBoxServiceFee).
    const serviceFee = surpriseBoxServiceFee({
      keepPerBox: cfg.surpriseBoxFee, quantity, subtotal, taxRate,
      processor: { pct: cfg.processorPct, flat: cfg.processorFlat },
    })
    const tax = money((subtotal + serviceFee) * taxRate)
    const total = money(subtotal + serviceFee + tax)
    const pickupWindow = formatPickupWindow(drop.pickup_start, drop.pickup_end, shop.timezone)

    const { data: reserved, error: reserveErr } = await svc.rpc('reserve_surprise_boxes', { p_drop: drop.id, p_qty: quantity })
    if (reserveErr) return NextResponse.json({ error: reserveErr.message }, { status: 500 })
    if (!reserved) {
      const left = drop.quantity - drop.sold
      return NextResponse.json({
        error: left > 0 && left < quantity
          ? `Only ${left} box${left > 1 ? 'es' : ''} left — please lower the quantity.`
          : 'Sorry, these Surprise Boxes just sold out.',
      }, { status: 400 })
    }
    const release = () => svc.rpc('release_surprise_boxes', { p_drop: drop.id, p_qty: quantity })

    const { data: order, error: orderError } = await svc
      .from('dd_orders')
      .insert({
        checkout_key: idempotencyKey ?? null,
        customer_id: ddUser.id,
        customer_name: ddUser.name ?? null,
        customer_phone: ddUser.phone ?? null,
        customer_email: receiptEmail,
        shop_id: shop.id,
        status: 'pending',
        subtotal,
        tax,
        delivery_fee: 0,
        service_fee: serviceFee,
        tip: 0,
        total,
        commission_pct: 0,
        payment_method: 'square',
        fulfillment_type: 'pickup',
        order_type: 'pickup',
        delivery_address: '',
        delivery_city: '',
        delivery_instructions: `Surprise Box pickup: ${pickupWindow}`,
        surprise_drop_id: drop.id,
      })
      .select('id')
      .single()
    if (orderError || !order) {
      await release()
      if (idempotencyKey && (orderError?.code === '23505' || /duplicate key/i.test(orderError?.message ?? ''))) {
        const { data: dup } = await svc.from('dd_orders').select('id').eq('checkout_key', idempotencyKey).maybeSingle()
        if (dup) return NextResponse.json({ ok: true, orderId: dup.id })
      }
      return NextResponse.json({ error: orderError?.message || 'Could not create the order' }, { status: 500 })
    }

    const lineName = drop.note ? `Surprise Box — ${drop.note}` : 'Surprise Box'
    const { error: itemsError } = await svc.from('dd_order_items').insert({
      order_id: order.id,
      menu_item_id: null,
      name: lineName,
      price,
      quantity,
      image_url: null,
      special_instructions: null,
    })
    if (itemsError) {
      await svc.from('dd_orders').delete().eq('id', order.id)
      await release()
      return NextResponse.json({ error: itemsError.message }, { status: 500 })
    }

    // Charge: itemized Square order, then the payment attached to it.
    const square = getSquareClient()
    const lineItems: any[] = [
      { name: lineName.slice(0, 500), quantity: String(quantity), basePriceMoney: { amount: BigInt(Math.round(price * 100)), currency: 'USD' } },
      { name: 'Service Fee', quantity: '1', basePriceMoney: { amount: BigInt(Math.round(serviceFee * 100)), currency: 'USD' } },
    ]
    if (tax > 0) {
      lineItems.push({ name: 'Sales Tax', quantity: '1', basePriceMoney: { amount: BigInt(Math.round(tax * 100)), currency: 'USD' } })
    }

    let paymentId: string | undefined
    let cardBrand: string | null = null
    let cardLast4: string | null = null
    let cardFingerprint: string | null = null
    try {
      let squareOrderId: string | undefined
      let chargeAmount = BigInt(Math.round(total * 100))
      try {
        const orderRes = await square.orders.create({
          order: { locationId: process.env.SQUARE_LOCATION_ID!, lineItems, referenceId: order.id },
          idempotencyKey: idempotencyKey ? `${idempotencyKey}-ord` : crypto.randomUUID(),
        })
        squareOrderId = orderRes.order?.id
        if (orderRes.order?.totalMoney?.amount != null) chargeAmount = orderRes.order.totalMoney.amount
      } catch (orderErr) {
        console.error('[surprise-checkout] Square order create failed — charging without itemization', { orderId: order.id, orderErr })
      }
      const paymentResult = await square.payments.create({
        sourceId,
        idempotencyKey: idempotencyKey ?? crypto.randomUUID(),
        amountMoney: { amount: chargeAmount, currency: 'USD' },
        ...(squareOrderId ? { orderId: squareOrderId } : {}),
        locationId: process.env.SQUARE_LOCATION_ID!,
        referenceId: order.id,
        note: `DonutDash Order #${order.id.slice(0, 8)} - ${shop.name} Surprise Box`,
      })
      if (paymentResult.payment?.status !== 'COMPLETED') throw new Error('not completed')
      paymentId = paymentResult.payment.id
      const card = (paymentResult.payment as { cardDetails?: { card?: { fingerprint?: string; cardBrand?: string; last4?: string } } }).cardDetails?.card
      cardFingerprint = card?.fingerprint ?? null
      cardBrand = card?.cardBrand ?? null
      cardLast4 = card?.last4 ?? null
    } catch (payErr) {
      await svc.from('dd_orders').update({ status: 'cancelled', cancellation_reason: 'Payment declined', checkout_key: null }).eq('id', order.id)
      await release()
      const e = payErr as { errors?: { code?: string }[]; body?: { errors?: { code?: string }[] } }
      const codes = [
        ...(Array.isArray(e?.errors) ? e.errors.map(x => x.code) : []),
        ...(Array.isArray(e?.body?.errors) ? e.body!.errors!.map(x => x.code) : []),
      ]
      let message = 'Payment could not be completed. Please check your card details or try another card.'
      if (codes.includes('CVV_FAILURE')) message = 'Card declined — the security code (CVV) is incorrect. Please re-enter your card.'
      else if (codes.includes('ADDRESS_VERIFICATION_FAILURE')) message = 'Card declined — the billing ZIP does not match. Please check it and try again.'
      else if (codes.includes('INSUFFICIENT_FUNDS')) message = 'Card declined — insufficient funds.'
      else if (codes.includes('CARD_DECLINED') || codes.includes('GENERIC_DECLINE')) message = 'Card declined. Please try a different card.'
      return NextResponse.json({ error: message }, { status: 400 })
    }

    // The card is charged — this write must land, or the order looks unpaid.
    let confirmErr: unknown = null
    for (let attempt = 0; attempt < 3; attempt++) {
      const { error } = await svc
        .from('dd_orders')
        .update({ status: 'confirmed', payment_id: paymentId, card_fingerprint: cardFingerprint, card_brand: cardBrand, card_last4: cardLast4 })
        .eq('id', order.id)
      if (!error) { confirmErr = null; break }
      confirmErr = error
      await new Promise(r => setTimeout(r, 400 * (attempt + 1)))
    }
    if (confirmErr) console.error('[surprise-checkout] PAID but confirm update failed — reconcile', { orderId: order.id, paymentId, confirmErr })

    // Notifications (fire and forget).
    const boxes = `${quantity} Surprise Box${quantity > 1 ? 'es' : ''}`
    notifyAdmins(
      `New Surprise Box order!\n${boxes} - $${total.toFixed(2)} from ${shop.name}\nPickup ${pickupWindow}\nOrder #${order.id.slice(0, 8)}`,
      `Surprise Box: $${total.toFixed(2)} from ${shop.name}`,
      `<p><strong>${boxes}</strong> from <strong>${shop.name}</strong> — $${total.toFixed(2)}<br/>Pickup ${pickupWindow}<br/>Order #${order.id.slice(0, 8)}</p>`,
    ).catch(() => {})

    if (shop.owner_id) {
      (async () => {
        const { data: owner } = await svc.from('dd_users').select('email, phone').eq('id', shop.owner_id).single()
        const msg = `Surprise Box sold! ${boxes} - $${subtotal.toFixed(2)} to you. Pickup ${pickupWindow}. donutdash.app/shop/surprise-boxes`
        if (owner?.phone) sendSMS(owner.phone.startsWith('+') ? owner.phone : `+1${owner.phone.replace(/\D/g, '')}`, msg).catch(() => {})
        if (owner?.email) await sendEmail(owner.email, `Surprise Box sold — ${boxes}`, `<p>${msg}</p>`)
      })().catch(() => {})
    }

    if (receiptEmail) {
      const html = buildOrderEmailHtml(
        order.id,
        'Your Surprise Box is reserved!',
        `Pick it up at <strong>${shop.name}</strong>, ${pickupWindow}. Show this email or your order number at the counter.`,
        `
        <div style="background:#FFF8F0;border:1px solid #FFE8D6;border-radius:10px;padding:14px;margin:12px 0;font-size:14px;line-height:1.8;color:#333;">
          <div style="display:flex;justify-content:space-between;"><span>${quantity}x ${lineName}</span><span>$${subtotal.toFixed(2)}</span></div>
          <div style="display:flex;justify-content:space-between;"><span>Service Fee</span><span>$${serviceFee.toFixed(2)}</span></div>
          <div style="display:flex;justify-content:space-between;"><span>Tax</span><span>$${tax.toFixed(2)}</span></div>
          <div style="display:flex;justify-content:space-between;font-weight:700;border-top:1px solid #FFE8D6;padding-top:8px;margin-top:8px;"><span>Total</span><span>$${total.toFixed(2)}</span></div>
        </div>
        <p style="font-size:12px;color:#888;">Contents are a surprise — whatever the shop has left today. Missed pickups can't be refunded.</p>
        `,
      )
      sendOrderEmail(receiptEmail, `Surprise Box reserved - DonutDash #${order.id.slice(0, 8).toUpperCase()}`, html).catch(() => {})
    }

    return NextResponse.json({ ok: true, orderId: order.id })
  } catch (err) {
    console.error('[surprise-checkout] error:', err)
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Checkout failed' }, { status: 500 })
  }
}
