import { MetadataRoute } from 'next'
import { fetchAllRows } from '@/lib/supabase/fetch-all'
import { createServiceClient } from '@/lib/supabase/server'
import { servedTowns, townSlug } from '@/lib/nearby-towns'

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const baseUrl = 'https://donutdash.app'

  // Static pages
  const staticPages: MetadataRoute.Sitemap = [
    {
      url: baseUrl,
      lastModified: new Date(),
      changeFrequency: 'daily',
      priority: 1,
    },
    {
      // Leftover-donut deals, refreshed daily by the shops.
      url: `${baseUrl}/surprise-boxes`,
      lastModified: new Date(),
      changeFrequency: 'daily',
      priority: 0.9,
    },
    {
      url: `${baseUrl}/shops`,
      lastModified: new Date(),
      changeFrequency: 'daily',
      priority: 0.9,
    },
    {
      url: `${baseUrl}/login`,
      lastModified: new Date(),
      changeFrequency: 'monthly',
      priority: 0.3,
    },
    {
      url: `${baseUrl}/signup`,
      lastModified: new Date(),
      changeFrequency: 'monthly',
      priority: 0.3,
    },
    {
      url: `${baseUrl}/terms`,
      lastModified: new Date(),
      changeFrequency: 'yearly',
      priority: 0.2,
    },
    {
      url: `${baseUrl}/privacy`,
      lastModified: new Date(),
      changeFrequency: 'yearly',
      priority: 0.2,
    },
    {
      url: `${baseUrl}/contractor-agreement`,
      lastModified: new Date(),
      changeFrequency: 'yearly',
      priority: 0.2,
    },
    {
      url: `${baseUrl}/rewards`,
      lastModified: new Date(),
      changeFrequency: 'monthly',
      priority: 0.6,
    },
    {
      url: `${baseUrl}/pass`,
      lastModified: new Date(),
      changeFrequency: 'monthly',
      priority: 0.5,
    },
    {
      url: `${baseUrl}/gift-cards`,
      lastModified: new Date(),
      changeFrequency: 'monthly',
      priority: 0.5,
    },
    {
      url: `${baseUrl}/catering`,
      lastModified: new Date(),
      changeFrequency: 'monthly',
      priority: 0.6,
    },
    {
      url: `${baseUrl}/donut-delivery-tyler-tx`,
      lastModified: new Date(),
      changeFrequency: 'monthly',
      priority: 0.8,
    },
    {
      url: `${baseUrl}/best-donuts-tyler`,
      lastModified: new Date(),
      changeFrequency: 'monthly',
      priority: 0.8,
    },
    {
      url: `${baseUrl}/about`,
      lastModified: new Date(),
      changeFrequency: 'monthly',
      priority: 0.7,
    },
  ]

  // Dynamic shop storefront pages. Only claimed, active shops get a storefront
  // URL — unclaimed listings route to the claim flow, not a real product page,
  // so indexing them would create thin pages. (Fixed: was querying a nonexistent
  // `shops` table + `updated_at` column; the real table is `dd_shops`.)
  let shopPages: MetadataRoute.Sitemap = []
  let cityPages: MetadataRoute.Sitemap = []
  try {
    const supabase = createServiceClient()
    // Paged: seeded unclaimed shops can number in the thousands, and a
    // 1,000-row cut could drop claimed shops from the sitemap.
    const shops = await fetchAllRows<{ slug: string | null; created_at: string | null; is_claimed: boolean | null; city: string | null; state: string | null; lat: number | null; lng: number | null; delivery_radius_miles: number | null }>((a, b) => supabase
      .from('dd_shops')
      .select('slug, created_at, is_claimed, city, state, lat, lng, delivery_radius_miles')
      .eq('is_active', true)
      .order('id')
      .range(a, b))

    if (shops.length) {
      const live = shops.filter((shop) => shop.slug && shop.is_claimed !== false)
      shopPages = live.map((shop) => ({
        url: `${baseUrl}/shops/${shop.slug}`,
        lastModified: new Date(shop.created_at || new Date()),
        changeFrequency: 'daily' as const,
        priority: 0.8,
      }))
      // A "donut shops in <city>" page for every town with a live shop —
      // the same slugs /donuts/[city] pre-renders, so a new town is listed
      // the day its first shop goes live.
      const cities = new Set<string>()
      for (const shop of live) {
        if (shop.city && shop.state) {
          cities.add(`${String(shop.city).toLowerCase().trim().replace(/\s+/g, '-')}-${String(shop.state).toLowerCase().trim()}`)
        }
      }
      // …and a "donut delivery in <town>" page for every nearby town a live
      // shop delivers to (lib/nearby-towns).
      for (const t of servedTowns(live)) cities.add(townSlug(t))
      cityPages = [...cities].map((slug) => ({
        url: `${baseUrl}/donuts/${slug}`,
        lastModified: new Date(),
        changeFrequency: 'daily' as const,
        priority: 0.8,
      }))
    }
  } catch {
    // If DB fetch fails, return static pages only
  }

  return [...staticPages, ...shopPages, ...cityPages]
}
