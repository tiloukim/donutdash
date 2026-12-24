import { NextRequest, NextResponse } from 'next/server'
import { fetchAllRows, fetchInChunks } from '@/lib/supabase/fetch-all'
import { createServiceClient } from '@/lib/supabase/server'
import { formatPickupWindow } from '@/lib/surprise-boxes'
import { inSendWindow, isRealEmail, sendMarketing, type Campaign } from '@/lib/marketing'

// Automated marketing, hourly (vercel.json). For every live shop inside its
// 9 AM – 8 PM window, with that shop's switches (dd_marketing_settings,
// all on when the shop has no row):
//  - thank_you      once, ~1 day after a customer's first completed order
//  - winback        a customer whose last order was 30+ days ago (180 max),
//                   at most every 60 days
//  - surprise_alert a new Surprise Box drop, to customers who favourited the
//                   shop or ordered there in the last 90 days, once per drop
//                   and at most one alert a day per customer
// Consent, quiet hours and the monthly text cap are enforced inside
// sendMarketing. Auth: Bearer CRON_SECRET.

const DAY = 24 * 60 * 60 * 1000
const DONE = ['delivered', 'picked_up', 'no_show']
const MAX_SENDS_PER_RUN = 300
const SITE = 'https://donutdash.app'

type Order = { customer_id: string; customer_email: string | null; created_at: string; id: string }
type User = { id: string; email: string | null; phone: string | null; name: string | null; role: string }

export async function GET(req: NextRequest) {
  if (req.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const svc = createServiceClient()
  const now = Date.now()
  let sends = 0
  const tally: Record<Campaign, number> = { winback: 0, thank_you: 0, surprise_alert: 0 }

  const [{ data: shops }, { data: settings }] = await Promise.all([
    svc.from('dd_shops').select('id, name, slug, timezone').eq('is_claimed', true),
    svc.from('dd_marketing_settings').select('*'),
  ])

  const userCache = new Map<string, User | null>()
  async function getUser(id: string): Promise<User | null> {
    if (userCache.has(id)) return userCache.get(id)!
    const { data } = await svc.from('dd_users').select('id, email, phone, name, role').eq('id', id).maybeSingle()
    const u = data && data.role === 'customer' ? (data as User) : null
    userCache.set(id, u)
    return u
  }
  // Guests have a placeholder account email; the address they typed rides
  // on their orders.
  const emailFor = (u: User, orders: Order[]) =>
    isRealEmail(u.email) ? u.email : orders.find((o) => isRealEmail(o.customer_email))?.customer_email ?? null

  for (const shop of shops || []) {
    // Per shop: a read error skips this shop (never re-sends to anyone —
    // an incomplete "already sent" list is exactly what must not be used)
    // and the other shops still run.
    try {
      if (sends >= MAX_SENDS_PER_RUN) break
      if (!inSendWindow(shop.timezone)) continue
      const st = (settings || []).find((x) => x.shop_id === shop.id) ?? { winback: true, thank_you: true, surprise_alerts: true }
      const shopRef = { id: shop.id, name: shop.name, slug: shop.slug }
      const shopUrl = `${SITE}/shops/${shop.slug}`

      // Completed online orders at this shop, last 180 days, newest first.
      // Paged: a select stops at 1,000 rows whatever .limit() says, and a
      // cut-off history makes a repeat customer look like a first-timer.
      const rows = await fetchAllRows<Order>((a, b) => svc
        .from('dd_orders')
        .select('id, customer_id, customer_email, created_at')
        .eq('shop_id', shop.id)
        .in('order_type', ['delivery', 'pickup'])
        .in('status', DONE)
        .gte('created_at', new Date(now - 180 * DAY).toISOString())
        .order('created_at', { ascending: false })
        .order('id')
        .range(a, b))
      const byCustomer = new Map<string, Order[]>()
      for (const o of rows) {
        if (!o.customer_id) continue
        byCustomer.set(o.customer_id, [...(byCustomer.get(o.customer_id) ?? []), o])
      }

      // The "already sent" record must be complete, or customers past the
      // first 1,000 sends get the same message again.
      const sent = await fetchAllRows<{ user_id: string; campaign: string; ref_id: string | null; sent_at: string }>((a, b) => svc
        .from('dd_marketing_sends')
        .select('id, user_id, campaign, ref_id, sent_at')
        .eq('shop_id', shop.id)
        .gte('sent_at', new Date(now - 180 * DAY).toISOString())
        .order('id')
        .range(a, b))
      const had = (userId: string, campaign: Campaign, sinceMs = 180 * DAY) =>
        sent.some((s) => s.user_id === userId && s.campaign === campaign && now - new Date(s.sent_at).getTime() < sinceMs)

      // thank_you — first completed order, placed 20–72 hours ago.
      if (st.thank_you) {
        for (const [customerId, orders] of byCustomer) {
          if (sends >= MAX_SENDS_PER_RUN) break
          const first = orders[orders.length - 1]
          const age = now - new Date(first.created_at).getTime()
          if (orders.length !== 1 || age < 20 * 60 * 60 * 1000 || age > 72 * 60 * 60 * 1000) continue
          if (had(customerId, 'thank_you')) continue
          const u = await getUser(customerId)
          if (!u) continue
          const out = await sendMarketing(svc, {
            user: { ...u, email: emailFor(u, orders) }, shop: shopRef, campaign: 'thank_you', refId: first.id,
            subject: `Thanks for ordering from ${shop.name}! 🍩`,
            headline: `Thanks for ordering from ${shop.name}!`,
            body: `We hope you loved it. ${shop.name} makes fresh donuts every morning — come back any time.`,
            cta: { label: 'Order again', href: shopUrl },
            sms: `Thanks for ordering from ${shop.name}! Order again any time: ${shopUrl}`,
          })
          if (out.length) { sends++; tally.thank_you++ }
        }
      }

      // winback — last order 30+ days ago, not won back in the last 60 days.
      if (st.winback) {
        for (const [customerId, orders] of byCustomer) {
          if (sends >= MAX_SENDS_PER_RUN) break
          const last = now - new Date(orders[0].created_at).getTime()
          if (last < 30 * DAY) continue
          if (had(customerId, 'winback', 60 * DAY)) continue
          const u = await getUser(customerId)
          if (!u) continue
          const first = (u.name || '').split(' ')[0]
          const out = await sendMarketing(svc, {
            user: { ...u, email: emailFor(u, orders) }, shop: shopRef, campaign: 'winback', refId: orders[0].id,
            subject: `We miss you at ${shop.name} 🍩`,
            headline: `${first ? `${first}, w` : 'W'}e miss you!`,
            body: `It's been a while since your last order from ${shop.name}. Fresh donuts are waiting — see what's on the menu today.`,
            cta: { label: "See today's menu", href: shopUrl },
            sms: `We miss you at ${shop.name}! Fresh donuts are waiting: ${shopUrl}`,
          })
          if (out.length) { sends++; tally.winback++ }
        }
      }

      // surprise_alert — drops posted in the last 3 hours with boxes left.
      if (st.surprise_alerts) {
        const { data: drops } = await svc
          .from('dd_surprise_drops')
          .select('id, price, worth, quantity, sold, pickup_start, pickup_end, created_at')
          .eq('shop_id', shop.id)
          .eq('status', 'live')
          .gte('created_at', new Date(now - 3 * 60 * 60 * 1000).toISOString())
          .gt('pickup_end', new Date(now).toISOString())
        for (const drop of drops || []) {
          if (drop.sold >= drop.quantity) continue
          const favs = await fetchAllRows<{ user_id: string }>((a, b) => svc.from('dd_favorites').select('user_id').eq('shop_id', shop.id).order('id').range(a, b))
          const recent = [...byCustomer.entries()].filter(([, os]) => now - new Date(os[0].created_at).getTime() < 90 * DAY).map(([id]) => id)
          const audience = [...new Set([...favs.map((f) => f.user_id), ...recent])]
          // One alert a day per customer, across every shop.
          // Audience ids go in the URL: chunked so a big audience can't overflow it.
          const today = await fetchInChunks<{ user_id: string }, string>(audience, (ids) => fetchAllRows<{ user_id: string }>((a, b) => svc
            .from('dd_marketing_sends').select('id, user_id, ref_id')
            .eq('campaign', 'surprise_alert').in('user_id', ids)
            .gte('sent_at', new Date(now - DAY).toISOString())
            .order('id').range(a, b)))
          const alerted = new Set(today.map((t) => t.user_id))
          const pickupWindow = formatPickupWindow(drop.pickup_start, drop.pickup_end, shop.timezone)
          const price = `$${Number(drop.price).toFixed(2)}`
          const worth = drop.worth ? ` (worth $${Number(drop.worth).toFixed(0)}+)` : ''
          const link = `${SITE}/surprise-box/${drop.id}`
          for (const userId of audience) {
            if (sends >= MAX_SENDS_PER_RUN) break
            if (alerted.has(userId)) continue
            const u = await getUser(userId)
            if (!u) continue
            const out = await sendMarketing(svc, {
              user: { ...u, email: emailFor(u, byCustomer.get(userId) ?? []) }, shop: shopRef, campaign: 'surprise_alert', refId: drop.id,
              subject: `🎁 ${shop.name} has Surprise Boxes — ${price}`,
              headline: `Surprise Boxes at ${shop.name}`,
              body: `${shop.name} just posted Surprise Boxes: ${price}${worth}. Pick up ${pickupWindow}. They go fast!`,
              cta: { label: 'Reserve a box', href: link },
              sms: `${shop.name} posted Surprise Boxes: ${price}${worth}, pick up ${pickupWindow}. Reserve: ${link}`,
            })
            if (out.length) { sends++; tally.surprise_alert++; alerted.add(userId) }
          }
        }
      }
    } catch (e) {
      console.error('[cron/marketing] shop', shop.id, e instanceof Error ? e.message : e)
    }
  }

  return NextResponse.json({ sends, ...tally })
}
