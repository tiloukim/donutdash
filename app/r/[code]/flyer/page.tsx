import { notFound } from 'next/navigation'
import QRCode from 'qrcode'
import { createServiceClient } from '@/lib/supabase/server'
import { welcomeOfferForReceipt } from '@/lib/promo'

export const dynamic = 'force-dynamic'

const BASE_URL = process.env.NEXT_PUBLIC_SITE_URL || 'https://donutdash.app'

export const metadata = { robots: { index: false } }

/**
 * /r/<code>/flyer?audience=customers|shops — a printable letter-size flyer
 * for an ambassador's code, with a QR code tagged ?s=flyer so print
 * results show up as their own channel. Includes the paid-promotion
 * disclosure the ambassador agreement requires.
 */
export default async function AmbassadorFlyer({
  params, searchParams,
}: { params: Promise<{ code: string }>; searchParams: Promise<{ audience?: string }> }) {
  const { code: raw } = await params
  const { audience } = await searchParams
  const code = raw.toUpperCase()
  if (!/^[A-Z0-9]{4,20}$/.test(code)) notFound()

  const svc = createServiceClient()
  const { data } = await svc.from('dd_referral_codes')
    .select('is_active, ambassador:dd_ambassadors(name, status)').eq('code', code).maybeSingle()
  const amb = data?.ambassador as unknown as { name: string; status: string } | null
  if (!data?.is_active || amb?.status !== 'approved') notFound()

  const shops = audience === 'shops'
  const firstName = (amb.name || '').trim().split(/\s+/)[0] || 'A friend'
  const url = `${BASE_URL}/r/${encodeURIComponent(code)}?${shops ? 'for=shop&' : ''}s=flyer`
  const qr = await QRCode.toDataURL(url, { width: 840, margin: 1, errorCorrectionLevel: 'M' })
  const offer = shops ? null : await welcomeOfferForReceipt(svc).catch(() => null)

  const headline = shops ? 'List your donut shop on DonutDash' : 'Fresh donuts, delivered'
  const points = shops
    ? ['Online orders & delivery', 'DonutDash POS for your counter', 'Reach new customers nearby']
    : ['Local donut shops near you', 'Delivery or pickup', 'Order in under a minute']

  return (
    <>
      <style>{`
        @page { size: letter; margin: 0; }
        html, body { margin: 0; background: #fff; }
        .dd-footer, nav { display: none !important; }
        .bar { position: fixed; top: 12px; right: 12px; z-index: 10; display: flex; gap: 8px; }
        .bar button, .bar a { padding: 10px 16px; border-radius: 8px; font: 700 14px system-ui; border: 1px solid #ddd; background: #fff; color: #333; text-decoration: none; cursor: pointer; }
        .bar .primary { background: #FF8C00; color: #fff; border-color: #FF8C00; }
        .page { min-height: 100vh; display: flex; align-items: center; justify-content: center; padding: 32px; box-sizing: border-box; background: linear-gradient(135deg,#FFF0F5,#FFFAF0); }
        .card { width: 100%; max-width: 720px; background: #fff; border: 4px solid #FF8C00; border-radius: 28px; padding: 44px 40px; text-align: center; box-sizing: border-box; font-family: system-ui, -apple-system, sans-serif; }
        @media print { .bar { display: none !important; } .page { padding: 0; background: #fff; min-height: auto; } .card { border: none; border-radius: 0; max-width: none; padding: 24px; } }
      `}</style>
      <div className="bar" dangerouslySetInnerHTML={{ __html: `<button class="primary" type="button" onclick="window.print()">🖨 Print flyer</button><a href="/ambassador/dashboard">Back</a>` }} />
      <div className="page">
        <div className="card">
          <div style={{ fontSize: 60 }} aria-hidden>🍩</div>
          <div style={{ fontSize: 14, color: '#FF8C00', fontWeight: 800, letterSpacing: 4 }}>DONUTDASH</div>
          <h1 style={{ fontSize: 42, fontWeight: 900, margin: '6px 0 10px', color: '#1A1A2E', lineHeight: 1.1 }}>{headline}</h1>
          {offer && (
            <div style={{ display: 'inline-block', background: '#FFF8F0', border: '2px dashed #FFB766', borderRadius: 14, padding: '10px 18px', marginBottom: 18 }}>
              <div style={{ fontSize: 13, color: '#92400E', fontWeight: 700 }}>NEW CUSTOMERS</div>
              <div style={{ fontSize: 26, fontWeight: 900, color: '#FF8C00' }}>{offer.headline}</div>
            </div>
          )}
          <div>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={qr} alt={`QR code for ${code}`} width={380} height={380} style={{ width: 380, height: 380 }} />
          </div>
          <div style={{ fontSize: 22, fontWeight: 800, color: '#1A1A2E', marginTop: 12 }}>Scan to {shops ? 'get started' : 'order'}</div>
          <div style={{ fontSize: 15, color: '#888', marginTop: 4 }}>
            or enter code <strong style={{ color: '#FF8C00', letterSpacing: 2 }}>{code}</strong> {shops ? 'when you sign up' : 'at checkout'}
          </div>
          <div style={{ display: 'flex', justifyContent: 'center', gap: 22, marginTop: 24, flexWrap: 'wrap' }}>
            {points.map((p) => <div key={p} style={{ fontSize: 15, fontWeight: 600, color: '#1A1A2E' }}>✓ {p}</div>)}
          </div>
          <div style={{ marginTop: 28, paddingTop: 16, borderTop: '1px solid #FFE8D6', fontSize: 12, color: '#999' }}>
            Shared by {firstName}, a DonutDash ambassador who earns a reward when you {shops ? 'join' : 'order'}. #ad
          </div>
        </div>
      </div>
    </>
  )
}
