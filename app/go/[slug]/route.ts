import { NextRequest, NextResponse } from 'next/server'
import { createServiceClient } from '@/lib/supabase/server'

// Short link printed as the QR code on register receipts
// (donutdash.app/go/<shop slug>). Counts the scan, then opens the shop's page.
// Scans are their own engagement kind (the shop page logs its page_view
// separately, so reusing page_view would count each scan twice):
//   select count(*) from dd_shop_engagement where kind = 'receipt_scan'
export async function GET(req: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  const svc = createServiceClient()
  const { data: shop } = await svc.from('dd_shops').select('id, slug').eq('slug', slug).eq('is_active', true).maybeSingle()
  if (!shop) return NextResponse.redirect(new URL('/', req.url))

  await svc.from('dd_shop_engagement').insert({
    shop_id: shop.id,
    kind: 'receipt_scan',
    path: '/go/receipt',
    referrer: null,
    user_agent: req.headers.get('user-agent')?.slice(0, 200) ?? null,
    was_unclaimed: false,
  }).then(() => {}, () => {})

  const to = new URL(`/shops/${shop.slug}`, req.url)
  to.searchParams.set('utm_source', 'receipt')
  to.searchParams.set('utm_medium', 'qr')
  return NextResponse.redirect(to)
}
