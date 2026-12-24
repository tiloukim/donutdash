import { NextResponse } from 'next/server'
import { fetchAllRows } from '@/lib/supabase/fetch-all'
import { DEFAULT_TIMEZONE, zonedMidnightUtc, zonedParts } from '@/lib/timezone'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { AKC_PER_DOLLAR } from '@/lib/akc'
import { marketUsdPer1000 } from '@/lib/akc-chain'

/**
 * GET /api/shop/akc — the signed-in shop owner's AKC.
 * One balance per person: shop rewards (100 AKC per completed online order,
 * supabase/akc-shop-rewards.sql) plus anything they earned as a customer.
 * Spendable inside DonutDash; shop rewards are never withdrawable.
 */
export async function GET() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const svc = createServiceClient()
  const { data: ddUser } = await svc.from('dd_users').select('id, role').eq('auth_id', user.id).single()
  if (!ddUser || (ddUser.role !== 'shop_owner' && ddUser.role !== 'admin'))
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })

  // Month starts at midnight Central (the server runs in UTC).
  const z = zonedParts(new Date(), DEFAULT_TIMEZONE)
  const monthStart = zonedMidnightUtc(z.year, z.month, 1, DEFAULT_TIMEZONE).toISOString()
  const [{ data: account }, { data: settings }, { data: history }, { data: shopRows }, market] = await Promise.all([
    svc.from('dd_akc_accounts').select('balance').eq('customer_id', ddUser.id).maybeSingle(),
    svc.from('dd_akc_settings').select('shop_earn_per_order').eq('id', true).maybeSingle(),
    svc.from('dd_akc_ledger')
      .select('id, transaction_type, amount, description, created_at')
      .eq('customer_id', ddUser.id)
      .neq('amount', 0)
      .order('created_at', { ascending: false })
      .limit(30),
    // Every reward row (one per completed order), paged — a single select
    // stopped at 1,000 and, unordered, could also drop this month's rows.
    fetchAllRows<{ amount: number; created_at: string; transaction_type: string }>((a, b) => svc.from('dd_akc_ledger')
      .select('id, amount, created_at, transaction_type')
      .eq('customer_id', ddUser.id)
      .in('transaction_type', ['SHOP_EARN', 'SHOP_REVERSAL'])
      .order('id').range(a, b)).then((data) => ({ data })),
    marketUsdPer1000(),
  ])

  const rows = shopRows || []
  const sum = (xs: { amount: number }[]) => xs.reduce((n, r) => n + Number(r.amount), 0)
  const balance = Number(account?.balance ?? 0)

  return NextResponse.json({
    balance,
    in_app_usd: balance / AKC_PER_DOLLAR,
    market_usd_per_1000: market,
    rate: Number(settings?.shop_earn_per_order ?? 100),
    shop_total: sum(rows),
    shop_this_month: sum(rows.filter((r) => r.created_at >= monthStart)),
    shop_orders_this_month: rows.filter((r) => r.created_at >= monthStart && r.transaction_type === 'SHOP_EARN').length,
    history: (history || []).map((h) => ({ ...h, amount: Number(h.amount) })),
  })
}
