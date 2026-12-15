'use client'

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import Navbar from '@/components/Navbar'
import { SurpriseBoxCard, useBoxDistances } from '@/components/SurpriseBoxes'
import type { PublicSurpriseDrop } from '@/lib/surprise-boxes'

// Every shop with Surprise Boxes on sale, nearest first once the browser
// shares a location; soonest pickup first until then.
export default function SurpriseBoxesPage() {
  const [drops, setDrops] = useState<PublicSurpriseDrop[] | null>(null)
  useEffect(() => {
    fetch('/api/surprise-boxes')
      .then((r) => (r.ok ? r.json() : { drops: [] }))
      .then((d) => setDrops(d.drops || []))
      .catch(() => setDrops([]))
  }, [])
  const { located: here, locating, locate, distanceFor } = useBoxDistances(drops, { ask: true })

  const sorted = useMemo(() => {
    const list = (drops || []).map((d) => ({ drop: d, dist: distanceFor(d) }))
    return list.sort((a, b) =>
      a.dist && b.dist
        ? a.dist.miles - b.dist.miles
        : new Date(a.drop.pickup_start).getTime() - new Date(b.drop.pickup_start).getTime(),
    )
     
  }, [drops, distanceFor])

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
              {sorted.map(({ drop, dist }) => (
                <SurpriseBoxCard key={drop.id} drop={drop} showShop distance={dist} fill />
              ))}
            </div>
          )}

          {/* Pitch for shop owners. Terms mirror the box rules: shop sets the
              price and keeps all of it (commission 0, the customer pays the
              $1 service fee), pickup only, no-shows still paid. */}
          <section id="for-shops" style={{
            marginTop: '2.5rem', background: '#1A1A2E', color: 'white', borderRadius: 18,
            padding: '1.75rem 1.25rem',
          }}>
            <div style={{ fontSize: 13, fontWeight: 800, letterSpacing: 0.5, color: '#FFB3D9' }}>🍩 FOR DONUT SHOPS</div>
            <h2 style={{ fontSize: 'clamp(1.3rem, 3.5vw, 1.8rem)', fontWeight: 900, margin: '6px 0 0.5rem' }}>
              Own a donut shop? Sell today&rsquo;s leftovers instead of tossing them.
            </h2>
            <p style={{ margin: '0 0 1.25rem', fontSize: 15, opacity: 0.85, maxWidth: 720 }}>
              Offer Surprise Boxes on DonutDash and turn end-of-day donuts into sales and new customers.
            </p>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12, marginBottom: '1.5rem' }}>
              {[
                ['💵', 'Keep 100% of the box price', 'You set the price. No commission — customers pay a $1 service fee on top.'],
                ['⏱️', 'Posts itself every day', 'Pick how many boxes and your pickup window once. Boxes go on sale automatically.'],
                ['🛍️', 'Pickup only', 'No drivers, no packaging rules. Customers slide to collect at your counter.'],
                ['✅', 'Paid even on no-shows', 'If a customer misses their pickup, you still get paid for the box.'],
              ].map(([icon, title, body]) => (
                <div key={title} style={{ background: 'rgba(255,255,255,0.07)', borderRadius: 12, padding: '0.9rem 1rem' }}>
                  <div style={{ fontSize: 22 }}>{icon}</div>
                  <div style={{ fontWeight: 800, margin: '4px 0 2px' }}>{title}</div>
                  <div style={{ fontSize: 14, opacity: 0.8, lineHeight: 1.45 }}>{body}</div>
                </div>
              ))}
            </div>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
              <Link href="/signup?role=shop_owner" style={{
                background: '#FF1493', color: 'white', padding: '0.8rem 1.6rem', borderRadius: 10,
                fontWeight: 700, textDecoration: 'none',
              }}>
                Join DonutDash
              </Link>
              <Link href="/shop/surprise-boxes" style={{
                color: 'white', padding: '0.8rem 0.5rem', fontWeight: 700, textDecoration: 'underline',
              }}>
                Already on DonutDash? Turn on Surprise Boxes
              </Link>
            </div>
          </section>
        </div>
      </main>
    </div>
  )
}
