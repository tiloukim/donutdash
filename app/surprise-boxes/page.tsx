'use client'

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import Navbar from '@/components/Navbar'
import { SurpriseBoxCard } from '@/components/SurpriseBoxes'
import type { PublicSurpriseDrop } from '@/lib/surprise-boxes'

/** Miles between two points. */
function milesBetween(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const R = 3958.8
  const toRad = (d: number) => (d * Math.PI) / 180
  const dLat = toRad(bLat - aLat)
  const dLng = toRad(bLng - aLng)
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(h))
}

/** Google Maps directions to the shop — full address (with state, so "Flint"
 *  isn't read as Flint, MI), falling back to coordinates. */
function directionsUrl(d: PublicSurpriseDrop): string {
  const place = d.shop.address
    ? [d.shop.address, d.shop.city, [d.shop.state, d.shop.zip].filter(Boolean).join(' ')].filter(Boolean).join(', ')
    : ''
  const dest = place || (d.shop.lat != null && d.shop.lng != null ? `${d.shop.lat},${d.shop.lng}` : d.shop.name)
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(dest)}`
}

// Every shop with Surprise Boxes on sale, nearest first once the browser
// shares a location; soonest pickup first until then.
export default function SurpriseBoxesPage() {
  const [drops, setDrops] = useState<PublicSurpriseDrop[] | null>(null)
  const [here, setHere] = useState<{ lat: number; lng: number } | null>(null)
  const [locating, setLocating] = useState(false)

  useEffect(() => {
    fetch('/api/surprise-boxes')
      .then((r) => (r.ok ? r.json() : { drops: [] }))
      .then((d) => setDrops(d.drops || []))
      .catch(() => setDrops([]))
  }, [])

  const locate = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) return
    setLocating(true)
    navigator.geolocation.getCurrentPosition(
      (p) => { setHere({ lat: p.coords.latitude, lng: p.coords.longitude }); setLocating(false) },
      () => setLocating(false),
      { enableHighAccuracy: false, timeout: 10_000, maximumAge: 10 * 60 * 1000 },
    )
  }
  useEffect(() => { locate() }, [])

  // Driving distance by road, from the server. Until it arrives (or if the
  // routing service is down) the straight-line distance stands in, marked "~".
  const [driving, setDriving] = useState<Record<string, { miles: number; minutes: number | null; driving: boolean }>>({})
  useEffect(() => {
    if (!here || !drops || drops.length === 0) return
    let cancelled = false
    fetch('/api/surprise-boxes/distances', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lat: here.lat, lng: here.lng, shop_ids: [...new Set(drops.map((d) => d.shop.id))] }),
    })
      .then((r) => (r.ok ? r.json() : { distances: {} }))
      .then((d) => { if (!cancelled) setDriving(d.distances || {}) })
      .catch(() => {})
    return () => { cancelled = true }
  }, [here, drops])

  const sorted = useMemo(() => {
    const list = (drops || []).map((d) => {
      const road = driving[d.shop.id]
      const straight = here && d.shop.lat != null && d.shop.lng != null
        ? milesBetween(here.lat, here.lng, Number(d.shop.lat), Number(d.shop.lng))
        : null
      return {
        drop: d,
        miles: road ? road.miles : straight,
        minutes: road?.minutes ?? null,
        exact: !!road?.driving,
        // "You're here" goes by the straight line: a driving route from
        // inside the shop can loop out to the road and back (a divided road
        // turned 0.1 mi into 0.6 mi).
        here: straight != null && straight < 0.15,
      }
    })
    return list.sort((a, b) =>
      a.miles != null && b.miles != null
        ? a.miles - b.miles
        : new Date(a.drop.pickup_start).getTime() - new Date(b.drop.pickup_start).getTime(),
    )
  }, [drops, here, driving])

  const fromPrice = drops && drops.length ? Math.min(...drops.map((d) => Number(d.price))) : null

  return (
    <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column' }}>
      <Navbar />
      <main style={{ flex: 1, padding: '1.5rem 1rem 4rem' }}>
        <div style={{ maxWidth: 1100, margin: '0 auto' }}>
          <div style={{
            background: 'linear-gradient(135deg, #FF1493 0%, #FF69B4 100%)', color: 'white',
            borderRadius: 18, padding: '1.5rem 1.25rem', marginBottom: '1.25rem',
          }}>
            <div style={{ fontSize: 13, fontWeight: 800, letterSpacing: 0.5, opacity: 0.9 }}>🎁 SURPRISE BOXES</div>
            <h1 style={{ fontSize: 'clamp(1.5rem, 4vw, 2.2rem)', fontWeight: 900, margin: '6px 0' }}>
              Leftover donuts{fromPrice != null ? ` from $${fromPrice.toFixed(2)}` : ''}
            </h1>
            <p style={{ margin: 0, fontSize: 15, opacity: 0.95 }}>
              Shops pack a box of whatever&rsquo;s left today at a big discount. Reserve it here, pick it up in the
              shop&rsquo;s window, and slide to collect at the counter.
            </p>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 14, color: '#555' }}>
              {here ? '📍 Nearest first' : 'Soonest pickup first'}
            </span>
            {!here && (
              <button
                type="button"
                onClick={locate}
                disabled={locating}
                style={{
                  border: '1.5px solid #FF1493', color: '#FF1493', background: 'white', borderRadius: 999,
                  padding: '6px 14px', fontWeight: 700, fontSize: 13, cursor: locating ? 'wait' : 'pointer',
                }}
              >
                {locating ? 'Finding you…' : '📍 Show nearest'}
              </button>
            )}
          </div>

          {drops === null ? (
            <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap' }}>
              {[0, 1, 2].map((i) => (
                <div key={i} style={{ width: 280, height: 300, background: '#f5f5f5', borderRadius: 14 }} />
              ))}
            </div>
          ) : sorted.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '3rem 1rem' }}>
              <div style={{ fontSize: '3rem' }}>🎁</div>
              <h2 style={{ fontSize: '1.3rem', fontWeight: 800, margin: '0.5rem 0' }}>No Surprise Boxes right now</h2>
              <p style={{ color: '#888', marginBottom: '1.5rem' }}>Shops post new boxes every day — check back later.</p>
              <Link href="/shops" style={{ background: '#FF1493', color: 'white', padding: '0.75rem 2rem', borderRadius: 10, fontWeight: 600 }}>
                Browse shops
              </Link>
            </div>
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: 16 }}>
              {sorted.map(({ drop, miles, minutes, exact, here: atShop }) => (
                <div key={drop.id}>
                  <SurpriseBoxCard drop={drop} showShop />
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 4px 0' }}>
                    {miles != null && (
                      <span style={{
                        flexShrink: 0, background: '#FF1493', color: 'white', fontWeight: 800,
                        fontSize: 15, padding: '5px 12px', borderRadius: 999,
                      }}>
                        {/* Phone GPS indoors is often 50–150 m off, so anything this
                            close means the customer is at the shop. */}
                        {atShop
                          ? '📍 You\'re here'
                          : <>🚗 {exact ? '' : '~'}{miles < 10 ? miles.toFixed(1) : Math.round(miles)} mi{minutes != null ? ` · ${Math.max(1, Math.round(minutes))} min` : ''}</>}
                      </span>
                    )}
                    {/* Opens Google Maps (app or web) with directions to the shop. */}
                    <a
                      href={directionsUrl(drop)}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{ fontSize: 14, color: '#1A73E8', fontWeight: 600, textDecoration: 'underline', lineHeight: 1.35 }}
                    >
                      📍 {drop.shop.address ? `${drop.shop.address}, ` : ''}{drop.shop.city ?? ''} — Directions
                    </a>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </main>
    </div>
  )
}
