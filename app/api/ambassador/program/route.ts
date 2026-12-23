import { NextResponse } from 'next/server'
import { createServiceClient } from '@/lib/supabase/server'

export const revalidate = 300

/** GET — the public program terms (active global rates and levels). */
export async function GET() {
  const svc = createServiceClient()
  const [rules, levels] = await Promise.all([
    svc.from('dd_commission_rules')
      .select('rule_type, amount_cents, min_order_cents, pending_days, window_days')
      .is('campaign_id', null).eq('is_active', true),
    svc.from('dd_ambassador_levels').select('key, name, min_referrals, bonus_cents').order('min_referrals'),
  ])
  if (rules.error || levels.error) return NextResponse.json({ rules: [], levels: [] }, { status: 503 })
  return NextResponse.json({ rules: rules.data, levels: levels.data })
}
