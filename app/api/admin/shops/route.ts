import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { canAccessAdminPortal } from '@/lib/admin-auth'
import { MIN_COMMISSION_RATE, MAX_COMMISSION_RATE, SHOP_COMMISSION_RATE } from '@/lib/constants'

const MIN_COMMISSION_PCT = MIN_COMMISSION_RATE * 100
const MAX_COMMISSION_PCT = MAX_COMMISSION_RATE * 100
const DEFAULT_COMMISSION_PCT = SHOP_COMMISSION_RATE * 100

export async function GET() {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const svc = createServiceClient()
    const { data: ddUser } = await svc.from('dd_users').select('*').eq('auth_id', user.id).single()
    if (!ddUser || !canAccessAdminPortal(ddUser.role)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })

    const { data: shops, error } = await svc
      .from('dd_shops')
      .select('*, owner:dd_users!owner_id(id, name, email, phone, payout_method, bank_account_holder, bank_routing_number, bank_account_number, paypal_email, venmo_handle, cashapp_handle)')
      .order('created_at', { ascending: false })

    if (error) return NextResponse.json({ error: error.message }, { status: 500 })

    // A shop is payout-ready when its OWNER has complete payout details (bank
    // info lives on the owner's user record). Compute the flag and strip the raw
    // bank numbers from the owner object so they never reach the shops UI.
    type Owner = { id?: string; name?: string; email?: string; phone?: string | null; payout_method?: string | null; paypal_email?: string | null; venmo_handle?: string | null; cashapp_handle?: string | null; bank_account_holder?: string | null; bank_routing_number?: string | null; bank_account_number?: string | null } | null
    const ready = (o: Owner) => {
      if (!o) return false
      switch (o.payout_method) {
        case 'paypal': return !!o.paypal_email
        case 'venmo': return !!o.venmo_handle
        case 'cashapp': return !!o.cashapp_handle
        case 'ach': return !!(o.bank_account_holder && o.bank_routing_number && o.bank_account_number)
        default: return !!(o.bank_account_holder && o.bank_routing_number && o.bank_account_number)
      }
    }
    // The customer-facing card surcharge is admin-only to SEE, not just to
    // change. Managers (general / field / marketing) get the fields stripped
    // from the payload entirely — hiding them in the UI alone would still
    // ship the values to the browser. `viewer_is_admin` lets the page decide
    // whether to render the controls at all.
    const callerIsAdmin = ddUser.role === 'admin'
    const out = (shops || []).map(s => {
      const owner = (Array.isArray(s.owner) ? s.owner[0] : s.owner) as Owner
      // Contact details, not payout details. An admin chasing a shop needs a
      // way to reach its owner; the bank numbers stay stripped, which is the
      // whole reason this mapping exists rather than passing `owner` through.
      const base = {
        ...s,
        payout_ready: ready(owner),
        owner: owner ? { id: owner.id, name: owner.name, email: owner.email, phone: owner.phone } : null,
      }
      if (!callerIsAdmin) {
        delete (base as Record<string, unknown>).card_surcharge_pct
        delete (base as Record<string, unknown>).card_surcharge_mode
      }
      return base
    })

    return NextResponse.json({ shops: out, viewer_is_admin: callerIsAdmin })
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const svc = createServiceClient()
    const { data: ddUser } = await svc.from('dd_users').select('*').eq('auth_id', user.id).single()
    if (!ddUser || (!canAccessAdminPortal(ddUser.role))) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })

    const body = await request.json()
    const { name, address, city, state, zip, phone, description, delivery_fee, min_order, tax_rate, service_fee_pct, commission_pct, lat, lng } = body

    if (!name?.trim() || !address?.trim() || !city?.trim() || !zip?.trim()) {
      return NextResponse.json({ error: 'Name, address, city, and ZIP are required' }, { status: 400 })
    }

    const commissionPct = commission_pct == null ? DEFAULT_COMMISSION_PCT : Number(commission_pct)
    if (!Number.isFinite(commissionPct) || commissionPct < MIN_COMMISSION_PCT || commissionPct > MAX_COMMISSION_PCT) {
      return NextResponse.json({ error: `Commission must be between ${MIN_COMMISSION_PCT}% and ${MAX_COMMISSION_PCT}%` }, { status: 400 })
    }

    // Generate slug from name
    const slug = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
    // Check for duplicate slug
    const { data: existing } = await svc.from('dd_shops').select('id').eq('slug', slug).single()
    const finalSlug = existing ? `${slug}-${Date.now().toString(36)}` : slug

    const { data: shop, error } = await svc.from('dd_shops').insert({
      name: name.trim(),
      slug: finalSlug,
      address: address.trim(),
      city: city.trim(),
      state: (state || 'TX').trim(),
      zip: zip.trim(),
      phone: phone?.trim() || null,
      description: description?.trim() || null,
      delivery_fee: delivery_fee ?? 3.99,
      min_order: min_order ?? 10,
      tax_rate: tax_rate ?? 8.25,
      service_fee_pct: service_fee_pct ?? 10,
      commission_pct: commissionPct,
      lat: lat || null,
      lng: lng || null,
      owner_id: ddUser.id,
      is_active: true,
      is_claimed: false,
      claim_source: 'admin',
    }).select().single()

    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    return NextResponse.json({ shop })
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const svc = createServiceClient()
    const { data: ddUser } = await svc.from('dd_users').select('*').eq('auth_id', user.id).single()
    if (!ddUser || !canAccessAdminPortal(ddUser.role)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })

    const body = await request.json()
    const { id, ...fields } = body

    // Revenue-impacting fields are admin-only — a marketing manager
    // shouldn't be able to flip commission rates or service fees. UI
    // surface for these fields is already admin-gated, this is the
    // matching server enforcement.
    // card_surcharge_* is the customer-facing card fee — the most directly
    // money-moving setting we have, since it changes what a cardholder is
    // charged at the register. Admin-only, same as commission.
    const REVENUE_FIELDS = ['commission_pct', 'service_fee_pct', 'tax_rate', 'delivery_fee', 'min_order', 'cash_discount_pct', 'pos_card_fee', 'pos_card_fee_pct', 'card_surcharge_pct', 'card_surcharge_mode']
    const callerIsAdmin = ddUser.role === 'admin'
    const touchesRevenue = REVENUE_FIELDS.some(k => k in fields)
    if (touchesRevenue && !callerIsAdmin) {
      return NextResponse.json({ error: 'Only admins can change pricing or commission fields' }, { status: 403 })
    }

    // Only allow these fields to be updated
    const allowed: Record<string, any> = {}
    // Identity and contact. Trimmed, and empty strings are rejected rather
    // than written: a shop with a blank name or address is worse than one
    // with a stale one, and the UI can send '' from a cleared input.
    for (const k of ['name', 'address', 'city', 'state', 'zip', 'phone'] as const) {
      if (k in fields) {
        const v = typeof fields[k] === 'string' ? (fields[k] as string).trim() : ''
        if (!v) return NextResponse.json({ error: `${k} cannot be empty` }, { status: 400 })
        allowed[k] = v
      }
    }
    // lat/lng travel with the address or not at all. Delivery distance, driver
    // dispatch and the pickup pin all read these — an address edited without
    // them quietly quotes and routes against the old location.
    if ('lat' in fields && 'lng' in fields) {
      const la = Number(fields.lat), ln = Number(fields.lng)
      if (!Number.isFinite(la) || !Number.isFinite(ln)) {
        return NextResponse.json({ error: 'lat/lng must be numbers' }, { status: 400 })
      }
      allowed.lat = la
      allowed.lng = ln
    }
    if ('is_active' in fields) allowed.is_active = fields.is_active
    if ('pos_enabled' in fields) allowed.pos_enabled = fields.pos_enabled
    if ('surprise_only' in fields) allowed.surprise_only = fields.surprise_only === true
    // Coerced to a real boolean, not passed through. Everything downstream —
    // dd_cash_earn, dd_cash_redeem, the POS lookup — gates on this being
    // true, and a stray null or "false" string would read as consent to fund
    // rewards out of a shop's margin.
    if ('rewards_enabled' in fields) allowed.rewards_enabled = fields.rewards_enabled === true
    if ('service_fee_pct' in fields) allowed.service_fee_pct = fields.service_fee_pct
    if ('delivery_fee' in fields) allowed.delivery_fee = fields.delivery_fee
    if ('min_order' in fields) allowed.min_order = fields.min_order
    if ('tax_rate' in fields) allowed.tax_rate = fields.tax_rate
    if ('pos_card_fee' in fields) {
      const fee = Number(fields.pos_card_fee)
      if (!Number.isFinite(fee) || fee < 0 || fee > 5) {
        return NextResponse.json({ error: 'POS card fee must be between $0 and $5' }, { status: 400 })
      }
      allowed.pos_card_fee = fee
    }
    if ('commission_pct' in fields) {
      const pct = Number(fields.commission_pct)
      if (!Number.isFinite(pct) || pct < MIN_COMMISSION_PCT || pct > MAX_COMMISSION_PCT) {
        return NextResponse.json({ error: `Commission must be between ${MIN_COMMISSION_PCT}% and ${MAX_COMMISSION_PCT}%` }, { status: 400 })
      }
      allowed.commission_pct = pct
    }
    if ('cash_discount_pct' in fields) {
      // 0 disables the dual-charges popup entirely. Capping at 10
      // (well below the SQL check at 25) because higher than 10% is
      // basically always a misconfiguration — typical card processor
      // savings the program is designed to recover is ~2.5–4%.
      const pct = Number(fields.cash_discount_pct)
      if (!Number.isFinite(pct) || pct < 0 || pct > 10) {
        return NextResponse.json({ error: 'Cash discount must be between 0% and 10%' }, { status: 400 })
      }
      allowed.cash_discount_pct = pct
    }
    if ('pos_card_fee_pct' in fields) {
      // Percentage half of what the PROCESSOR charges the shop on card
      // volume (the flat half is pos_card_fee). A cost to the shop, not
      // DonutDash revenue — reporting only, never written to the
      // dd_pos_card_fees ledger. Ceiling is a typo guard (35 vs 3.5).
      const pct = Number(fields.pos_card_fee_pct)
      if (!Number.isFinite(pct) || pct < 0 || pct > 10) {
        return NextResponse.json({ error: 'Processor card rate must be between 0% and 10%' }, { status: 400 })
      }
      allowed.pos_card_fee_pct = pct
    }
    if ('card_surcharge_pct' in fields) {
      // Customer-facing card fee. Ceiling of 4 matches the SQL check
      // constraint and Mastercard's cap; Visa's is 3%. Percentage only —
      // there is deliberately no flat component (see
      // supabase/card-surcharge.sql): the flat $0.15/card is pos_card_fee,
      // billed to the SHOP, and a second flat field beside it would be
      // trivial to confuse.
      const pct = Number(fields.card_surcharge_pct)
      if (!Number.isFinite(pct) || pct < 0 || pct > 4) {
        return NextResponse.json({ error: 'Card surcharge must be between 0% and 4%' }, { status: 400 })
      }
      allowed.card_surcharge_pct = pct
    }
    if ('card_surcharge_mode' in fields) {
      // Who applies the fee — the setting the original 4% bug got wrong.
      //   none     no fee program
      //   terminal the processor adds it on top of what the POS sends
      //   pos      the POS computes it and includes it in the amount sent
      // Setting 'terminal' when the TPN has no fee program means the POS
      // quotes a fee nobody collects; setting 'pos' when the TPN DOES have
      // one charges the customer twice.
      const mode = String(fields.card_surcharge_mode)
      if (!['none', 'terminal', 'pos'].includes(mode)) {
        return NextResponse.json({ error: 'card_surcharge_mode must be none, terminal, or pos' }, { status: 400 })
      }
      allowed.card_surcharge_mode = mode
    }
    if ('pricing_mode' in fields) {
      // Three modes match the SQL enum check. 'standard' is the
      // pre-program behavior; 'cash_discount' fires a popup at
      // checkout; 'dual_pricing' shows both prices on every item up
      // front. Anything else is rejected.
      const mode = String(fields.pricing_mode)
      if (!['standard', 'cash_discount', 'dual_pricing'].includes(mode)) {
        return NextResponse.json({ error: 'pricing_mode must be standard, cash_discount, or dual_pricing' }, { status: 400 })
      }
      allowed.pricing_mode = mode
    }
    // Sponsored / featured placement (admin-curated marketplace promotion).
    if ('is_sponsored' in fields) allowed.is_sponsored = !!fields.is_sponsored
    if ('sponsor_rank' in fields) {
      const r = Number(fields.sponsor_rank)
      allowed.sponsor_rank = Number.isFinite(r) ? Math.trunc(r) : 0
    }
    if ('sponsor_headline' in fields) allowed.sponsor_headline = fields.sponsor_headline ? String(fields.sponsor_headline).slice(0, 120) : null
    if ('sponsor_banner_url' in fields) allowed.sponsor_banner_url = fields.sponsor_banner_url ? String(fields.sponsor_banner_url) : null
    if ('sponsor_expires_at' in fields) allowed.sponsor_expires_at = fields.sponsor_expires_at || null

    const { data: shop, error } = await svc
      .from('dd_shops')
      .update(allowed)
      .eq('id', id)
      .select()
      .single()

    if (error) return NextResponse.json({ error: error.message }, { status: 500 })

    return NextResponse.json({ shop })
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
