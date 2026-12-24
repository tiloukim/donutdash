import { NextRequest, NextResponse } from 'next/server'
import { fetchAllRows } from '@/lib/supabase/fetch-all'
import { deliveryEarnings } from '@/lib/driver-balance'
import { DEFAULT_TIMEZONE, zonedParts } from '@/lib/timezone'
import { createClient, createServiceClient } from '@/lib/supabase/server'

export async function POST(req: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { confirmation } = await req.json()
  if (confirmation !== 'DELETE MY ACCOUNT') {
    return NextResponse.json({ error: 'Please type "DELETE MY ACCOUNT" to confirm.' }, { status: 400 })
  }

  const svc = createServiceClient()

  // Get dd_user
  const { data: ddUser } = await svc.from('dd_users')
    .select('*')
    .eq('auth_id', user.id)
    .single()

  if (ddUser) {
    // If driver, archive tax data before deletion (IRS 4-year retention)
    if (ddUser.role === 'driver' && ddUser.w9_tax_id) {
      // Earnings per tax year, from the deliveries themselves (the same
      // figure payouts and 1099s use). This used to read
      // dd_orders.driver_payout — a column that does not exist — so the
      // query failed and every archive recorded $0 and 0 deliveries.
      // Paged: a long-time driver has more than 1,000 deliveries.
      const deliveries = await fetchAllRows<{ driver_earnings: number | null; base_pay: number | null; distance_miles: number | null; order: unknown; delivered_at: string | null }>((a, b) => svc
        .from('dd_deliveries')
        .select('id, driver_earnings, base_pay, distance_miles, delivered_at, order:dd_orders(tip)')
        .eq('driver_id', ddUser.id)
        .eq('status', 'delivered')
        .order('id').range(a, b) as unknown as PromiseLike<{ data: { driver_earnings: number | null; base_pay: number | null; distance_miles: number | null; order: unknown; delivered_at: string | null }[] | null; error: { message: string } | null }>)

      const currentYear = zonedParts(new Date(), DEFAULT_TIMEZONE).year
      const byYear = new Map<number, { earnings: number; count: number }>()
      for (const d of deliveries) {
        const y = d.delivered_at ? zonedParts(d.delivered_at, DEFAULT_TIMEZONE).year : currentYear
        const cur = byYear.get(y) ?? { earnings: 0, count: 0 }
        cur.earnings += deliveryEarnings(d)
        cur.count += 1
        byYear.set(y, cur)
      }
      if (byYear.size === 0) byYear.set(currentYear, { earnings: 0, count: 0 })

      // One archive row per tax year, each kept four years past that year.
      const { error: archiveErr } = await svc.from('dd_tax_archive').insert([...byYear.entries()].map(([year, t]) => ({
        original_user_id: ddUser.id,
        legal_name: ddUser.w9_legal_name,
        business_name: ddUser.w9_business_name,
        tax_classification: ddUser.w9_tax_classification,
        w9_address: ddUser.w9_address,
        w9_city: ddUser.w9_city,
        w9_state: ddUser.w9_state,
        w9_zip: ddUser.w9_zip,
        tax_id_type: ddUser.w9_tax_id_type,
        tax_id: ddUser.w9_tax_id,
        w9_submitted_at: ddUser.w9_submitted_at,
        total_earnings: Math.round(t.earnings * 100) / 100,
        total_deliveries: t.count,
        earnings_year: year,
        retain_until: new Date(Math.max(year, currentYear) + 4, 11, 31).toISOString(),
      })))
      // Never delete a driver whose tax record failed to save.
      if (archiveErr) {
        console.error('[account/delete] tax archive failed', archiveErr.message)
        return NextResponse.json({ error: 'Could not archive tax records. Please contact support.' }, { status: 500 })
      }

      // Delete driver documents
      await svc.from('dd_driver_documents').delete().eq('driver_id', ddUser.id)
    }

    // Anonymize orders (keep order records for shop accounting)
    await svc.from('dd_orders')
      .update({ customer_id: null, delivery_address: 'DELETED', delivery_city: '', delivery_state: '', delivery_zip: '' })
      .eq('customer_id', ddUser.id)

    // Also anonymize driver assignment on orders
    if (ddUser.role === 'driver') {
      await svc.from('dd_orders')
        .update({ driver_id: null })
        .eq('driver_id', ddUser.id)
    }

    // Delete user's reviews
    await svc.from('dd_reviews').delete().eq('user_id', ddUser.id)

    // Delete user's favorites
    await svc.from('dd_favorites').delete().eq('user_id', ddUser.id)

    // Delete daily usage
    await svc.from('dd_daily_usage').delete().eq('user_id', ddUser.id)

    // Delete pageviews
    await svc.from('dd_pageviews').delete().eq('user_id', ddUser.id)

    // Ambassador: archive the W-9 with what DonutDash paid them (same IRS
    // retention as drivers), and strip the contact details from their
    // ambassador record. The record itself and its commissions/payouts stay
    // as financial history; its user_id is cleared by the foreign key.
    const { data: amb } = await svc.from('dd_ambassadors').select('id').eq('user_id', ddUser.id).maybeSingle()
    if (amb) {
      if (ddUser.w9_tax_id && ddUser.role !== 'driver') {
        const { data: paid } = await svc.from('dd_ambassador_payouts').select('amount_cents, paid_at').eq('ambassador_id', amb.id).eq('status', 'paid')
        const currentYear = new Date().getFullYear()
        await svc.from('dd_tax_archive').insert({
          original_user_id: ddUser.id,
          legal_name: ddUser.w9_legal_name,
          business_name: ddUser.w9_business_name,
          tax_classification: ddUser.w9_tax_classification,
          w9_address: ddUser.w9_address,
          w9_city: ddUser.w9_city,
          w9_state: ddUser.w9_state,
          w9_zip: ddUser.w9_zip,
          tax_id_type: ddUser.w9_tax_id_type,
          tax_id: ddUser.w9_tax_id,
          w9_submitted_at: ddUser.w9_submitted_at,
          total_earnings: (paid || []).reduce((sum, p) => sum + Number(p.amount_cents || 0), 0) / 100,
          total_deliveries: 0,
          earnings_year: currentYear,
          retain_until: new Date(currentYear + 4, 11, 31).toISOString(),
        })
      }
      await svc.from('dd_ambassadors').update({
        status: 'suspended', status_reason: 'Account deleted', phone: null, social_links: [], motivation: null,
        payout_details: null, admin_notes: null, updated_at: new Date().toISOString(),
      }).eq('id', amb.id)
      await svc.from('dd_referral_codes').update({ is_active: false }).eq('ambassador_id', amb.id)
    }

    // Delete the dd_users record
    await svc.from('dd_users').delete().eq('id', ddUser.id)
  }

  // Delete the Supabase auth user
  const { error } = await svc.auth.admin.deleteUser(user.id)
  if (error) {
    console.error('Failed to delete auth user:', error)
    return NextResponse.json({ error: 'Failed to delete account. Please contact support.' }, { status: 500 })
  }

  return NextResponse.json({ success: true })
}
