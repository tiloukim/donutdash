'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { formatPickupWindow, type PublicSurpriseDrop } from '@/lib/surprise-boxes'
import { optImg } from '@/lib/img'

export interface BoxDistance {
  /** Driving miles when the routing service answered, straight line otherwise. */
  miles: number
  minutes: number | null
  /** true = by road; false = straight-line stand-in (shown with "~"). */
  exact: boolean
  /** Close enough (straight line) that the customer is at the shop. */
  here: boolean
}

function milesBetween(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const R = 3958.8
  const toRad = (d: number) => (d * Math.PI) / 180
  const dLat = toRad(bLat - aLat)
  const dLng = toRad(bLng - aLng)
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(h))
}

/**
 * Where the customer is and how far each drop's shop is, by road.
 * `ask`: prompt for location (the Surprise Boxes page). Without it the
 * location is only read if the visitor already allowed it, so the home page
 * never pops a permission prompt on arrival.
 */
export function useBoxDistances(drops: PublicSurpriseDrop[] | null, { ask }: { ask: boolean }) {
  const [here, setHere] = useState<{ lat: number; lng: number } | null>(null)
  const [locating, setLocating] = useState(false)
  const [road, setRoad] = useState<Record<string, { miles: number; minutes: number | null; driving: boolean }>>({})

  const locate = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) return
    setLocating(true)
    navigator.geolocation.getCurrentPosition(
      (p) => { setHere({ lat: p.coords.latitude, lng: p.coords.longitude }); setLocating(false) },
      () => setLocating(false),
      { enableHighAccuracy: false, timeout: 10_000, maximumAge: 10 * 60 * 1000 },
    )
  }

  useEffect(() => {
    if (ask) { locate(); return }
    // Only if already granted — permissions API where available.
    const perms = typeof navigator !== 'undefined' ? navigator.permissions : undefined
    if (!perms?.query) return
    perms.query({ name: 'geolocation' as PermissionName })
      .then((st) => { if (st.state === 'granted') locate() })
      .catch(() => {})
     
  }, [ask])

  useEffect(() => {
    if (!here || !drops || drops.length === 0) return
    let cancelled = false
    fetch('/api/surprise-boxes/distances', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lat: here.lat, lng: here.lng, shop_ids: [...new Set(drops.map((d) => d.shop.id))] }),
    })
      .then((r) => (r.ok ? r.json() : { distances: {} }))
      .then((d) => { if (!cancelled) setRoad(d.distances || {}) })
      .catch(() => {})
    return () => { cancelled = true }
  }, [here, drops])

  const distanceFor = (d: PublicSurpriseDrop): BoxDistance | null => {
    if (!here || d.shop.lat == null || d.shop.lng == null) return null
    const straight = milesBetween(here.lat, here.lng, Number(d.shop.lat), Number(d.shop.lng))
    const r = road[d.shop.id]
    return {
      miles: r ? r.miles : straight,
      minutes: r?.minutes ?? null,
      exact: !!r?.driving,
      // A driving route from inside the shop can loop out to the road and
      // back (a divided road turned 0.1 mi into 0.6 mi), so "here" goes by
      // the straight line.
      here: straight < 0.15,
    }
  }

  return { located: !!here, locating, locate, distanceFor }
}

/** "17125 FM 344 West, Flint, TX 75762" — with state, so Google Maps doesn't
 *  read "Flint" as Flint, MI. */
export function shopAddressLine(d: PublicSurpriseDrop): string {
  return [d.shop.address, d.shop.city, [d.shop.state, d.shop.zip].filter(Boolean).join(' ')].filter(Boolean).join(', ')
}

/** Google Maps directions to the shop — by address, falling back to coordinates. */
export function directionsUrl(d: PublicSurpriseDrop): string {
  const place = d.shop.address ? shopAddressLine(d) : ''
  const dest = place || (d.shop.lat != null && d.shop.lng != null ? `${d.shop.lat},${d.shop.lng}` : d.shop.name)
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(dest)}`
}

/**
 * Pink distance badge — "🚗 13 mi · 18 min ›", "📍 You're here", or
 * "🧭 Directions" before the location is known. Tapping it opens Google Maps
 * directions. It sits inside the card's link, so it is a button that opens the
 * map itself rather than a nested <a>.
 */
export function DistancePill({ drop, distance, small }: { drop: PublicSurpriseDrop; distance?: BoxDistance | null; small?: boolean }) {
  return (
    <button
      type="button"
      onClick={(e) => {
        e.preventDefault()
        e.stopPropagation()
        window.open(directionsUrl(drop), '_blank', 'noopener,noreferrer')
      }}
      aria-label={`Directions to ${drop.shop.name}`}
      style={{
        flexShrink: 0, background: '#FF1493', color: 'white', fontWeight: 800, border: 'none', cursor: 'pointer',
        fontSize: small ? 13 : 15, padding: small ? '5px 11px' : '6px 13px', borderRadius: 999, whiteSpace: 'nowrap',
        fontFamily: 'inherit',
      }}
    >
      {!distance
        ? '🧭 Directions'
        : distance.here
          ? '📍 You\'re here'
          : <>🚗 {distance.exact ? '' : '~'}{distance.miles < 10 ? distance.miles.toFixed(1) : Math.round(distance.miles)} mi{distance.minutes != null ? ` · ${Math.max(1, Math.round(distance.minutes))} min` : ''} ›</>}
    </button>
  )
}

/** One Surprise Box drop. `showShop` adds the shop name + photo (home page);
 *  `distance` adds the distance badge next to the box count. */
/** `fill` stretches the card to its grid cell (the /surprise-boxes list);
 *  otherwise it's a fixed-width card for a horizontal row. */
export function SurpriseBoxCard({ drop, showShop, distance, fill }: { drop: PublicSurpriseDrop; showShop?: boolean; distance?: BoxDistance | null; fill?: boolean }) {
  return (
    <Link
      href={`/surprise-box/${drop.id}`}
      style={{
        // A column, so the bottom block can be pinned to the bottom: cards in
        // a row stretch to the tallest, and a shop name or pickup time that
        // wraps no longer pushes one card's Reserve below its neighbour's.
        display: 'flex', flexDirection: 'column', ...(fill ? { width: '100%' } : { minWidth: 260, maxWidth: 320, flex: '0 0 auto' }),
        background: 'white', borderRadius: 14, border: '2px solid #FFD1E8',
        overflow: 'hidden', color: '#1A1A2E', textDecoration: 'none',
      }}
    >
      {showShop && (
        <div style={{
          height: 110,
          background: drop.shop.image_url
            ? `url(${optImg(drop.shop.image_url, 640)}) center/cover no-repeat`
            : 'linear-gradient(135deg, #FF1493 0%, #FF69B4 100%)',
        }} />
      )}
      {showShop && drop.shop.address && (
        <div style={{
          fontSize: 12.5, color: '#555', padding: '8px 16px 0', lineHeight: 1.35,
          whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
        }}>
          📍 {shopAddressLine(drop)}
        </div>
      )}
      <div style={{ padding: '14px 16px', flex: 1, display: 'flex', flexDirection: 'column' }}>
        <div style={{ fontSize: 12, fontWeight: 700, color: '#FF1493', letterSpacing: 0.3 }}>
          🎁 SURPRISE BOX{showShop ? ` · ${drop.shop.name}` : ''}
        </div>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, marginTop: 6 }}>
          <span style={{ fontSize: 24, fontWeight: 800 }}>${drop.price.toFixed(2)}</span>
          {drop.worth != null && (
            <span style={{ fontSize: 14, color: '#888' }}>
              worth <s>${drop.worth.toFixed(0)}+</s>
            </span>
          )}
        </div>
        {drop.note && <div style={{ fontSize: 13, color: '#555', marginTop: 4 }}>{drop.note}</div>}
        <div style={{ fontSize: 13, color: '#555', marginTop: 8 }}>
          🕒 Pick up {formatPickupWindow(drop.pickup_start, drop.pickup_end, drop.shop.timezone)}
        </div>
        <div style={{ fontSize: 13, fontWeight: 700, color: drop.left <= 2 ? '#DC2626' : '#16A34A', marginTop: 8 }}>
          {drop.left} left
        </div>
        {/* Pinned to the bottom, so the row lines up across cards whose
            shop name or pickup time wraps; distance and Reserve share it. */}
        <div style={{ display: 'flex', justifyContent: showShop ? 'space-between' : 'flex-end', alignItems: 'center', gap: 8, marginTop: 'auto', paddingTop: 12 }}>
          {showShop && <DistancePill drop={drop} distance={distance} small />}
          <span style={{
            flexShrink: 0,
            background: '#FF1493', color: 'white', fontWeight: 700, fontSize: 14,
            padding: '8px 14px', borderRadius: 10,
          }}>
            Reserve
          </span>
        </div>
      </div>
    </Link>
  )
}

/**
 * Live Surprise Box drops. Renders nothing when there are none, so it can sit
 * on a page permanently. Pass shopId to show one shop's drop only.
 */
/** `reserveHeight` holds the row's space while it loads, so the sections
 *  below don't jump down when it appears (it collapses if nothing is on sale). */
export default function SurpriseBoxesRow({ shopId, title, reserveHeight }: { shopId?: string; title?: string; reserveHeight?: number }) {
  const [drops, setDrops] = useState<PublicSurpriseDrop[] | null>(null)

  useEffect(() => {
    let cancelled = false
    const url = shopId ? `/api/surprise-boxes?shop_id=${encodeURIComponent(shopId)}` : '/api/surprise-boxes'
    fetch(url)
      .then((r) => (r.ok ? r.json() : { drops: [] }))
      .then((d) => { if (!cancelled) setDrops(d.drops || []) })
      .catch(() => { if (!cancelled) setDrops([]) })
    return () => { cancelled = true }
  }, [shopId])

  // Distance only when the visitor already shared their location — the home
  // page shouldn't open with a permission prompt.
  const { located, distanceFor } = useBoxDistances(drops?.length ? drops : null, { ask: false })
  const list = drops ?? []
  const shown = located
    ? list.slice().sort((a, b) => (distanceFor(a)?.miles ?? Infinity) - (distanceFor(b)?.miles ?? Infinity))
    : list

  if (drops === null) return reserveHeight ? <div style={{ height: reserveHeight }} /> : null
  if (drops.length === 0) return null

  return (
    <section style={{ maxWidth: 1200, margin: '0 auto', width: '100%', padding: '1.25rem 1.5rem 0.5rem' }}>
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 12 }}>
        <h2 style={{ fontSize: '1.25rem', fontWeight: 800, color: '#1A1A2E', margin: '0 0 4px' }}>
          {title ?? '🎁 Surprise Boxes near you'}
        </h2>
        {!shopId && (
          <Link href="/surprise-boxes" style={{ color: '#FF1493', fontWeight: 700, fontSize: 14, whiteSpace: 'nowrap', textDecoration: 'none' }}>
            See all →
          </Link>
        )}
      </div>
      <p style={{ fontSize: 13, color: '#777', margin: '0 0 12px' }}>
        Leftover donuts at a big discount. Pickup only — contents are a surprise.
      </p>
      <div style={{ display: 'flex', gap: 14, overflowX: 'auto', paddingBottom: 8 }}>
        {shown.map((d) => <SurpriseBoxCard key={d.id} drop={d} showShop={!shopId} distance={distanceFor(d)} />)}
      </div>
    </section>
  )
}

/** Pulsing "🎁 Surprise Box $5.99" link to /surprise-boxes, priced from the
 *  cheapest box on sale. Renders nothing while no shop has boxes. */
export function SurpriseBoxPill({ style }: { style?: React.CSSProperties }) {
  const [from, setFrom] = useState<number | null>(null)
  useEffect(() => {
    fetch('/api/surprise-boxes')
      .then((r) => (r.ok ? r.json() : { drops: [] }))
      .then((d: { drops?: { price: number }[] }) => {
        const prices = (d.drops || []).map((x) => Number(x.price))
        setFrom(prices.length ? Math.min(...prices) : null)
      })
      .catch(() => {})
  }, [])
  if (from == null) return null
  return (
    <Link href="/surprise-boxes" className="surprise-tab" style={style}>
      🎁 Surprise Box ${from.toFixed(2)}
    </Link>
  )
}
