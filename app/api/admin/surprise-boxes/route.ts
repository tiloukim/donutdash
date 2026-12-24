import { NextRequest, NextResponse } from 'next/server'
import { fetchAllRows } from '@/lib/supabase/fetch-all'
import { DEFAULT_TIMEZONE, zonedMidnightUtc, zonedParts } from '@/lib/timezone'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { canAccessAdminPortal } from '@/lib/admin-auth'
import { DROP_COLUMNS } from '@/lib/surprise-boxes'
import { applySurpriseAction, ensureDailyDrop, type SurpriseSettings } from '@/lib/surprise-boxes-server'

export const dynamic = 'force-dynamic'

// Admin: Surprise Boxes across every shop.
//   GET    ?days=7&shop_id=   → shops (daily settings + what is on sale), reservations, totals
//   PUT    { shop_id, enabled, daily_quantity, price, worth, start, end, note } → save a shop's daily boxes
//   PATCH  { shop_id, ...action } → same actions as the shop portal (applySurpriseAction)

const ROLES = ['admin', 'general_manager', 'field_manager']

async function authorize() {
  const auth = await createClient()
  const { data: { user } } = await auth.auth.getUser()
  if (!user) return null
  const svc = createServiceClient()
  const { data: ddUser } = await svc.from('dd_users').select('role').eq('auth_id', user.id).maybeSingle()
  if (!ddUser || !canAccessAdminPortal(ddUser.role) || !ROLES.includes(ddUser.role)) return null
  return svc
}

const money = (v: unknown) => Math.round(Number(v || 0) * 100) / 100

export async function GET(req: NextRequest) {
  const svc = await authorize()
  if (!svc) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })

  const days = Math.min(Math.max(Number(req.nextUrl.searchParams.get('days')) || 7, 1), 90)
  const shopFilter = req.nextUrl.searchParams.get('shop_id')

  const [{ data: shops }, { data: settings }, { data: live }] = await Promise.all([
    svc.from('dd_shops').select('id, name, city, timezone, paused').eq('is_claimed', true).order('name'),
    svc.from('dd_surprise_settings').select('*'),
    svc.from('dd_surprise_drops').select(DROP_COLUMNS).eq('status', 'live').gt('pickup_end', new Date().toISOString()),
  ])

  // Totals cover the month so far; reservations cover the chosen days.
  // Today / week (Monday) / month start at midnight Central, not UTC.
  const z = zonedParts(new Date(), DEFAULT_TIMEZONE)
  const dayStart = zonedMidnightUtc(z.year, z.month, z.day, DEFAULT_TIMEZONE)
  const weekStart = zonedMidnightUtc(z.year, z.month, z.day - ((z.weekday + 6) % 7), DEFAULT_TIMEZONE)
  const monthStart = zonedMidnightUtc(z.year, z.month, 1, DEFAULT_TIMEZONE)
  const since = new Date(Math.min(monthStart.getTime(), Date.now() - days * 24 * 60 * 60 * 1000)).toISOString()
  // Paged: these feed what each shop is owed, so they must not stop at 1,000.
  /* eslint-disable @typescript-eslint/no-explicit-any */
  let orders: any[]
  try {
    orders = await fetchAllRows<any>((a, b) => {
      let oq = svc
        .from('dd_orders')
        .select('id, short_code, shop_id, surprise_drop_id, status, customer_name, customer_phone, subtotal, service_fee, tax, total, refund_amount, created_at, updated_at, dd_order_items(quantity), surprise_drop:dd_surprise_drops(pickup_start, pickup_end)')
        .not('surprise_drop_id', 'is', null)
        .neq('status', 'pending')
        .gte('created_at', since)
      if (shopFilter) oq = oq.eq('shop_id', shopFilter)
      return oq.order('created_at', { ascending: false }).order('id').range(a, b)
    })
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 })
  }
  /* eslint-enable @typescript-eslint/no-explicit-any */

  const now = Date.now()
  const periods = { today: dayStart.getTime(), week: weekStart.getTime(), month: monthStart.getTime() }
  const totals = Object.fromEntries(Object.entries(periods).map(([k, from]) => {
    const inP = (orders || []).filter((o) => new Date(o.created_at).getTime() >= from)
    const kept = inP.filter((o) => o.status !== 'cancelled')
    const boxes = (o: { dd_order_items: { quantity: number }[] | null }) =>
      (o.dd_order_items || []).reduce((n, i) => n + (i.quantity || 0), 0)
    return [k, {
      orders: kept.length,
      boxes: kept.reduce((n, o) => n + boxes(o), 0),
      shop_owed: money(kept.reduce((n, o) => n + Number(o.subtotal || 0), 0)),
      fees: money(kept.reduce((n, o) => n + Number(o.service_fee || 0), 0)),
      tax: money(kept.reduce((n, o) => n + Number(o.tax || 0), 0)),
      picked_up: kept.filter((o) => o.status === 'picked_up').length,
      no_shows: kept.filter((o) => o.status === 'no_show').length,
      refunds: inP.filter((o) => o.status === 'cancelled').length,
      refunded: money(inP.reduce((n, o) => n + Number(o.refund_amount || 0), 0)),
    }]
  }))

  const reservationsSince = now - days * 24 * 60 * 60 * 1000
  return NextResponse.json({
    shops: (shops || []).map((s) => ({
      ...s,
      settings: (settings || []).find((x) => x.shop_id === s.id) ?? null,
      live: (live || []).find((d) => d.shop_id === s.id) ?? null,
    })),
    reservations: (orders || []).filter((o) => new Date(o.created_at).getTime() >= reservationsSince),
    totals,
  })
}

export async function PUT(req: NextRequest) {
  const svc = await authorize()
  if (!svc) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  const b = await req.json().catch(() => ({}))

  const { data: shop } = await svc.from('dd_shops').select('id, timezone').eq('id', b.shop_id ?? '').maybeSingle()
  if (!shop) return NextResponse.json({ error: 'Shop not found' }, { status: 404 })

  const price = money(b.price)
  const worth = b.worth == null || b.worth === '' ? null : money(b.worth)
  const qty = Math.floor(Number(b.daily_quantity))
  if (!(price >= 1 && price <= 200)) return NextResponse.json({ error: 'Box price must be between $1 and $200.' }, { status: 400 })
  if (worth != null && !(worth > price)) return NextResponse.json({ error: '"Worth" should be more than the price.' }, { status: 400 })
  if (!(qty >= 1 && qty <= 100)) return NextResponse.json({ error: 'Boxes per day must be between 1 and 100.' }, { status: 400 })
  if (!/^\d{2}:\d{2}$/.test(b.start ?? '') || !/^\d{2}:\d{2}$/.test(b.end ?? '') || b.end <= b.start) {
    return NextResponse.json({ error: 'Choose a pickup time that ends after it starts.' }, { status: 400 })
  }

  const row: SurpriseSettings = {
    shop_id: shop.id, enabled: !!b.enabled, daily_quantity: qty, price, worth,
    start_time: `${b.start}:00`, end_time: `${b.end}:00`,
    note: typeof b.note === 'string' && b.note.trim() ? b.note.trim().slice(0, 200) : null,
  }
  const { error } = await svc
    .from('dd_surprise_settings')
    .upsert({ ...row, updated_at: new Date().toISOString() }, { onConflict: 'shop_id' })
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  // Turning a shop on puts its next boxes on sale now, not at the next cron run.
  const posted = row.enabled ? await ensureDailyDrop(svc, row, shop.timezone ?? null) : false
  return NextResponse.json({ ok: true, posted })
}

export async function PATCH(req: NextRequest) {
  const svc = await authorize()
  if (!svc) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  const body = await req.json().catch(() => ({}))
  const { data: shop } = await svc.from('dd_shops').select('id, timezone').eq('id', body.shop_id ?? '').maybeSingle()
  if (!shop) return NextResponse.json({ error: 'Shop not found' }, { status: 404 })
  const r = await applySurpriseAction(svc, shop, body)
  return NextResponse.json(r.body, { status: r.status })
}
