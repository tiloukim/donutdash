import { NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { AKC_EARN_PER_DOLLAR, AKC_PER_DOLLAR, getAkcBalance } from '@/lib/akc'

export const dynamic = 'force-dynamic'

/**
 * The signed-in customer's AKC balance and recent activity, for the checkout
 * page and the rewards page. Guests (anonymous sessions) get a zero balance
 * rather than an error so the checkout page can treat everyone the same.
 */
export async function GET() {
  const supabase = await createClient()
  const { data: { user: authUser } } = await supabase.auth.getUser()
  if (!authUser) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const empty = {
    balance: 0, lifetime_earned: 0, lifetime_redeemed: 0, transactions: [],
    earn_per_dollar: AKC_EARN_PER_DOLLAR, akc_per_dollar: AKC_PER_DOLLAR,
  }
  if (authUser.is_anonymous) return NextResponse.json(empty)

  const svc = createServiceClient()
  const { data: ddUser } = await svc
    .from('dd_users')
    .select('id')
    .eq('auth_id', authUser.id)
    .maybeSingle()
  if (!ddUser) return NextResponse.json(empty)

  const [account, { data: transactions }] = await Promise.all([
    getAkcBalance(svc, ddUser.id),
    svc
      .from('dd_akc_ledger')
      .select('transaction_type, amount, description, created_at')
      .eq('customer_id', ddUser.id)
      .order('created_at', { ascending: false })
      .limit(20),
  ])

  return NextResponse.json({
    ...empty,
    ...account,
    transactions: transactions ?? [],
  })
}
