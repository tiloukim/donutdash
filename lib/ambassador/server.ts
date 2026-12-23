// Server-only request context for ambassador routes. Every route resolves
// the caller here; the service-role client never leaves the server.

import { createHash } from 'crypto'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { AMBASSADOR_ADMIN_PAGE, ambassadorAdminAccess, type AmbassadorAdminAccess } from './access'

export type Svc = ReturnType<typeof createServiceClient>

export const REF_COOKIE = 'dd_amb_ref'          // httpOnly: the code itself
export const REF_PENDING_COOKIE = 'dd_amb_pending' // readable flag: "try to apply after sign-in"
export const VISITOR_COOKIE = 'dd_amb_vid'
export const CHANNEL_COOKIE = 'dd_amb_ch'    // httpOnly: share channel of the last ambassador link (?s=)
export const REF_COOKIE_MAX_AGE = 30 * 24 * 3600

export interface DdUser {
  id: string
  name: string | null
  email: string | null
  phone: string | null
  role: string | null
}

/** The signed-in DonutDash user. Guests (anonymous sessions) only with allowGuest. */
export async function currentUser(opts: { allowGuest?: boolean } = {}): Promise<
  { svc: Svc; user: DdUser; isGuest: boolean } | null
> {
  const supabase = await createClient()
  const { data: { user: authUser } } = await supabase.auth.getUser()
  if (!authUser) return null
  const isGuest = !!authUser.is_anonymous
  if (isGuest && !opts.allowGuest) return null
  const svc = createServiceClient()
  const { data } = await svc
    .from('dd_users')
    .select('id, name, email, phone, role, merged_into')
    .eq('auth_id', authUser.id)
    .maybeSingle()
  if (!data || data.merged_into) return null
  return { svc, user: data as DdUser, isGuest }
}

/** Admin portal caller with their ambassador-page permissions, or null. */
export async function ambassadorAdmin(): Promise<
  { svc: Svc; adminId: string; role: string; access: AmbassadorAdminAccess } | null
> {
  const ctx = await currentUser()
  if (!ctx) return null
  const role = ctx.user.role ?? ''
  let granted: string[] = []
  if (role !== 'admin') {
    const { data } = await ctx.svc
      .from('dd_role_permissions')
      .select('role')
      .eq('page_path', AMBASSADOR_ADMIN_PAGE)
    granted = (data ?? []).map((r: { role: string }) => r.role)
  }
  const access = ambassadorAdminAccess(role, granted)
  if (!access.view) return null
  return { svc: ctx.svc, adminId: ctx.user.id, role, access }
}

/** One-way hash for visitor IPs: enough to count unique clicks, not to identify. */
export function hashIp(ip: string): string {
  const salt = process.env.AMBASSADOR_IP_SALT || 'donutdash-ambassador'
  return createHash('sha256').update(`${salt}:${ip}`).digest('hex').slice(0, 32)
}

/** A database error raised as `AMB_X: message` → just the message, for the UI. */
export function dbMessage(err: { message?: string } | null | undefined, fallback = 'Something went wrong'): string {
  const m = err?.message ?? ''
  const hit = /AMB_[A-Z]+: (.+)$/.exec(m)
  return hit ? hit[1] : fallback
}

/**
 * Record which share channel brought a customer in, once their attribution
 * exists. Best-effort: never fails the caller.
 */
export async function tagAttributionChannel(svc: Svc, customerId: string, channel: string | null | undefined): Promise<void> {
  if (!channel) return
  const { error } = await svc.from('dd_referral_attributions')
    .update({ channel })
    .eq('subject_type', 'customer').eq('customer_id', customerId).is('channel', null)
  if (error) console.warn('[ambassador] channel tag failed', error.message)
}
