// Automated marketing — consent, unsubscribe links and the one function that
// sends a marketing message. Everything marketing goes through sendMarketing
// so the consent rules can't be skipped by a new campaign.
//
// Rules (see supabase/marketing.sql):
//  - Email: any customer with a real address who hasn't unsubscribed. Every
//    email carries an unsubscribe link and the sender's postal address
//    (CAN-SPAM); without MARKETING_POSTAL_ADDRESS set, no email goes out.
//  - SMS: ONLY customers who ticked the separate marketing box, whose number
//    hasn't replied STOP, and only once MARKETING_SMS_ENABLED=true — i.e.
//    after the Telnyx 10DLC campaign is approved for marketing.
//  - Never outside 9 AM – 8 PM shop time (TCPA quiet hours are 8 PM – 8 AM).

import crypto from 'crypto'
import type { createServiceClient } from '@/lib/supabase/server'
import { sendEmail, sendSMS, toE164 } from '@/lib/sms'

type Svc = ReturnType<typeof createServiceClient>

const SITE = 'https://donutdash.app'

import { MARKETING_SMS_WORDING } from '@/lib/marketing-wording'
export { MARKETING_SMS_WORDING }

export type Campaign = 'winback' | 'thank_you' | 'surprise_alert'

// ---------- consent ----------

export async function recordSmsMarketingConsent(
  svc: Svc, userId: string, source: 'signup' | 'checkout' | 'profile', granted: boolean, at?: string,
) {
  const now = new Date().toISOString()
  await svc.from('dd_marketing_consents').upsert({
    user_id: userId,
    sms_marketing: granted,
    sms_marketing_at: granted ? (at || now) : null,
    sms_marketing_source: granted ? source : null,
    sms_marketing_wording: granted ? MARKETING_SMS_WORDING : null,
    updated_at: now,
  }, { onConflict: 'user_id' })
}

/** Guests get a synthesized, undeliverable address — never email those. */
export function isRealEmail(email: string | null | undefined): email is string {
  return !!email && /@/.test(email) && !/@guest\.donutdash\.app$/i.test(email)
}

// ---------- unsubscribe links ----------

function secret(): string {
  return process.env.MARKETING_UNSUB_SECRET || process.env.CRON_SECRET || 'dev-only'
}

export function unsubscribeToken(userId: string): string {
  const sig = crypto.createHmac('sha256', secret()).update(`unsub:${userId}`).digest('base64url').slice(0, 22)
  return `${userId}.${sig}`
}

export function verifyUnsubscribeToken(token: string): string | null {
  const [userId, sig] = token.split('.')
  if (!userId || !sig) return null
  const expected = unsubscribeToken(userId).split('.')[1]
  const a = Buffer.from(sig)
  const b = Buffer.from(expected)
  return a.length === b.length && crypto.timingSafeEqual(a, b) ? userId : null
}

// ---------- quiet hours ----------

export function inSendWindow(timeZone?: string | null, now = new Date()): boolean {
  const hour = Number(now.toLocaleString('en-US', { timeZone: timeZone || 'America/Chicago', hour: 'numeric', hour12: false }))
  return hour >= 9 && hour < 20
}

// ---------- sending ----------

export interface MarketingTarget {
  user: { id: string; email: string | null; phone: string | null; name: string | null }
  shop: { id: string; name: string; slug: string }
  campaign: Campaign
  refId?: string | null
  subject: string
  /** Headline + body for the email; the footer is added here. */
  headline: string
  body: string
  cta: { label: string; href: string }
  /** The text message. "Reply STOP to opt out" is appended here. */
  sms: string
}

/** Sends by every channel the customer allows; logs each send. Returns the
 *  channels actually used. */
export async function sendMarketing(svc: Svc, t: MarketingTarget): Promise<('email' | 'sms')[]> {
  const sent: ('email' | 'sms')[] = []
  const { data: consent } = await svc
    .from('dd_marketing_consents')
    .select('sms_marketing, email_marketing_opt_out')
    .eq('user_id', t.user.id)
    .maybeSingle()

  // Email
  const postal = process.env.MARKETING_POSTAL_ADDRESS
  if (postal && isRealEmail(t.user.email) && !consent?.email_marketing_opt_out) {
    const unsub = `${SITE}/unsubscribe/m/${unsubscribeToken(t.user.id)}`
    const html = `
      <div style="font-family:sans-serif;max-width:520px;margin:0 auto;padding:20px;color:#1A1A2E;">
        <h2 style="color:#FF1493;margin:0 0 10px;">${t.headline}</h2>
        <p style="font-size:15px;line-height:1.6;margin:0 0 18px;">${t.body}</p>
        <a href="${t.cta.href}" style="display:inline-block;padding:12px 24px;background:#FF1493;color:#fff;text-decoration:none;border-radius:10px;font-weight:700;">${t.cta.label}</a>
        <p style="font-size:11px;color:#999;margin-top:28px;line-height:1.5;">
          You're getting this because you've ordered from ${t.shop.name} on DonutDash.
          <a href="${unsub}" style="color:#999;">Unsubscribe from marketing emails</a>.<br/>
          DonutDash Technologies LLC · ${postal}
        </p>
      </div>`
    if (await sendEmail(t.user.email, t.subject, html)) {
      await svc.from('dd_marketing_sends').insert({ user_id: t.user.id, shop_id: t.shop.id, campaign: t.campaign, channel: 'email', ref_id: t.refId ?? null })
      sent.push('email')
    }
  }

  // SMS — off until the Telnyx campaign covers marketing. The opt-in promises
  // "up to 4 msgs/month", so that is enforced here, not just hoped for.
  let underCap = false
  if (process.env.MARKETING_SMS_ENABLED === 'true' && consent?.sms_marketing && t.user.phone) {
    const { count } = await svc
      .from('dd_marketing_sends')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', t.user.id)
      .eq('channel', 'sms')
      .gte('sent_at', new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString())
    underCap = (count ?? 0) < 4
  }
  if (underCap && t.user.phone) {
    const phone = toE164(t.user.phone)
    if (phone) {
      const { data: stopped } = await svc.from('dd_sms_opt_outs').select('phone').eq('phone', phone).maybeSingle()
      if (!stopped) {
        const ok = await sendSMS(phone, `DonutDash: ${t.sms} Reply STOP to opt out.`)
        if (ok) {
          await svc.from('dd_marketing_sends').insert({ user_id: t.user.id, shop_id: t.shop.id, campaign: t.campaign, channel: 'sms', ref_id: t.refId ?? null })
          sent.push('sms')
        }
      }
    }
  }
  return sent
}
