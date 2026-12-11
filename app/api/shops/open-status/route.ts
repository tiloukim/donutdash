import { NextRequest, NextResponse } from 'next/server'
import { isShopOpen } from '@/lib/shop-hours'

// GET /api/shops/open-status?ids=a,b,c
// Open/closed for several shops at once, for the "Open now" line on shop
// cards. `short` is the card-sized wording: "Open until 12:30 PM" or
// "Opens tomorrow at 4:30 AM".
export async function GET(req: NextRequest) {
  const ids = (req.nextUrl.searchParams.get('ids') || '')
    .split(',').map((s) => s.trim()).filter(Boolean).slice(0, 50)
  const out: Record<string, { open: boolean; short: string }> = {}
  await Promise.all(ids.map(async (id) => {
    try {
      const s = await isShopOpen(id)
      out[id] = {
        open: s.open,
        short: s.open ? s.message : (s.message.match(/Opens .*/)?.[0] ?? 'Closed now'),
      }
    } catch { /* leave it out — the card just shows no status */ }
  }))
  return NextResponse.json({ status: out }, { headers: { 'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=120' } })
}
