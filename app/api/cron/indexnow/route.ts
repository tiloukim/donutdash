import { NextRequest, NextResponse } from 'next/server'
import sitemap from '@/app/sitemap'
import { submitToIndexNow } from '@/lib/indexnow'

// Daily (vercel.json): hand every sitemap URL to IndexNow. The sitemap is
// already the list of pages worth indexing — shops, city pages, Surprise
// Boxes — and builds itself from live data, so a new shop or town is
// submitted the day it goes live. Auth: Bearer CRON_SECRET.
export async function GET(req: NextRequest) {
  if (req.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const urls = (await sitemap()).map((e) => e.url)
  const r = await submitToIndexNow(urls)
  if (!r.ok) console.error('[indexnow] submission refused', r.status)
  return NextResponse.json({ submitted: urls.length, status: r.status })
}
