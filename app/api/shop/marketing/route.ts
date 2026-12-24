import { NextRequest, NextResponse } from 'next/server'
import { fetchAllRows } from '@/lib/supabase/fetch-all'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { resolveOwnerShop as getActiveShop } from '@/lib/shop-auth'

// Shop portal: automated marketing switches + results for the active shop.
//   GET → { settings, stats: { [campaign]: { sent, came_back } }, emailReady, smsReady }
//   PUT → { winback?, thank_you?, surprise_alerts? }
// "came_back" = customers who placed an order at this shop within 7 days of
// a message from that campaign, in the last 30 days.

const DAY = 24 * 60 * 60 * 1000

async function getShop() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return null
  const svc = createServiceClient()
  const { data: ddUser } = await svc.from('dd_users').select('id, role').eq('auth_id', user.id).single()
  if (!ddUser || (ddUser.role !== 'shop_owner' && ddUser.role !== 'admin')) return null
  const shop = await getActiveShop(svc, ddUser.id)
  return shop ? { shop, svc } : null
}

export async function GET() {
  const ctx = await getShop()
  if (!ctx) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const since = new Date(Date.now() - 30 * DAY).toISOString()

  const [{ data: settings }, sends, orders] = await Promise.all([
    ctx.svc.from('dd_marketing_settings').select('*').eq('shop_id', ctx.shop.id).maybeSingle(),
    fetchAllRows<{ user_id: string; campaign: string; sent_at: string }>((a, b) => ctx.svc.from('dd_marketing_sends')
      .select('user_id, campaign, sent_at').eq('shop_id', ctx.shop.id).gte('sent_at', since).order('id').range(a, b)),
    fetchAllRows<{ customer_id: string | null; created_at: string }>((a, b) => ctx.svc.from('dd_orders').select('customer_id, created_at').eq('shop_id', ctx.shop.id)
      .in('order_type', ['delivery', 'pickup']).neq('status', 'cancelled').gte('created_at', since).order('id').range(a, b)),
  ])

  const stats: Record<string, { sent: number; came_back: number }> = {}
  for (const c of ['winback', 'thank_you', 'surprise_alert']) {
    const mine = (sends || []).filter((s) => s.campaign === c)
    const users = new Set(mine.map((s) => s.user_id))
    const back = [...users].filter((u) => mine.some((s) => s.user_id === u && (orders || []).some((o) =>
      o.customer_id === u &&
      new Date(o.created_at).getTime() > new Date(s.sent_at).getTime() &&
      new Date(o.created_at).getTime() - new Date(s.sent_at).getTime() < 7 * DAY)))
    stats[c] = { sent: mine.length, came_back: back.length }
  }

  return NextResponse.json({
    settings: settings ?? { winback: true, thank_you: true, surprise_alerts: true },
    stats,
    emailReady: !!process.env.MARKETING_POSTAL_ADDRESS,
    smsReady: process.env.MARKETING_SMS_ENABLED === 'true',
  })
}

export async function PUT(req: NextRequest) {
  const ctx = await getShop()
  if (!ctx) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const b = await req.json().catch(() => ({}))
  const { data: cur } = await ctx.svc.from('dd_marketing_settings').select('*').eq('shop_id', ctx.shop.id).maybeSingle()
  const next = {
    shop_id: ctx.shop.id,
    winback: typeof b.winback === 'boolean' ? b.winback : cur?.winback ?? true,
    thank_you: typeof b.thank_you === 'boolean' ? b.thank_you : cur?.thank_you ?? true,
    surprise_alerts: typeof b.surprise_alerts === 'boolean' ? b.surprise_alerts : cur?.surprise_alerts ?? true,
    updated_at: new Date().toISOString(),
  }
  const { error } = await ctx.svc.from('dd_marketing_settings').upsert(next, { onConflict: 'shop_id' })
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ settings: next })
}
