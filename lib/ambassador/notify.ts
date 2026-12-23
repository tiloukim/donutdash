// Ambassador notifications: drains dd_ambassador_notifications (filled by
// database triggers — see migration 0002) into email and web push.
//
// Transactional messages (application received / approved / rejected /
// suspended, payout sent) always email. Commission, level, challenge, hold
// and announcement messages respect the ambassador's email/push settings.
// Every message also stays in the dashboard's in-app feed.

import { sendEmail, notifyAdmins } from '@/lib/sms'
import { sendPushToUser } from '@/lib/push-server'
import type { createServiceClient } from '@/lib/supabase/server'

type Svc = ReturnType<typeof createServiceClient>
type Lang = 'en' | 'km'

export type NotificationKind =
  | 'application_received' | 'approved' | 'rejected' | 'suspended' | 'commission'
  | 'payout_paid' | 'level_up' | 'challenge_completed' | 'held' | 'announcement'

export interface NotificationRow {
  id: number
  ambassador_id: string
  kind: NotificationKind
  payload: Record<string, unknown>
  created_at: string
  attempts: number
}

interface AmbassadorContact {
  id: string
  name: string
  email: string
  user_id: string | null
  notify_email: boolean
  notify_push: boolean
  lang: Lang
}

const TRANSACTIONAL: NotificationKind[] = ['application_received', 'approved', 'rejected', 'suspended', 'payout_paid']

const money = (cents: unknown) => `$${(Number(cents || 0) / 100).toFixed(2)}`
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!))

export interface Rendered { title: string; body: string; url: string }

/** The words for one notification (or one batch of commissions). Pure — unit-tested. */
export function renderNotification(kind: NotificationKind, payload: Record<string, unknown>, lang: Lang, firstName: string, batch?: { count: number; cents: number }): Rendered {
  const km = lang === 'km'
  const dash = '/ambassador/dashboard'
  switch (kind) {
    case 'application_received':
      return km
        ? { title: 'យើងបានទទួលពាក្យសុំរបស់អ្នក', body: `សូមអរគុណ ${firstName}! យើងនឹងពិនិត្យពាក្យសុំរបស់អ្នក ហើយឆ្លើយតបក្នុងរយៈពេលពីរបីថ្ងៃ។`, url: '/ambassador' }
        : { title: 'We got your ambassador application', body: `Thanks, ${firstName}! We'll review your application and get back to you within a few days.`, url: '/ambassador' }
    case 'approved':
      return km
        ? { title: 'អ្នកត្រូវបានអនុម័តជាឯកអគ្គរដ្ឋទូត DonutDash 🎉', body: 'តំណ និងកូដ QR ផ្ទាល់ខ្លួនរបស់អ្នករួចរាល់ហើយ។ សូមបំពេញទម្រង់ W-9 និងវិធីទទួលប្រាក់ ដើម្បីអាចទទួលប្រាក់បាន។', url: dash }
        : { title: payload.reinstated ? 'Your ambassador account is active again' : "You're a DonutDash ambassador 🎉",
            body: 'Your personal link and QR code are ready. Add your W-9 and payout method so we can pay you.', url: dash }
    case 'rejected':
      return km
        ? { title: 'ពាក្យសុំឯកអគ្គរដ្ឋទូតរបស់អ្នក', body: `យើងមិនអាចអនុម័តពាក្យសុំរបស់អ្នកនៅពេលនេះបានទេ។${payload.reason ? ` ${payload.reason}` : ''} អ្នកអាចដាក់ពាក្យម្ដងទៀតនៅពេលក្រោយ។`, url: '/ambassador' }
        : { title: 'About your ambassador application', body: `We can't approve your application right now.${payload.reason ? ` ${payload.reason}` : ''} You're welcome to apply again later.`, url: '/ambassador' }
    case 'suspended':
      return km
        ? { title: 'គណនីឯកអគ្គរដ្ឋទូតរបស់អ្នកត្រូវបានផ្អាក', body: `${payload.reason ? `${payload.reason} ` : ''}សូមទាក់ទងមកយើង ប្រសិនបើអ្នកមានសំណួរ។`, url: dash }
        : { title: 'Your ambassador account is paused', body: `${payload.reason ? `${payload.reason} ` : ''}Contact us if you have questions.`, url: dash }
    case 'commission': {
      const n = batch?.count ?? 1
      const cents = batch?.cents ?? Number(payload.amount_cents || 0)
      return km
        ? { title: `អ្នកទទួលបាន ${money(cents)} 🍩`, body: n > 1 ? `កម្រៃជើងសារថ្មីចំនួន ${n}។ វានឹងអាចទូទាត់បានបន្ទាប់ពីរយៈពេលរង់ចាំ។` : `${payload.description ?? 'កម្រៃជើងសារថ្មី'}។ វានឹងអាចទូទាត់បានបន្ទាប់ពីរយៈពេលរង់ចាំ។`, url: dash }
        : { title: `You earned ${money(cents)} 🍩`, body: n > 1 ? `${n} new commissions. They become payable after the pending period.` : `${payload.description ?? 'New commission'}. It becomes payable after the pending period.`, url: dash }
    }
    case 'payout_paid':
      return km
        ? { title: `យើងបានផ្ញើប្រាក់ ${money(payload.amount_cents)} ជូនអ្នក`, body: `ការបើកប្រាក់របស់អ្នកត្រូវបានផ្ញើតាម ${payload.method ?? 'វិធីដែលអ្នកបានជ្រើសរើស'}។ សូមអរគុណដែលបានផ្សព្វផ្សាយ DonutDash!`, url: dash }
        : { title: `We sent you ${money(payload.amount_cents)}`, body: `Your payout was sent by ${payload.method ?? 'your chosen method'}. Thanks for spreading the word about DonutDash!`, url: dash }
    case 'level_up':
      return km
        ? { title: `អ្នកឡើងដល់កម្រិត ${payload.level}! 🏅`, body: `អតិថិជនថ្មី ${payload.referrals} នាក់ក្នុងខែនេះ។ បន្តទៀត!`, url: dash }
        : { title: `You reached ${payload.level}! 🏅`, body: `${payload.referrals} new customers this month. Keep it going!`, url: dash }
    case 'challenge_completed':
      return km
        ? { title: `បញ្ចប់បញ្ហាប្រឈម៖ ប្រាក់រង្វាន់ ${money(payload.amount_cents)} 🎯`, body: String(payload.description ?? ''), url: dash }
        : { title: `Challenge complete: ${money(payload.amount_cents)} bonus 🎯`, body: String(payload.description ?? ''), url: dash }
    case 'held':
      return km
        ? { title: 'កម្រៃជើងសារមួយកំពុងត្រូវបានពិនិត្យ', body: `កម្រៃជើងសារ ${money(payload.amount_cents)} កំពុងត្រូវបានពិនិត្យជាប្រចាំ។ យើងនឹងដោះលែងវាបន្ទាប់ពីពិនិត្យរួច។`, url: dash }
        : { title: 'A commission is being reviewed', body: `A ${money(payload.amount_cents)} commission is in a routine review. We'll release it once it's checked.`, url: dash }
    case 'announcement':
      return { title: String(payload.title ?? 'DonutDash ambassador news'), body: String(payload.body ?? ''), url: String(payload.link_url || dash) }
  }
}

function emailHtml(r: Rendered, base: string, name: string): string {
  const href = r.url.startsWith('http') ? r.url : `${base}${r.url}`
  return `<!doctype html><html><body style="margin:0;background:#FFF8F0;font-family:-apple-system,Segoe UI,Roboto,sans-serif">
<table width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px">
<table width="100%" style="max-width:520px;background:#fff;border-radius:16px;padding:28px" cellpadding="0" cellspacing="0">
<tr><td style="font-size:22px;font-weight:800;color:#FF8C00">🍩 DonutDash Ambassadors</td></tr>
<tr><td style="padding-top:18px;font-size:18px;font-weight:700;color:#1A1A2E">${esc(r.title)}</td></tr>
<tr><td style="padding-top:10px;font-size:15px;line-height:1.55;color:#444">Hi ${esc(name)},<br><br>${esc(r.body).replace(/\n/g, '<br>')}</td></tr>
<tr><td style="padding-top:22px"><a href="${esc(href)}" style="display:inline-block;background:#FF8C00;color:#fff;text-decoration:none;font-weight:700;padding:12px 20px;border-radius:10px">Open my dashboard</a></td></tr>
<tr><td style="padding-top:24px;font-size:12px;color:#999">You can change which emails you get under Settings on your ambassador dashboard.</td></tr>
</table></td></tr></table></body></html>`
}

/**
 * Sends everything due. Commission notices for one ambassador are combined
 * into a single message per run. Returns counts for the cron log.
 */
export async function drainAmbassadorNotifications(svc: Svc, limit = 200): Promise<{ sent: number; failed: number }> {
  const base = process.env.NEXT_PUBLIC_SITE_URL || 'https://donutdash.app'
  const { data: rows, error } = await svc
    .from('dd_ambassador_notifications')
    .select('id, ambassador_id, kind, payload, created_at, attempts')
    .is('sent_at', null).lt('attempts', 5)
    .order('created_at').limit(limit)
  if (error || !rows?.length) return { sent: 0, failed: 0 }

  const ids = [...new Set(rows.map((r) => r.ambassador_id))]
  const { data: people } = await svc.from('dd_ambassadors')
    .select('id, name, email, user_id, notify_email, notify_push, lang').in('id', ids)
  const byId = new Map((people ?? []).map((p) => [p.id, p as AmbassadorContact]))

  let sent = 0, failed = 0
  const groups = new Map<string, NotificationRow[]>()
  for (const r of rows as NotificationRow[]) {
    const list = groups.get(r.ambassador_id) ?? []
    list.push(r)
    groups.set(r.ambassador_id, list)
  }

  for (const [ambId, list] of groups) {
    const who = byId.get(ambId)
    const commissions = list.filter((r) => r.kind === 'commission')
    const others = list.filter((r) => r.kind !== 'commission')
    const jobs: { rows: NotificationRow[]; kind: NotificationKind; payload: Record<string, unknown>; batch?: { count: number; cents: number } }[] =
      others.map((r) => ({ rows: [r], kind: r.kind, payload: r.payload }))
    if (commissions.length) {
      jobs.push({
        rows: commissions, kind: 'commission', payload: commissions[0].payload,
        batch: { count: commissions.length, cents: commissions.reduce((n, r) => n + Number(r.payload.amount_cents || 0), 0) },
      })
    }

    for (const job of jobs) {
      const rowIds = job.rows.map((r) => r.id)
      try {
        if (who) {
          const first = (who.name || '').trim().split(/\s+/)[0] || 'there'
          const r = renderNotification(job.kind, job.payload, who.lang === 'km' ? 'km' : 'en', first, job.batch)
          const wantEmail = TRANSACTIONAL.includes(job.kind) || (who.notify_email && (job.kind !== 'announcement' || job.payload.email === true))
          if (wantEmail && who.email) await sendEmail(who.email, r.title, emailHtml(r, base, first))
          if (who.notify_push && who.user_id) await sendPushToUser(who.user_id, { title: r.title, body: r.body, url: r.url, tag: `amb-${job.kind}` })
          if (job.kind === 'application_received') {
            await notifyAdmins(`New ambassador application: ${who.name} (${who.email}). Review at ${base}/admin/ambassadors`)
          }
        }
        await svc.from('dd_ambassador_notifications').update({ sent_at: new Date().toISOString() }).in('id', rowIds)
        sent += rowIds.length
      } catch (e) {
        failed += rowIds.length
        const msg = e instanceof Error ? e.message : String(e)
        for (const r of job.rows) {
          await svc.from('dd_ambassador_notifications').update({ attempts: r.attempts + 1, last_error: msg.slice(0, 500) }).eq('id', r.id)
        }
      }
    }
  }
  return { sent, failed }
}
