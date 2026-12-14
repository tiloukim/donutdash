import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import Link from 'next/link'
import Navbar from '@/components/Navbar'
import ShopCard from '@/components/ShopCard'
import { createServiceClient } from '@/lib/supabase/server'
import type { Shop } from '@/lib/types'
import { onlineItemPrice } from '@/lib/menu-pricing'
import { getPayConfig } from '@/lib/pay-config'
import { DEFAULT_ETA_LABEL } from '@/lib/eta'
import { MAX_DELIVERY_MILES } from '@/lib/constants'
import { formatPickupWindow } from '@/lib/surprise-boxes'
import { estimateDeliveryEta } from '@/lib/eta'
import { TOWNS, townSlug, shopsServing, servedTowns, type Town } from '@/lib/nearby-towns'
import { optImg } from '@/lib/img'

async function getLiveShops(): Promise<Shop[]> {
  const { data } = await createServiceClient().from('dd_shops').select('*').eq('is_active', true).eq('is_claimed', true)
  return (data || []) as Shop[]
}

/** A served town for this slug, with the shops that deliver there — or null. */
async function getDeliveryTown(slug: string) {
  const town = TOWNS.find((t) => townSlug(t) === slug)
  if (!town) return null
  const serving = shopsServing(town, await getLiveShops())
  return serving.length ? { town, serving } : null
}

// ---- Page content built from each town's own data, so it stays true as
// menus, hours and prices change (and is never the same boilerplate twice).

type HoursRow = { shop_id: string; day_of_week: number; open_time: string; close_time: string; is_closed: boolean }
type ItemRow = { id: string; shop_id: string; name: string; price: number; online_price: number | null; image_url: string | null; category: string | null }
type DropRow = { id: string; shop_id: string; price: number; worth: number | null; quantity: number; sold: number; pickup_start: string; pickup_end: string }

const DAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

function clock(t: string): string {
  const [h, m] = t.split(':').map(Number)
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`
}

/** "Mon–Sun 4:30 AM – 12:30 PM" or "Mon–Fri 5:00 AM – 1:00 PM · Sat 6:00 AM – 12:00 PM · Sun closed". */
function hoursSummary(rows: HoursRow[]): string | null {
  if (!rows.length) return null
  const byDay = new Map(rows.map((r) => [r.day_of_week, r]))
  // Monday-first runs of identical hours.
  const order = [1, 2, 3, 4, 5, 6, 0]
  const label = (d: number) => {
    const r = byDay.get(d)
    return !r || r.is_closed ? 'closed' : `${clock(r.open_time)} – ${clock(r.close_time)}`
  }
  const parts: string[] = []
  let i = 0
  while (i < order.length) {
    let j = i
    while (j + 1 < order.length && label(order[j + 1]) === label(order[i])) j++
    const days = i === j ? DAY_SHORT[order[i]] : `${DAY_SHORT[order[i]]}–${DAY_SHORT[order[j]]}`
    parts.push(`${days} ${label(order[i])}`)
    i = j + 1
  }
  return parts.join(' · ')
}

async function getCityContent(shopIds: string[]) {
  if (!shopIds.length) return { hours: [] as HoursRow[], items: [] as ItemRow[], drops: [] as DropRow[] }
  const svc = createServiceClient()
  const [{ data: hours }, { data: items }, { data: drops }] = await Promise.all([
    svc.from('dd_business_hours').select('shop_id, day_of_week, open_time, close_time, is_closed').in('shop_id', shopIds),
    svc.from('dd_menu_items')
      .select('id, shop_id, name, price, online_price, image_url, category')
      .in('shop_id', shopIds)
      .eq('is_available', true)
      .neq('available_for_online', false)
      .order('sort_order', { ascending: true }),
    svc.from('dd_surprise_drops')
      .select('id, shop_id, price, worth, quantity, sold, pickup_start, pickup_end')
      .in('shop_id', shopIds)
      .eq('status', 'live')
      .gt('pickup_end', new Date().toISOString()),
  ])
  return {
    hours: (hours || []) as HoursRow[],
    items: (items || []) as ItemRow[],
    drops: ((drops || []) as DropRow[]).filter((d) => d.sold < d.quantity),
  }
}

// ISR: pre-render known markets, revalidate hourly, render other cities on demand.
export const revalidate = 3600

// "tyler-tx" -> { city: "tyler", state: "tx" }; multi-word cities keep their spaces.
function parseCitySlug(slug: string): { city: string; state: string } | null {
  const parts = slug.toLowerCase().split('-').filter(Boolean)
  if (parts.length < 2) return null
  const state = parts[parts.length - 1]
  if (state.length !== 2) return null
  return { city: parts.slice(0, -1).join(' '), state }
}

const titleCase = (s: string) => s.replace(/\b\w/g, c => c.toUpperCase())

async function getCityShops(city: string, state: string): Promise<Shop[]> {
  const svc = createServiceClient()
  const { data } = await svc
    .from('dd_shops')
    .select('*')
    .eq('is_active', true)
    .eq('is_claimed', true) // only "on board" shops — hide unclaimed seed listings
    .ilike('city', city)
    .ilike('state', state)
    .order('rating', { ascending: false })
  return (data || []) as Shop[]
}

export async function generateStaticParams() {
  try {
    const svc = createServiceClient()
    const { data } = await svc.from('dd_shops').select('city, state').eq('is_active', true).eq('is_claimed', true)
    const set = new Set<string>()
    for (const s of data || []) {
      if (s.city && s.state) {
        set.add(`${String(s.city).toLowerCase().trim().replace(/\s+/g, '-')}-${String(s.state).toLowerCase().trim()}`)
      }
    }
    // Towns around the shops that they deliver to (lib/nearby-towns).
    const { data: live } = await svc.from('dd_shops').select('lat, lng, city, delivery_radius_miles').eq('is_active', true).eq('is_claimed', true)
    for (const t of servedTowns(live || [])) set.add(townSlug(t))
    return [...set].map(city => ({ city }))
  } catch {
    return []
  }
}

export async function generateMetadata({ params }: { params: Promise<{ city: string }> }): Promise<Metadata> {
  const { city: slug } = await params
  const parsed = parseCitySlug(slug)
  if (!parsed) return { title: 'Donut Shops | DonutDash' }
  const label = `${titleCase(parsed.city)}, ${parsed.state.toUpperCase()}`
  if ((await getCityShops(parsed.city, parsed.state)).length === 0) {
    const dt = await getDeliveryTown(slug)
    if (dt) {
      return {
        title: `Donut Delivery in ${dt.town.name}, ${dt.town.state} | DonutDash`,
        description: `Fresh donuts, kolaches and coffee delivered to ${dt.town.name}, ${dt.town.state} from ${dt.serving.map((s) => s.shop.name).join(' and ')}. Order online for delivery or pickup.`,
        alternates: { canonical: `https://donutdash.app/donuts/${slug}` },
      }
    }
  }
  return {
    title: `Best Donut Shops in ${label} | DonutDash`,
    description: `Order fresh donuts, kolaches, and coffee from local donut shops in ${label}. Donut delivery near you with DonutDash.`,
    alternates: { canonical: `https://donutdash.app/donuts/${slug}` },
  }
}

export default async function CityDonutsPage({ params }: { params: Promise<{ city: string }> }) {
  const { city: slug } = await params
  const parsed = parseCitySlug(slug)
  if (!parsed) notFound()

  const shops = await getCityShops(parsed.city, parsed.state)
  if (shops.length === 0) {
    // Not a shop's home town — maybe a town a shop delivers to.
    const dt = await getDeliveryTown(slug)
    if (!dt) notFound() // Never generate a thin/empty city page.
    return <DeliveryTownPage town={dt.town} serving={dt.serving} />
  }

  const label = `${titleCase(parsed.city)}, ${parsed.state.toUpperCase()}`
  // Orderable (claimed) shops first; unclaimed listings render as "coming soon".
  const ordered = [
    ...shops.filter(s => s.is_claimed !== false),
    ...shops.filter(s => s.is_claimed === false),
  ]
  const orderableCount = shops.filter(s => s.is_claimed !== false).length
  const live = shops.filter(s => s.is_claimed !== false)
  const { hours, items, drops } = await getCityContent(live.map(s => s.id))
  const payCfg = await getPayConfig()
  const cityName = titleCase(parsed.city)

  // Popular items: photographed menu items across the town's shops, a few
  // per shop so one big menu doesn't crowd the rest out.
  const perShop = new Map<string, number>()
  const popular = items.filter((it) => {
    if (!it.image_url) return false
    const n = perShop.get(it.shop_id) ?? 0
    if (n >= 4) return false
    perShop.set(it.shop_id, n + 1)
    return true
  }).slice(0, 8)
  const prices = items.map((it) => onlineItemPrice(it)).filter((p) => p > 0)
  const priceLow = prices.length ? Math.min(...prices) : null
  const shopById = new Map(live.map((s) => [s.id, s]))
  const hoursByShop = new Map(live.map((s) => [s.id, hoursSummary(hours.filter((h) => h.shop_id === s.id))]))
  const earliestOpen = hours.filter((h) => !h.is_closed).map((h) => h.open_time).sort()[0]
  const fees = live.map((s) => s.delivery_fee ?? payCfg.defaultDeliveryFee)
  const feeLow = fees.length ? Math.min(...fees) : payCfg.defaultDeliveryFee
  const radius = Math.max(...live.map((s) => Number((s as Shop & { delivery_radius_miles?: number | null }).delivery_radius_miles ?? MAX_DELIVERY_MILES)), 0) || MAX_DELIVERY_MILES
  // A shop that only delivers inside the free radius has no per-mile part.
  const deliveryLine = radius > payCfg.deliveryFreeMiles
    ? `Delivery starts at $${feeLow.toFixed(2)}, which covers the first ${payCfg.deliveryFreeMiles} miles; it's $${payCfg.deliveryPerExtraMile.toFixed(2)} a mile after that, up to about ${radius} miles from the shop`
    : `Delivery is $${feeLow.toFixed(2)} anywhere within about ${radius} miles of the shop`
  const boxFrom = drops.length ? Math.min(...drops.map((d) => Number(d.price))) : null
  const shopNames = live.map((s) => s.name)
  const nameList = shopNames.length <= 2 ? shopNames.join(' and ') : `${shopNames.slice(0, -1).join(', ')} and ${shopNames[shopNames.length - 1]}`

  const faqs: { q: string; a: string }[] = live.length ? [
    {
      q: `Who delivers donuts in ${label}?`,
      a: `${nameList} ${live.length === 1 ? 'takes' : 'take'} online orders for delivery and pickup in ${label} through DonutDash.`,
    },
    ...(earliestOpen ? [{
      q: `What time do donut shops open in ${cityName}?`,
      a: `The earliest opens at ${clock(earliestOpen)}. ${live.map((s) => hoursByShop.get(s.id) ? `${s.name}: ${hoursByShop.get(s.id)}.` : '').filter(Boolean).join(' ')}`,
    }] : []),
    {
      q: `How much is donut delivery in ${cityName}?`,
      a: `${deliveryLine}. Most orders arrive in ${DEFAULT_ETA_LABEL}.`,
    },
    {
      q: `Can I pick up my order instead of delivery?`,
      a: `Yes. Choose pickup at checkout — there's no delivery fee, and you can order ahead for a set time.`,
    },
    {
      q: `What are Surprise Boxes?`,
      a: boxFrom != null
        ? `Shops in ${cityName} sell their leftover donuts as discounted Surprise Boxes — currently from $${boxFrom.toFixed(2)}. Reserve one online and pick it up in the shop's window.`
        : `Shops sell their leftover donuts at a big discount as Surprise Boxes, posted most days. Reserve one online and pick it up in the shop's window.`,
    },
  ] : []

  // Towns these shops deliver to — links to their delivery pages.
  const deliversTo = TOWNS.filter((t) => t.name.toLowerCase() !== parsed.city && shopsServing(t, live).length > 0)

  const faqLd = faqs.length ? {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: faqs.map((f) => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })),
  } : null

  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    name: `Donut shops in ${label}`,
    itemListElement: ordered.slice(0, 20).map((s, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      name: s.name,
      url: `https://donutdash.app/shops/${s.slug}`,
    })),
  }

  return (
    <>
      <Navbar />
      <main style={{ maxWidth: 1200, margin: '0 auto', padding: '2rem 1.5rem 4rem' }}>
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />
        <nav style={{ fontSize: '0.85rem', color: '#9CA3AF', marginBottom: '1rem' }}>
          <Link href="/" style={{ color: '#9CA3AF', textDecoration: 'none' }}>Home</Link>
          {' / '}
          <Link href="/shops" style={{ color: '#9CA3AF', textDecoration: 'none' }}>Shops</Link>
          {' / '}
          <span style={{ color: '#1A1A2E' }}>{label}</span>
        </nav>
        <h1 style={{ fontFamily: 'var(--font-playfair), Georgia, serif', fontSize: 'clamp(1.8rem, 4vw, 2.6rem)', fontWeight: 800, color: '#1A1A2E', margin: '0 0 0.5rem' }}>
          Donut shops in {label}
        </h1>
        {faqLd && <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(faqLd) }} />}
        <p style={{ color: '#55556A', margin: '0 0 2rem', maxWidth: 720, lineHeight: 1.6, fontSize: '1.02rem' }}>
          {orderableCount > 0
            ? <>Order fresh donuts, kolaches and coffee from {nameList} in {label} — delivered in about {DEFAULT_ETA_LABEL} or ready for pickup.
              {priceLow != null ? ` Menu items start at $${priceLow.toFixed(2)}` : ''}{boxFrom != null ? `, and Surprise Boxes of leftover donuts are just $${boxFrom.toFixed(2)}` : ''}{priceLow != null || boxFrom != null ? '.' : ''}</>
            : `Discover local donut shops in ${label}. These aren't on DonutDash yet — recommend your favorite to help bring it online.`}
        </p>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))', gridAutoRows: '1fr', gap: '1rem' }}>
          {ordered.map(shop => <ShopCard key={shop.id} shop={shop} />)}
        </div>

        {drops.length > 0 && (
          <section style={{ marginTop: '2.5rem', background: 'linear-gradient(135deg, #FF1493 0%, #FF69B4 100%)', color: 'white', borderRadius: 16, padding: '1.25rem 1.5rem' }}>
            <h2 style={{ margin: 0, fontSize: '1.3rem', fontWeight: 800 }}>🎁 Surprise Boxes in {cityName}</h2>
            <ul style={{ margin: '10px 0 12px', paddingLeft: 18, lineHeight: 1.7 }}>
              {drops.map((d) => {
                const s = shopById.get(d.shop_id)
                return s ? (
                  <li key={d.id}>
                    <strong>{s.name}</strong>: ${Number(d.price).toFixed(2)}{d.worth ? ` (worth $${Number(d.worth).toFixed(0)}+)` : ''} · pick up {formatPickupWindow(d.pickup_start, d.pickup_end, (s as Shop & { timezone?: string | null }).timezone)} · {d.quantity - d.sold} left
                  </li>
                ) : null
              })}
            </ul>
            <Link href="/surprise-boxes" style={{ display: 'inline-block', background: 'white', color: '#FF1493', fontWeight: 800, padding: '8px 16px', borderRadius: 10, textDecoration: 'none' }}>
              Reserve a box
            </Link>
          </section>
        )}

        {popular.length > 0 && (
          <section style={{ marginTop: '2.5rem' }}>
            <h2 style={{ fontSize: '1.4rem', fontWeight: 800, color: '#1A1A2E', margin: '0 0 1rem' }}>Popular in {cityName}</h2>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: '0.9rem' }}>
              {popular.map((it) => {
                const s = shopById.get(it.shop_id)
                return (
                  <Link key={it.id} href={`/shops/${s?.slug ?? ''}`} style={{ textDecoration: 'none', color: '#1A1A2E', background: '#fff', border: '1px solid #F1E3EA', borderRadius: 12, overflow: 'hidden' }}>
                    <div style={{ height: 110, background: `#FFF7FB url(${optImg(it.image_url, 384)}) center/contain no-repeat` }} />
                    <div style={{ padding: '8px 10px' }}>
                      <div style={{ fontWeight: 700, fontSize: '0.85rem', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{it.name}</div>
                      <div style={{ fontSize: '0.8rem', color: '#77778A' }}>${onlineItemPrice(it).toFixed(2)} · {s?.name}</div>
                    </div>
                  </Link>
                )
              })}
            </div>
          </section>
        )}

        {live.length > 0 && (
          <section style={{ marginTop: '2.5rem', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '1rem' }}>
            <div style={{ background: '#fff', border: '1px solid #F1E3EA', borderRadius: 14, padding: '1.1rem 1.25rem' }}>
              <h2 style={{ fontSize: '1.15rem', fontWeight: 800, margin: '0 0 0.6rem', color: '#1A1A2E' }}>🕐 Hours</h2>
              {live.map((s) => (
                <p key={s.id} style={{ margin: '0 0 0.5rem', fontSize: '0.9rem', lineHeight: 1.5, color: '#444' }}>
                  <Link href={`/shops/${s.slug}`} style={{ fontWeight: 700, color: '#1A1A2E' }}>{s.name}</Link>
                  {s.address ? <span style={{ color: '#888' }}> · {s.address}</span> : null}
                  <br />{hoursByShop.get(s.id) ?? 'Hours on the shop page'}
                </p>
              ))}
            </div>
            <div style={{ background: '#fff', border: '1px solid #F1E3EA', borderRadius: 14, padding: '1.1rem 1.25rem' }}>
              <h2 style={{ fontSize: '1.15rem', fontWeight: 800, margin: '0 0 0.6rem', color: '#1A1A2E' }}>🚗 Delivery &amp; pickup</h2>
              <ul style={{ margin: 0, paddingLeft: 18, fontSize: '0.9rem', lineHeight: 1.7, color: '#444' }}>
                <li>{deliveryLine}</li>
                <li>Most orders arrive in {DEFAULT_ETA_LABEL}</li>
                <li>Pickup is free — order ahead and skip the line</li>
                <li>Schedule an order for later, even while the shop is closed</li>
              </ul>
            </div>
          </section>
        )}

        {deliversTo.length > 0 && (
          <section style={{ marginTop: '2.5rem' }}>
            <h2 style={{ fontSize: '1.15rem', fontWeight: 800, color: '#1A1A2E', margin: '0 0 0.6rem' }}>We also deliver to</h2>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              {deliversTo.map((t) => (
                <Link key={t.name} href={`/donuts/${townSlug(t)}`} style={{ padding: '6px 12px', borderRadius: 999, border: '1px solid #FFD1E8', background: '#FFF0F7', color: '#FF1493', fontWeight: 600, fontSize: '0.88rem', textDecoration: 'none' }}>
                  {t.name}, {t.state}
                </Link>
              ))}
            </div>
          </section>
        )}

        {faqs.length > 0 && (
          <section style={{ marginTop: '2.5rem', maxWidth: 820 }}>
            <h2 style={{ fontSize: '1.4rem', fontWeight: 800, color: '#1A1A2E', margin: '0 0 0.8rem' }}>Donuts in {cityName}: questions</h2>
            {faqs.map((f) => (
              <details key={f.q} style={{ background: '#fff', border: '1px solid #F1E3EA', borderRadius: 12, padding: '0.8rem 1rem', marginBottom: '0.6rem' }}>
                <summary style={{ fontWeight: 700, cursor: 'pointer', color: '#1A1A2E' }}>{f.q}</summary>
                <p style={{ margin: '0.6rem 0 0', color: '#55556A', lineHeight: 1.6, fontSize: '0.92rem' }}>{f.a}</p>
              </details>
            ))}
          </section>
        )}
      </main>
    </>
  )
}

// ---------- "Donut delivery in <town>" ----------
// A town with no shop of its own that a shop delivers to. Everything specific
// to the town is computed: which shops reach it, how far, the delivery fee
// and time at that distance — so each page says something true and different.
async function DeliveryTownPage({ town, serving }: { town: Town; serving: { shop: Shop; miles: number }[] }) {
  const label = `${town.name}, ${town.state}`
  const payCfg = await getPayConfig()
  const { hours, items, drops } = await getCityContent(serving.map((s) => s.shop.id))
  const shopById = new Map(serving.map((s) => [s.shop.id, s.shop]))
  const hoursByShop = new Map(serving.map((s) => [s.shop.id, hoursSummary(hours.filter((h) => h.shop_id === s.shop.id))]))
  const rows = serving.map(({ shop, miles }) => {
    const base = shop.delivery_fee ?? payCfg.defaultDeliveryFee
    const fee = Math.round((base + Math.max(0, miles - payCfg.deliveryFreeMiles) * payCfg.deliveryPerExtraMile) * 100) / 100
    return { shop, miles, fee, eta: estimateDeliveryEta(miles).label }
  })
  const names = rows.map((r) => r.shop.name)
  const nameList = names.length <= 2 ? names.join(' and ') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
  const cheapest = rows.reduce((a, b) => (b.fee < a.fee ? b : a))
  const perShop = new Map<string, number>()
  const popular = items.filter((it) => {
    if (!it.image_url) return false
    const n = perShop.get(it.shop_id) ?? 0
    if (n >= 4) return false
    perShop.set(it.shop_id, n + 1)
    return true
  }).slice(0, 8)
  const homeCities = [...new Set(serving.map((s) => s.shop.city).filter(Boolean))] as string[]
  const homeLinks = homeCities.map((c) => ({ c, slug: `${c.toLowerCase().trim().replace(/\s+/g, '-')}-${(serving.find((s) => s.shop.city === c)?.shop.state || 'tx').toLowerCase()}` }))
  const boxFrom = drops.length ? Math.min(...drops.map((d) => Number(d.price))) : null

  const faqs = [
    { q: `Who delivers donuts to ${label}?`, a: `${nameList} ${rows.length === 1 ? 'delivers' : 'deliver'} to ${town.name} through DonutDash — ${rows.map((r) => `${r.shop.name} is about ${r.miles.toFixed(1)} miles away`).join(', ')}.` },
    { q: `How much is donut delivery to ${town.name}?`, a: rows.map((r) => `From ${r.shop.name}: about $${r.fee.toFixed(2)} delivery.`).join(' ') + ` Pickup at the shop is free.` },
    { q: `How long does delivery to ${town.name} take?`, a: rows.map((r) => `${r.shop.name}: about ${r.eta}.`).join(' ') },
    ...(rows.some((r) => hoursByShop.get(r.shop.id)) ? [{ q: `When can I order donuts in ${town.name}?`, a: rows.map((r) => hoursByShop.get(r.shop.id) ? `${r.shop.name}: ${hoursByShop.get(r.shop.id)}.` : '').filter(Boolean).join(' ') + ' You can also schedule an order ahead, even while a shop is closed.' }] : []),
    { q: 'What are Surprise Boxes?', a: boxFrom != null
        ? `Leftover donuts sold at a big discount — currently from $${boxFrom.toFixed(2)}. They're pickup only, at the shop.`
        : `Leftover donuts sold at a big discount, posted by shops most days. They're pickup only, at the shop.` },
  ]
  const ld = [
    {
      '@context': 'https://schema.org', '@type': 'ItemList', name: `Donut delivery in ${label}`,
      itemListElement: rows.map((r, i) => ({ '@type': 'ListItem', position: i + 1, name: r.shop.name, url: `https://donutdash.app/shops/${r.shop.slug}` })),
    },
    {
      '@context': 'https://schema.org', '@type': 'FAQPage',
      mainEntity: faqs.map((f) => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })),
    },
  ]
  const card = { background: '#fff', border: '1px solid #F1E3EA', borderRadius: 14, padding: '1.1rem 1.25rem' } as const

  return (
    <>
      <Navbar />
      <main style={{ maxWidth: 1200, margin: '0 auto', padding: '2rem 1.5rem 4rem' }}>
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(ld) }} />
        <nav style={{ fontSize: '0.85rem', color: '#9CA3AF', marginBottom: '1rem' }}>
          <Link href="/" style={{ color: '#9CA3AF', textDecoration: 'none' }}>Home</Link>
          {' / '}
          <Link href="/shops" style={{ color: '#9CA3AF', textDecoration: 'none' }}>Shops</Link>
          {' / '}
          <span style={{ color: '#1A1A2E' }}>{label}</span>
        </nav>
        <h1 style={{ fontFamily: 'var(--font-playfair), Georgia, serif', fontSize: 'clamp(1.8rem, 4vw, 2.6rem)', fontWeight: 800, color: '#1A1A2E', margin: '0 0 0.5rem' }}>
          Donut delivery in {label}
        </h1>
        <p style={{ color: '#55556A', margin: '0 0 2rem', maxWidth: 720, lineHeight: 1.6, fontSize: '1.02rem' }}>
          Get fresh donuts, kolaches and coffee delivered to {town.name} from {nameList}. Delivery from about ${cheapest.fee.toFixed(2)},
          usually in {cheapest.eta} — or order ahead and pick up for free.
        </p>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))', gridAutoRows: '1fr', gap: '1rem' }}>
          {rows.map((r) => <ShopCard key={r.shop.id} shop={r.shop} />)}
        </div>

        <section style={{ ...card, marginTop: '2.5rem' }}>
          <h2 style={{ fontSize: '1.15rem', fontWeight: 800, margin: '0 0 0.6rem', color: '#1A1A2E' }}>🚗 Delivery to {town.name}</h2>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.9rem' }}>
              <thead>
                <tr style={{ textAlign: 'left', color: '#77778A' }}>
                  <th style={{ padding: '6px 8px 6px 0' }}>Shop</th><th>Distance</th><th>Delivery fee</th><th>Time</th><th>Hours</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.shop.id} style={{ borderTop: '1px solid #F1E3EA' }}>
                    <td style={{ padding: '8px 8px 8px 0' }}><Link href={`/shops/${r.shop.slug}`} style={{ fontWeight: 700, color: '#1A1A2E' }}>{r.shop.name}</Link></td>
                    <td>{r.miles.toFixed(1)} mi</td>
                    <td>${r.fee.toFixed(2)}</td>
                    <td>{r.eta}</td>
                    <td style={{ color: '#55556A' }}>{hoursByShop.get(r.shop.id) ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p style={{ margin: '0.7rem 0 0', fontSize: '0.8rem', color: '#9CA3AF' }}>
            Fee and time are for the centre of {town.name}; your exact address is quoted at checkout.
          </p>
        </section>

        {popular.length > 0 && (
          <section style={{ marginTop: '2.5rem' }}>
            <h2 style={{ fontSize: '1.4rem', fontWeight: 800, color: '#1A1A2E', margin: '0 0 1rem' }}>Popular for delivery to {town.name}</h2>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: '0.9rem' }}>
              {popular.map((it) => {
                const s = shopById.get(it.shop_id)
                return (
                  <Link key={it.id} href={`/shops/${s?.slug ?? ''}`} style={{ textDecoration: 'none', color: '#1A1A2E', background: '#fff', border: '1px solid #F1E3EA', borderRadius: 12, overflow: 'hidden' }}>
                    <div style={{ height: 110, background: `#FFF7FB url(${optImg(it.image_url, 384)}) center/contain no-repeat` }} />
                    <div style={{ padding: '8px 10px' }}>
                      <div style={{ fontWeight: 700, fontSize: '0.85rem', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{it.name}</div>
                      <div style={{ fontSize: '0.8rem', color: '#77778A' }}>${onlineItemPrice(it).toFixed(2)} · {s?.name}</div>
                    </div>
                  </Link>
                )
              })}
            </div>
          </section>
        )}

        <section style={{ marginTop: '2.5rem', maxWidth: 820 }}>
          <h2 style={{ fontSize: '1.4rem', fontWeight: 800, color: '#1A1A2E', margin: '0 0 0.8rem' }}>Donut delivery in {town.name}: questions</h2>
          {faqs.map((f) => (
            <details key={f.q} style={{ background: '#fff', border: '1px solid #F1E3EA', borderRadius: 12, padding: '0.8rem 1rem', marginBottom: '0.6rem' }}>
              <summary style={{ fontWeight: 700, cursor: 'pointer', color: '#1A1A2E' }}>{f.q}</summary>
              <p style={{ margin: '0.6rem 0 0', color: '#55556A', lineHeight: 1.6, fontSize: '0.92rem' }}>{f.a}</p>
            </details>
          ))}
        </section>

        {homeLinks.length > 0 && (
          <p style={{ marginTop: '2rem', fontSize: '0.9rem', color: '#77778A' }}>
            See also: {homeLinks.map((h, i) => (
              <span key={h.slug}>{i > 0 ? ' · ' : ''}<Link href={`/donuts/${h.slug}`} style={{ color: '#FF1493' }}>Donut shops in {h.c}</Link></span>
            ))}
          </p>
        )}
      </main>
    </>
  )
}
