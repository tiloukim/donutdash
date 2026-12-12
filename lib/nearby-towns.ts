// Towns around DonutDash shops, for "donut delivery in <town>" pages
// (/donuts/<town>-tx). A town gets a page only while at least one live shop
// actually delivers there — measured the way checkout measures it (straight-
// line miles against the shop's delivery_radius_miles) — so a page never
// promises delivery that checkout would refuse. Coordinates are the town
// centres from Google's geocoder (2026-12-12). Add towns here as shops open
// in new areas; nothing else needs to change.

import { MAX_DELIVERY_MILES } from '@/lib/constants'

export interface Town { name: string; state: string; lat: number; lng: number }

export const TOWNS: Town[] = [
  { name: 'Whitehouse', state: 'TX', lat: 32.2268, lng: -95.2255 },
  { name: 'Bullard', state: 'TX', lat: 32.1399, lng: -95.3202 },
  { name: 'Noonday', state: 'TX', lat: 32.2356, lng: -95.4067 },
  { name: 'Chapel Hill', state: 'TX', lat: 32.3113, lng: -95.1919 },
  { name: 'New Chapel Hill', state: 'TX', lat: 32.3052, lng: -95.1730 },
  { name: 'Emerald Bay', state: 'TX', lat: 32.1630, lng: -95.4385 },
  { name: 'Teaselville', state: 'TX', lat: 32.1479, lng: -95.4047 },
  { name: 'Lindale', state: 'TX', lat: 32.5157, lng: -95.4094 },
  { name: 'Winona', state: 'TX', lat: 32.4905, lng: -95.1669 },
  { name: 'Arp', state: 'TX', lat: 32.2251, lng: -95.0589 },
  { name: 'Troup', state: 'TX', lat: 32.1446, lng: -95.1205 },
  { name: 'Hideaway', state: 'TX', lat: 32.4904, lng: -95.4575 },
  { name: 'Swan', state: 'TX', lat: 32.4349, lng: -95.3672 },
  { name: 'Owentown', state: 'TX', lat: 32.4357, lng: -95.1962 },
  { name: 'Chandler', state: 'TX', lat: 32.3079, lng: -95.4800 },
  { name: 'Brownsboro', state: 'TX', lat: 32.3024, lng: -95.6136 },
  { name: 'Frankston', state: 'TX', lat: 32.0527, lng: -95.5063 },
  { name: 'Coffee City', state: 'TX', lat: 32.1282, lng: -95.4987 },
  { name: 'Berryville', state: 'TX', lat: 32.0885, lng: -95.4719 },
  { name: 'Jacksonville', state: 'TX', lat: 31.9638, lng: -95.2705 },
  { name: 'Overton', state: 'TX', lat: 32.2746, lng: -94.9786 },
  { name: 'Kilgore', state: 'TX', lat: 32.3863, lng: -94.8758 },
  { name: 'Mineola', state: 'TX', lat: 32.6632, lng: -95.4883 },
  { name: 'Van', state: 'TX', lat: 32.5249, lng: -95.6372 },
  { name: 'Murchison', state: 'TX', lat: 32.2782, lng: -95.7500 },
]

export const townSlug = (t: { name: string; state: string }) =>
  `${t.name.toLowerCase().trim().replace(/\s+/g, '-')}-${t.state.toLowerCase()}`

export function milesBetween(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const R = 3958.8
  const toRad = (d: number) => (d * Math.PI) / 180
  const dLat = toRad(bLat - aLat)
  const dLng = toRad(bLng - aLng)
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(h))
}

export interface ServingShop<S> { shop: S; miles: number }

type GeoShop = { lat: number | null; lng: number | null; city?: string | null; delivery_radius_miles?: number | null }

/** Live shops that deliver to `town`, nearest first. */
export function shopsServing<S extends GeoShop>(town: Town, shops: S[]): ServingShop<S>[] {
  return shops
    .filter((s) => s.lat != null && s.lng != null)
    .map((s) => ({ shop: s, miles: milesBetween(Number(s.lat), Number(s.lng), town.lat, town.lng) }))
    .filter(({ shop, miles }) => miles <= Number(shop.delivery_radius_miles ?? MAX_DELIVERY_MILES))
    .sort((a, b) => a.miles - b.miles)
}

/** Towns that get a page: served by a live shop, and not already the home
 *  city of one (those have their own city page). */
export function servedTowns<S extends GeoShop>(shops: S[]): Town[] {
  const homeCities = new Set(shops.map((s) => (s.city || '').toLowerCase().trim()))
  return TOWNS.filter((t) => !homeCities.has(t.name.toLowerCase()) && shopsServing(t, shops).length > 0)
}
