'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { formatPickupWindow, type PublicSurpriseDrop } from '@/lib/surprise-boxes'

/** One Surprise Box drop. `showShop` adds the shop name + photo (home page). */
export function SurpriseBoxCard({ drop, showShop }: { drop: PublicSurpriseDrop; showShop?: boolean }) {
  return (
    <Link
      href={`/surprise-box/${drop.id}`}
      style={{
        display: 'block', minWidth: 260, maxWidth: 320, flex: '0 0 auto',
        background: 'white', borderRadius: 14, border: '2px solid #FFD1E8',
        overflow: 'hidden', color: '#1A1A2E', textDecoration: 'none',
      }}
    >
      {showShop && (
        <div style={{
          height: 110,
          background: drop.shop.image_url
            ? `url(${drop.shop.image_url}) center/cover no-repeat`
            : 'linear-gradient(135deg, #FF1493 0%, #FF69B4 100%)',
        }} />
      )}
      <div style={{ padding: '14px 16px' }}>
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
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 12 }}>
          <span style={{ fontSize: 13, fontWeight: 700, color: drop.left <= 2 ? '#DC2626' : '#16A34A' }}>
            {drop.left} left
          </span>
          <span style={{
            background: '#FF1493', color: 'white', fontWeight: 700, fontSize: 14,
            padding: '8px 16px', borderRadius: 10,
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
export default function SurpriseBoxesRow({ shopId, title }: { shopId?: string; title?: string }) {
  const [drops, setDrops] = useState<PublicSurpriseDrop[]>([])

  useEffect(() => {
    let cancelled = false
    const url = shopId ? `/api/surprise-boxes?shop_id=${encodeURIComponent(shopId)}` : '/api/surprise-boxes'
    fetch(url)
      .then((r) => (r.ok ? r.json() : { drops: [] }))
      .then((d) => { if (!cancelled) setDrops(d.drops || []) })
      .catch(() => {})
    return () => { cancelled = true }
  }, [shopId])

  if (drops.length === 0) return null

  return (
    <section style={{ maxWidth: 1200, margin: '0 auto', width: '100%', padding: '1.25rem 1.5rem 0.5rem' }}>
      <h2 style={{ fontSize: '1.25rem', fontWeight: 800, color: '#1A1A2E', margin: '0 0 4px' }}>
        {title ?? '🎁 Surprise Boxes near you'}
      </h2>
      <p style={{ fontSize: 13, color: '#777', margin: '0 0 12px' }}>
        Today&rsquo;s leftover donuts at a big discount. Pickup only — contents are a surprise.
      </p>
      <div style={{ display: 'flex', gap: 14, overflowX: 'auto', paddingBottom: 8 }}>
        {drops.map((d) => <SurpriseBoxCard key={d.id} drop={d} showShop={!shopId} />)}
      </div>
    </section>
  )
}
