import { preload } from 'react-dom'
import { unstable_cache } from 'next/cache'
import { createServiceClient } from '@/lib/supabase/server'
import { optImg } from '@/lib/img'
import HomeClient, { type HomeSponsor } from './HomeClient'

// The home page itself is a client component that loads shops after it
// boots, so the sponsor banner — the largest thing on a phone's first screen —
// only appeared several seconds in. This wrapper looks the live sponsors up
// ahead of time: the carousel renders them with the first paint, and the
// browser starts fetching the lead banner image with the HTML. The filter and
// order match /api/shops and sponsorBanners in HomeClient.
export const revalidate = 300

// Cached so the page can be served from the CDN instead of querying per visit.
const sponsorRows = unstable_cache(async () => {
  const { data } = await createServiceClient()
    .from('dd_shops')
    .select('name, slug, sponsor_rank, sponsor_headline, sponsor_banner_url, banner_url, image_url, sponsor_expires_at')
    .eq('is_active', true)
    .eq('is_claimed', true)
    .eq('is_sponsored', true)
  return data ?? []
}, ['home-sponsors'], { revalidate: 300 })

export default async function HomePage() {
  const data = await sponsorRows()
  const sponsors: HomeSponsor[] = data
    .filter((s) => !s.sponsor_expires_at || new Date(s.sponsor_expires_at) > new Date())
    .sort((a, b) => (b.sponsor_rank ?? 0) - (a.sponsor_rank ?? 0))
    .map((s) => ({
      name: s.name, slug: s.slug, sponsor_rank: s.sponsor_rank, sponsor_headline: s.sponsor_headline,
      sponsor_banner_url: s.sponsor_banner_url, banner_url: s.banner_url, image_url: s.image_url,
    }))
  const lead = sponsors[0]
  const banner = lead && (lead.sponsor_banner_url || lead.banner_url || lead.image_url)
  if (banner) preload(optImg(banner, 828), { as: 'image', fetchPriority: 'high' })
  return <HomeClient initialSponsors={sponsors} />
}
