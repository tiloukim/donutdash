import { NextRequest, NextResponse } from 'next/server'
import { fetchAllRows } from '@/lib/supabase/fetch-all'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { canAccessAdminPage } from '@/lib/admin-auth'
import { sendSMS, sendEmail } from '@/lib/sms'

export const dynamic = 'force-dynamic'

const GROUPS = ['drivers', 'customers', 'shop_owners', 'managers'] as const
type Group = typeof GROUPS[number]

const MANAGER_ROLES = ['admin', 'general_manager', 'field_manager', 'marketing_manager']

const GROUP_ROLES: Record<Group, string[]> = {
  drivers: ['driver'],
  customers: ['customer'],
  shop_owners: ['shop_owner'],
  managers: MANAGER_ROLES,
}

function rolesFor(group: Group): string[] {
  return GROUP_ROLES[group]
}

function rolesForGroups(groups: Group[]): string[] {
  return [...new Set(groups.flatMap(rolesFor))]
}

async function requireBroadcaster() {
  const auth = await createClient()
  const { data: { user } } = await auth.auth.getUser()
  if (!user) return { error: 'Unauthorized', status: 401 as const }
  const svc = createServiceClient()
  const { data: caller } = await svc.from('dd_users').select('role').eq('auth_id', user.id).single()
  if (!caller || !canAccessAdminPage(caller.role, '/admin/broadcast')) {
    return { error: 'Forbidden', status: 403 as const }
  }
  return { svc }
}

type Recipient = { email: string | null; phone: string | null; is_active: boolean | null }
function usersIn(svc: ReturnType<typeof createServiceClient>, roles: string[]) {
  return fetchAllRows<Recipient>((a, b) => svc.from('dd_users')
    .select('email, phone, is_active')
    .in('role', roles)
    .order('id')
    .range(a, b))
}

// GET — recipient counts so the UI can show how many will be reached
export async function GET() {
  const gate = await requireBroadcaster()
  if ('error' in gate) return NextResponse.json({ error: gate.error }, { status: gate.status })
  const { svc } = gate

  const tally = async (roles: string[]) => {
    const active = (await usersIn(svc, roles)).filter(u => u.is_active !== false)
    return {
      total: active.length,
      email: active.filter(u => u.email).length,
      phone: active.filter(u => u.phone).length,
    }
  }
  const [drivers, customers, shop_owners, managers] = await Promise.all([
    tally(['driver']), tally(['customer']), tally(['shop_owner']), tally(MANAGER_ROLES),
  ])
  return NextResponse.json({ drivers, customers, shop_owners, managers })
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

function broadcastEmailHtml(subject: string, message: string) {
  return `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;max-width:520px;margin:0 auto;background:#fff;">
    <div style="background:#FF8C00;padding:22px 20px;text-align:center;border-radius:12px 12px 0 0;">
      <h1 style="margin:0;color:#fff;font-size:22px;font-weight:800;">DonutDash&trade;</h1>
    </div>
    <div style="padding:24px 20px;border:1px solid #eee;border-top:none;border-radius:0 0 12px 12px;">
      <h2 style="margin:0 0 14px;color:#222;font-size:19px;">${esc(subject)}</h2>
      <div style="color:#444;font-size:15px;line-height:1.6;">${esc(message).replace(/\n/g, '<br>')}</div>
    </div>
  </div>`
}

async function inChunks<T>(items: T[], size: number, fn: (item: T) => Promise<boolean>) {
  let sent = 0, failed = 0
  for (let i = 0; i < items.length; i += size) {
    const results = await Promise.all(items.slice(i, i + size).map(fn))
    for (const ok of results) ok ? sent++ : failed++
  }
  return { sent, failed }
}

// POST — send the broadcast
export async function POST(req: NextRequest) {
  const gate = await requireBroadcaster()
  if ('error' in gate) return NextResponse.json({ error: gate.error }, { status: gate.status })
  const { svc } = gate

  const { groups, channels, subject, message } = await req.json() as {
    groups: Group[]
    channels: { email?: boolean; sms?: boolean }
    subject?: string
    message?: string
  }

  const selected = Array.isArray(groups) ? groups.filter((g): g is Group => GROUPS.includes(g as Group)) : []
  if (selected.length === 0) return NextResponse.json({ error: 'Pick at least one audience' }, { status: 400 })
  const sendEmailCh = !!channels?.email
  const sendSmsCh = !!channels?.sms
  if (!sendEmailCh && !sendSmsCh) return NextResponse.json({ error: 'Pick at least one channel' }, { status: 400 })
  if (!message || !message.trim()) return NextResponse.json({ error: 'Message is required' }, { status: 400 })
  if (sendEmailCh && (!subject || !subject.trim())) return NextResponse.json({ error: 'Email subject is required' }, { status: 400 })

  // Every recipient, paged: one select stops at 1,000 rows, so a
  // broadcast to customers silently skipped everyone past the first 1,000.
  const recipients = (await usersIn(svc, rolesForGroups(selected))).filter(u => u.is_active !== false)

  const result: { recipients: number; email?: { sent: number; failed: number }; sms?: { sent: number; failed: number } } = {
    recipients: recipients.length,
  }

  if (sendEmailCh) {
    const html = broadcastEmailHtml(subject!, message)
    const targets = recipients.filter(u => u.email)
    result.email = await inChunks(targets, 10, u => sendEmail(u.email as string, subject!, html))
  }
  if (sendSmsCh) {
    const targets = recipients.filter(u => u.phone)
    result.sms = await inChunks(targets, 10, u => sendSMS(u.phone as string, message).then(r => !!r))
  }

  return NextResponse.json({ success: true, ...result })
}
