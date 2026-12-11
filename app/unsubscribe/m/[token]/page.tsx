// Marketing-email unsubscribe. The link in every DonutDash marketing email
// (lib/marketing.ts) points here; the token is the customer's id signed with
// a server secret, so a link can't be guessed or altered. Order emails are
// not affected — only marketing.

import { createServiceClient } from '@/lib/supabase/server'
import { verifyUnsubscribeToken } from '@/lib/marketing'

interface PageProps {
  params: Promise<{ token: string }>
}

export default async function MarketingUnsubscribePage({ params }: PageProps) {
  const { token } = await params
  const userId = verifyUnsubscribeToken(decodeURIComponent(token))

  let ok = false
  if (userId) {
    const now = new Date().toISOString()
    const { error } = await createServiceClient()
      .from('dd_marketing_consents')
      .upsert({ user_id: userId, email_marketing_opt_out: true, email_opt_out_at: now, updated_at: now }, { onConflict: 'user_id' })
    ok = !error
  }

  return (
    <main style={{ minHeight: '100vh', background: 'linear-gradient(180deg, #FFF0F7 0%, #FFFFFF 100%)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16, fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif' }}>
      <div style={{ background: '#fff', borderRadius: 16, padding: 32, maxWidth: 480, width: '100%', boxShadow: '0 4px 24px rgba(0,0,0,0.08)', textAlign: 'center' }}>
        <div style={{ fontSize: 18, fontWeight: 900, color: '#FF1493', marginBottom: 24 }}>🍩 DonutDash™</div>
        {ok ? (
          <>
            <div style={{ fontSize: 56, marginBottom: 12 }}>✓</div>
            <h1 style={{ fontSize: 22, fontWeight: 800, color: '#1A1A2E', margin: '0 0 8px 0' }}>You&apos;re unsubscribed</h1>
            <p style={{ color: '#6B7280', fontSize: 14, lineHeight: 1.5, margin: 0 }}>
              You won&apos;t get DonutDash deals or reminders by email any more. You&apos;ll still get receipts and updates
              about orders you place.
            </p>
          </>
        ) : (
          <>
            <h1 style={{ fontSize: 22, fontWeight: 800, color: '#1A1A2E', margin: '0 0 8px 0' }}>Link not recognized</h1>
            <p style={{ color: '#6B7280', fontSize: 14, lineHeight: 1.5, margin: 0 }}>
              This unsubscribe link didn&apos;t work. Email{' '}
              <a href="mailto:support@donutdash.app" style={{ color: '#FF1493' }}>support@donutdash.app</a> and we&apos;ll take you off the list.
            </p>
          </>
        )}
      </div>
    </main>
  )
}
