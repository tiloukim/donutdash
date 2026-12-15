'use client'

import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import Link from 'next/link'
import Navbar from '@/components/Navbar'
import { SurpriseBoxCard, useBoxDistances } from '@/components/SurpriseBoxes'
import { JOIN_PLAN_KEY, SURPRISE_BOX_FEE, formatBoxFee, type PublicSurpriseDrop } from '@/lib/surprise-boxes'
import { SHOP_LANG_KEY, type ShopLang } from '@/lib/shop-i18n'

// Every shop with Surprise Boxes on sale, nearest first once the browser
// shares a location; soonest pickup first until then.
export default function SurpriseBoxesPage() {
  const [drops, setDrops] = useState<PublicSurpriseDrop[] | null>(null)
  const [fee, setFee] = useState(SURPRISE_BOX_FEE)
  useEffect(() => {
    fetch('/api/surprise-boxes')
      .then((r) => (r.ok ? r.json() : { drops: [] }))
      .then((d) => { setDrops(d.drops || []); if (typeof d.fee === 'number') setFee(d.fee) })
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

          <ForShops fee={fee} />
        </div>
      </main>
    </div>
  )
}

// Pitch for shop owners, in English or Khmer — most of the donut shop owners
// we're talking to read Khmer first. The choice is saved under the same key
// as the shop portal's toggle, so an owner who reads this in Khmer lands in a
// Khmer portal after signing up. Terms mirror the box rules: shop sets the
// price and keeps all of it (commission 0, the customer pays the per-box
// service fee set in Admin → Settings), pickup only, no-shows still paid.
const FOR_SHOPS = {
  en: {
    eyebrow: 'FOR DONUT SHOPS',
    title: 'Own a donut shop? Sell today\u2019s leftovers instead of tossing them.',
    intro: 'Offer Surprise Boxes on DonutDash and turn end-of-day donuts into sales and new customers.',
    points: [
      ['💵', 'Keep 100% of the box price', 'You set the price. No commission — customers pay a {fee} service fee on top.'],
      ['⏱️', 'Posts itself every day', 'Pick how many boxes and your pickup window once. Boxes go on sale automatically.'],
      ['🛍️', 'Pickup only', 'No drivers or delivery. Customers slide to collect at your counter.'],
      ['✅', 'Paid even on no-shows', 'If a customer misses their pickup, you still get paid for the box.'],
    ],
    join: 'Join DonutDash',
    turnOn: 'Already on DonutDash? Turn on Surprise Boxes',
  },
  km: {
    eyebrow: 'សម្រាប់ហាងដូណាត់',
    title: 'មានហាងដូណាត់មែនទេ? លក់ដូណាត់ដែលនៅសល់ថ្ងៃនេះ ជំនួសឲ្យការបោះចោល។',
    intro: 'ដាក់លក់ប្រអប់អច្ឆរិយៈនៅលើ DonutDash ហើយប្រែក្លាយដូណាត់ដែលនៅសល់ពេលចុងថ្ងៃ ទៅជាការលក់ និងអតិថិជនថ្មី។',
    points: [
      ['💵', 'ទទួលបាន 100% នៃតម្លៃប្រអប់', 'អ្នកកំណត់តម្លៃដោយខ្លួនឯង។ គ្មានកម្រៃជើងសាទេ — អតិថិជនបង់ថ្លៃសេវា {fee} បន្ថែម។'],
      ['⏱️', 'ដាក់លក់ដោយស្វ័យប្រវត្តិរៀងរាល់ថ្ងៃ', 'កំណត់ចំនួនប្រអប់ និងម៉ោងមកយកតែម្តងគត់។ ប្រអប់នឹងដាក់លក់ដោយស្វ័យប្រវត្តិ។'],
      ['🛍️', 'មកយកផ្ទាល់តែប៉ុណ្ណោះ', 'គ្មានអ្នកដឹក ឬការដឹកជញ្ជូនទេ។ អតិថិជនអូសដើម្បីទទួលយកនៅបញ្ជររបស់អ្នក។'],
      ['✅', 'នៅតែទទួលបានប្រាក់ ទោះអតិថិជនមិនមកយក', 'បើអតិថិជនមិនមកយកប្រអប់ទេ អ្នកនៅតែទទួលបានប្រាក់សម្រាប់ប្រអប់នោះ។'],
    ],
    join: 'ចូលរួមជាមួយ DonutDash',
    turnOn: 'មាននៅលើ DonutDash រួចហើយ? បើកប្រអប់អច្ឆរិយៈ',
  },
} satisfies Record<ShopLang, unknown>

// The saved choice is read after hydration (English on the server) so the
// first paint matches the server HTML.
function readSavedLang(): ShopLang {
  try {
    return localStorage.getItem(SHOP_LANG_KEY) === 'km' ? 'km' : 'en'
  } catch {
    return 'en'
  }
}
const noSubscribe = () => () => {}

function ForShops({ fee }: { fee: number }) {
  const saved = useSyncExternalStore(noSubscribe, readSavedLang, () => 'en' as ShopLang)
  const [picked, setPicked] = useState<ShopLang | null>(null)
  const lang = picked ?? saved
  const choose = (next: ShopLang) => {
    setPicked(next)
    try { localStorage.setItem(SHOP_LANG_KEY, next) } catch {}
  }
  const c = FOR_SHOPS[lang]
  const km = lang === 'km'

  return (
    <section id="for-shops" lang={km ? 'km' : 'en'} style={{
      marginTop: '2.5rem', background: '#1A1A2E', color: 'white', borderRadius: 18,
      padding: '1.75rem 1.25rem', lineHeight: km ? 1.7 : undefined,
    }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
        <div style={{ fontSize: 13, fontWeight: 800, letterSpacing: km ? 0 : 0.5, color: '#FFB3D9' }}>🍩 {c.eyebrow}</div>
        <div role="group" aria-label="Language" style={{
          display: 'inline-flex', background: 'rgba(255,255,255,0.1)', borderRadius: 999, padding: 3,
        }}>
          {(['en', 'km'] as const).map((l) => (
            <button
              key={l}
              type="button"
              onClick={() => choose(l)}
              aria-pressed={lang === l}
              style={{
                border: 'none', borderRadius: 999, padding: '5px 14px', fontSize: 13, fontWeight: 700,
                cursor: 'pointer', background: lang === l ? '#FF1493' : 'transparent',
                color: lang === l ? 'white' : 'rgba(255,255,255,0.75)',
              }}
            >
              {l === 'en' ? 'English' : 'ខ្មែរ'}
            </button>
          ))}
        </div>
      </div>
      <h2 style={{ fontSize: 'clamp(1.3rem, 3.5vw, 1.8rem)', fontWeight: 900, margin: '8px 0 0.5rem', lineHeight: km ? 1.6 : 1.25 }}>
        {c.title}
      </h2>
      <p style={{ margin: '0 0 1.25rem', fontSize: 15, opacity: 0.85, maxWidth: 720 }}>{c.intro}</p>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12, marginBottom: '1.5rem' }}>
        {c.points.map(([icon, title, body]) => (
          <div key={icon} style={{ background: 'rgba(255,255,255,0.07)', borderRadius: 12, padding: '0.9rem 1rem' }}>
            <div style={{ fontSize: 22 }}>{icon}</div>
            <div style={{ fontWeight: 800, margin: '4px 0 2px' }}>{title}</div>
            <div style={{ fontSize: 14, opacity: 0.8, lineHeight: km ? 1.7 : 1.45 }}>{body.replace('{fee}', formatBoxFee(fee))}</div>
          </div>
        ))}
      </div>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
        <Link href="/signup?role=shop_owner" onClick={() => {
          try { localStorage.setItem(JOIN_PLAN_KEY, 'surprise') } catch {}
        }} style={{
          background: '#FF1493', color: 'white', padding: '0.8rem 1.6rem', borderRadius: 10,
          fontWeight: 700, textDecoration: 'none',
        }}>
          {c.join}
        </Link>
        <Link href="/shop/surprise-boxes" style={{
          color: 'white', padding: '0.8rem 0.5rem', fontWeight: 700, textDecoration: 'underline',
        }}>
          {c.turnOn}
        </Link>
      </div>
    </section>
  )
}
