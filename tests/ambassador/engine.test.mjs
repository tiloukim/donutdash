// Ambassador commission engine — runs the real migration in PGlite.
// Run: npm run test:ambassador

import { test, describe, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { freshDb } from './db.mjs'

let db
beforeEach(async () => { db = await freshDb() })
afterEach(async () => { await db.close() })

const live = (rows) => rows.filter((r) => r.status !== 'reversed')
const sum = (rows) => rows.reduce((n, r) => n + r.amount, 0)

describe('referral attribution', () => {
  test('a new customer is attributed to the code owner', async () => {
    const a = await db.ambassador()
    const c = await db.user()
    const r = await db.attribute(c, a.code.toLowerCase())        // codes are case-insensitive
    assert.equal(r.ok, true)
    assert.equal(r.reason, 'attributed')
    assert.equal(r.ambassador_id, a.ambId)
  })

  test('first touch wins: a second ambassador cannot take the customer', async () => {
    const a1 = await db.ambassador()
    const a2 = await db.ambassador()
    const c = await db.user()
    await db.attribute(c, a1.code)
    const r = await db.attribute(c, a2.code)
    assert.equal(r.ok, false)
    assert.equal(r.reason, 'attributed_elsewhere')
    assert.equal(r.ambassador_id, a1.ambId)
    const again = await db.attribute(c, a1.code)
    assert.deepEqual([again.ok, again.reason], [true, 'already_attributed'])
    assert.equal(await db.val('select count(*)::int from dd_referral_attributions'), 1)
  })

  test('self-referral is refused: same account, same phone, same email', async () => {
    const a = await db.ambassador({ phone: '+1 (903) 555-0100', email: 'amb@x.test' })
    assert.equal((await db.attribute(a.userId, a.code)).reason, 'self_referral')
    const samePhone = await db.user({ phone: '9035550100' })
    assert.equal((await db.attribute(samePhone, a.code)).reason, 'self_referral')
    const sameEmail = await db.user({ email: 'AMB@x.test' })
    assert.equal((await db.attribute(sameEmail, a.code)).reason, 'self_referral')
    assert.equal(await db.val(`select count(*)::int from dd_referral_events where event_type = 'attribution_rejected'`), 3)
  })

  test('existing customers cannot be claimed', async () => {
    const a = await db.ambassador()
    const c = await db.user()
    const shop = await db.shop()
    await db.order(c, shop, { status: 'delivered' })
    assert.equal((await db.attribute(c, a.code)).reason, 'existing_customer')
  })

  test('a customer whose only earlier orders were cancelled or POS still counts as new', async () => {
    const a = await db.ambassador()
    const c = await db.user()
    const shop = await db.shop()
    await db.order(c, shop, { status: 'cancelled' })
    await db.order(c, shop, { status: 'picked_up', type: 'pos_walkin' })
    assert.equal((await db.attribute(c, a.code)).ok, true)
  })

  test('invalid, inactive and suspended codes do not attribute', async () => {
    const c = await db.user()
    assert.equal((await db.attribute(c, 'NOPE123')).reason, 'invalid_code')
    const a = await db.ambassador()
    await db.q('update dd_referral_codes set is_active = false where code = $1', [a.code])
    assert.equal((await db.attribute(c, a.code)).reason, 'invalid_code')
    const s = await db.ambassador()
    await db.q('select dd_amb_set_status($1, $2, null, $3)', [s.ambId, 'suspended', 'fraud check'])
    assert.equal((await db.attribute(c, s.code)).reason, 'ambassador_inactive')
  })

  test('a code tied to an ended campaign does not attribute', async () => {
    const a = await db.ambassador()
    const camp = await db.val(`insert into dd_ambassador_campaigns (name, slug, ends_at) values ('Old', 'old', now() - interval '1 day') returning id`)
    await db.q('update dd_referral_codes set campaign_id = $2 where code = $1', [a.code, camp])
    assert.equal((await db.attribute(await db.user(), a.code)).reason, 'inactive_campaign')
  })
})

describe('one referral program per person', () => {
  test('a customer who used a customer referral code cannot be credited to an ambassador', async () => {
    const a = await db.ambassador()
    const friend = await db.user()
    const viaColumn = await db.user()
    await db.q('update dd_users set referred_by = $2 where id = $1', [viaColumn, friend])
    assert.equal((await db.attribute(viaColumn, a.code)).reason, 'referred_elsewhere')
    const viaTable = await db.user()
    await db.q('insert into dd_referrals (referrer_id, referee_id) values ($1, $2)', [friend, viaTable])
    assert.equal((await db.attribute(viaTable, a.code)).reason, 'referred_elsewhere')
    assert.equal(await db.val('select count(*)::int from dd_referral_attributions'), 0)
  })

  test('a shop referred through the shop program cannot be credited to an ambassador', async () => {
    const a = await db.ambassador()
    const owner = await db.user({ role: 'shop_owner' })
    const shop = await db.shop(owner)
    await db.q('insert into dd_shop_referrals (referrer_user_id, referee_shop_id, referee_user_id) values ($1, $2, $3)', [await db.user(), shop, owner])
    assert.equal((await db.val('select dd_amb_attribute_shop($1, $2, $3, null)', [shop, a.code, 'signup_code'])).reason, 'referred_elsewhere')
  })
})

describe('commission calculation', () => {
  test('first completed order earns $3, repeats within 30 days earn $1, all pending', async () => {
    const a = await db.ambassador()
    const c = await db.user()
    const shop = await db.shop()
    await db.attribute(c, a.code)
    for (let i = 0; i < 3; i++) await db.setStatus(await db.order(c, shop), 'delivered')
    const rows = await db.ledger(a.ambId)
    assert.deepEqual(rows.map((r) => [r.kind, r.amount, r.status]), [
      ['first_order', 300, 'pending'], ['repeat_order', 100, 'pending'], ['repeat_order', 100, 'pending'],
    ])
    const s = await db.stats(a.ambId)
    assert.equal(s.pending_cents, 500)
    assert.equal(s.available_cents, 0)
    assert.equal(s.completed_orders, 3)
    assert.equal(s.new_customers, 1)
  })

  test('orders below the minimum (after promo) do not qualify; the next one is the first', async () => {
    const a = await db.ambassador()
    const c = await db.user()
    const shop = await db.shop()
    await db.attribute(c, a.code)
    await db.setStatus(await db.order(c, shop, { subtotal: 12, promo: 3 }), 'delivered')  // $9 < $10
    assert.equal((await db.ledger(a.ambId)).length, 0)
    await db.setStatus(await db.order(c, shop, { subtotal: 10 }), 'delivered')
    assert.deepEqual((await db.ledger(a.ambId)).map((r) => r.kind), ['first_order'])
  })

  test('a delivery order picked up by the driver is not complete yet; a pickup order is', async () => {
    const a = await db.ambassador()
    const c = await db.user()
    const shop = await db.shop()
    await db.attribute(c, a.code)
    const d = await db.order(c, shop, { type: 'delivery' })
    await db.setStatus(d, 'picked_up')
    assert.equal((await db.ledger(a.ambId)).length, 0)
    await db.setStatus(d, 'delivered')
    const p = await db.order(c, shop, { type: 'pickup' })
    await db.setStatus(p, 'picked_up')
    assert.deepEqual((await db.ledger(a.ambId)).map((r) => r.kind), ['first_order', 'repeat_order'])
  })

  test('POS register sales never earn commission', async () => {
    const a = await db.ambassador()
    const c = await db.user()
    await db.attribute(c, a.code)
    await db.setStatus(await db.order(c, await db.shop(), { type: 'pos_walkin' }), 'picked_up')
    assert.equal((await db.ledger(a.ambId)).length, 0)
  })

  test('repeat orders after the window, or above the cap, earn nothing', async () => {
    const a = await db.ambassador()
    const c = await db.user()
    const shop = await db.shop()
    await db.attribute(c, a.code)
    await db.setStatus(await db.order(c, shop), 'delivered')
    await db.q(`update dd_commission_rules set max_count = 1 where rule_type = 'repeat_order'`)
    await db.setStatus(await db.order(c, shop), 'delivered')
    await db.setStatus(await db.order(c, shop), 'delivered')                // over the cap
    await db.q(`update dd_referral_attributions set first_order_at = now() - interval '31 days'`)
    await db.q(`update dd_commission_rules set max_count = null where rule_type = 'repeat_order'`)
    await db.setStatus(await db.order(c, shop), 'delivered')                // outside 30 days
    assert.deepEqual((await db.ledger(a.ambId)).map((r) => r.kind), ['first_order', 'repeat_order'])
  })

  test('rates are configurable and campaign overrides win', async () => {
    const a = await db.ambassador()
    const camp = await db.val(`insert into dd_ambassador_campaigns (name, slug) values ('Launch', 'launch') returning id`)
    await db.q(`insert into dd_commission_rules (rule_type, campaign_id, amount_cents, min_order_cents, pending_days, window_days)
                values ('first_order', $1, 700, 0, 0, 90)`, [camp])
    await db.q('update dd_referral_codes set campaign_id = $2 where code = $1', [a.code, camp])
    await db.q(`update dd_commission_rules set amount_cents = 150 where rule_type = 'repeat_order' and campaign_id is null`)
    const c = await db.user()
    const shop = await db.shop()
    await db.attribute(c, a.code)
    await db.setStatus(await db.order(c, shop, { subtotal: 5 }), 'delivered')
    await db.setStatus(await db.order(c, shop, { subtotal: 15 }), 'delivered')
    assert.deepEqual((await db.ledger(a.ambId)).map((r) => [r.kind, r.amount, r.status]),
      [['first_order', 700, 'available'], ['repeat_order', 150, 'pending']])
  })

  test('an inactive rule pays nothing', async () => {
    const a = await db.ambassador()
    await db.q(`update dd_commission_rules set is_active = false where rule_type = 'first_order'`)
    const c = await db.user()
    await db.attribute(c, a.code)
    await db.setStatus(await db.order(c, await db.shop()), 'delivered')
    assert.equal((await db.ledger(a.ambId)).length, 0)
  })

  test('a suspended ambassador earns nothing new', async () => {
    const a = await db.ambassador()
    const c = await db.user()
    await db.attribute(c, a.code)
    await db.q('select dd_amb_set_status($1, $2, null, null)', [a.ambId, 'suspended'])
    await db.setStatus(await db.order(c, await db.shop()), 'delivered')
    assert.equal((await db.ledger(a.ambId)).length, 0)
  })

  test('merchant: first completed online order earns $25; POS needs admin confirmation for $50', async () => {
    const a = await db.ambassador()
    const owner = await db.user({ role: 'shop_owner' })
    const shop = await db.shop(owner)
    const r = await db.val('select dd_amb_attribute_shop($1, $2, $3, null)', [shop, a.code, 'signup_code'])
    assert.equal(r.ok, true)
    await db.setStatus(await db.order(owner, shop), 'delivered')             // owner's own order: no
    assert.equal((await db.ledger(a.ambId)).length, 0)
    await db.setStatus(await db.order(await db.user(), shop), 'delivered')
    await db.setStatus(await db.order(await db.user(), shop), 'delivered')   // only once
    const admin = await db.user({ role: 'admin' })
    const pos1 = await db.val('select dd_amb_confirm_pos_merchant($1, $2)', [shop, admin])
    const pos2 = await db.val('select dd_amb_confirm_pos_merchant($1, $2)', [shop, admin])
    assert.equal(pos1.ok, true)
    assert.deepEqual([pos2.ok, pos2.reason], [false, 'already_awarded'])
    assert.deepEqual((await db.ledger(a.ambId)).map((x) => [x.kind, x.amount]),
      [['merchant_active', 2500], ['merchant_pos_paid', 5000]])
  })

  test('merchant: own shop and established shops cannot be attributed', async () => {
    const a = await db.ambassador()
    const own = await db.shop(a.userId)
    assert.equal((await db.val('select dd_amb_attribute_shop($1, $2, $3, null)', [own, a.code, 'admin'])).reason, 'self_referral')
    const old = await db.shop()
    await db.setStatus(await db.order(await db.user(), old), 'delivered')
    assert.equal((await db.val('select dd_amb_attribute_shop($1, $2, $3, null)', [old, a.code, 'admin'])).reason, 'existing_merchant')
  })
})

describe('levels and bonuses', () => {
  test('level follows monthly qualifying referrals; each bonus pays once per month', async () => {
    await db.q(`update dd_ambassador_levels set min_referrals = case key when 'bronze' then 1 when 'silver' then 2 when 'gold' then 3 else 4 end`)
    await db.q(`update dd_ambassador_levels set bonus_cents = 1000 where key = 'silver'`)
    const a = await db.ambassador()
    const shop = await db.shop()
    for (let i = 0; i < 3; i++) {
      const c = await db.user()
      await db.attribute(c, a.code)
      const o = await db.order(c, shop)
      await db.setStatus(o, 'delivered')
      await db.setStatus(o, 'delivered')    // repeated status write: still one commission
    }
    await db.q('select dd_amb_award_level_bonuses($1)', [a.ambId])   // explicit re-run is a no-op
    const rows = await db.ledger(a.ambId)
    assert.equal(rows.filter((r) => r.kind === 'level_bonus').length, 1)
    assert.equal(rows.filter((r) => r.kind === 'first_order').length, 3)
    const s = await db.stats(a.ambId)
    assert.equal(s.monthly_referrals, 3)
    assert.equal(s.level.key, 'gold')
    assert.equal(s.next_level.key, 'platinum')
  })
})

describe('duplicate prevention', () => {
  test('repeated completions, re-runs and direct calls never pay twice', async () => {
    const a = await db.ambassador()
    const c = await db.user()
    const shop = await db.shop()
    await db.attribute(c, a.code)
    const o = await db.order(c, shop)
    await db.setStatus(o, 'delivered')
    await db.setStatus(o, 'delivered')
    await db.q('select dd_amb_earn_customer(o) from dd_orders o where id = $1', [o])
    await db.q('select dd_amb_earn_customer(o) from dd_orders o where id = $1', [o])
    assert.equal((await db.ledger(a.ambId)).length, 1)
  })

  test('the same idempotency key is a no-op even with a different amount', async () => {
    const a = await db.ambassador()
    const add = (amt) => db.val(
      `select (dd_amb_add_commission($1, 'adjustment', $2, 0, 'k1', null, null, null, null, null, null, 'x', '{}')).id`, [a.ambId, amt])
    assert.ok(await add(500))
    assert.equal(await add(900), null)
    assert.equal(sum(await db.ledger(a.ambId)), 500)
  })

  test('the database refuses a second live first-order row for one customer', async () => {
    const a = await db.ambassador()
    const c = await db.user()
    const shop = await db.shop()
    await db.attribute(c, a.code)
    await db.setStatus(await db.order(c, shop), 'delivered')
    const att = await db.val('select id from dd_referral_attributions')
    await assert.rejects(db.q(
      `insert into dd_commission_ledger (ambassador_id, kind, amount_cents, status, attribution_id, idempotency_key)
       values ($1, 'first_order', 300, 'available', $2, 'forged')`, [a.ambId, att]), /duplicate key/)
  })

  test('creating the same payout twice returns the first one', async () => {
    const a = await db.ambassador()
    await db.q(`select dd_amb_add_commission($1, 'adjustment', 800, 0, 'adj', null, null, null, null, null, null, 'x', '{}')`, [a.ambId])
    const p1 = await db.one(`select * from dd_amb_create_payout($1, null, 'click-1', 'manual', null)`, [a.ambId])
    const p2 = await db.one(`select * from dd_amb_create_payout($1, null, 'click-1', 'manual', null)`, [a.ambId])
    assert.equal(p1.id, p2.id)
    assert.equal(await db.val('select count(*)::int from dd_ambassador_payouts'), 1)
  })
})

describe('refund reversal', () => {
  async function earned() {
    const a = await db.ambassador()
    const c = await db.user()
    const shop = await db.shop()
    await db.attribute(c, a.code)
    const first = await db.order(c, shop, { subtotal: 20, total: 25 })
    await db.setStatus(first, 'delivered')
    return { a, c, shop, first }
  }

  test('a full refund reverses an unpaid commission', async () => {
    const { a, first } = await earned()
    await db.refund(first, 25)
    assert.deepEqual((await db.ledger(a.ambId)).map((r) => r.status), ['reversed'])
    assert.equal((await db.stats(a.ambId)).pending_cents, 0)
  })

  test('cancelling reverses, and the next qualifying order becomes the first order', async () => {
    const { a, c, shop, first } = await earned()
    await db.setStatus(first, 'cancelled')
    await db.setStatus(await db.order(c, shop), 'delivered')
    const rows = await db.ledger(a.ambId)
    assert.deepEqual(rows.map((r) => [r.kind, r.status]), [['first_order', 'reversed'], ['first_order', 'pending']])
  })

  test('a small partial refund keeps the commission; one below the minimum reverses it', async () => {
    const { a, first } = await earned()
    await db.refund(first, 5)                          // $15 left ≥ $10
    assert.equal((await db.ledger(a.ambId))[0].status, 'pending')
    await db.refund(first, 12)                         // $8 left < $10
    assert.equal((await db.ledger(a.ambId))[0].status, 'reversed')
  })

  test('refunding a commission that was already paid books a clawback against the next payout', async () => {
    const { a, c, shop, first } = await earned()
    await db.expirePending()
    const p = await db.one(`select * from dd_amb_create_payout($1, null, 'p1', 'manual', null)`, [a.ambId])
    await db.q(`select dd_amb_mark_payout_paid($1, null, 'PP-123')`, [p.id])
    await db.refund(first, 25)
    await db.refund(first, 25)                           // no second clawback
    let rows = await db.ledger(a.ambId)
    assert.deepEqual(rows.map((r) => [r.kind, r.amount, r.status]), [['first_order', 300, 'paid'], ['clawback', -300, 'available']])
    // A later $1 repeat cannot be paid out while the clawback exceeds it…
    await db.setStatus(await db.order(c, shop), 'delivered')
    await db.expirePending()
    await assert.rejects(db.q(`select dd_amb_create_payout($1, null, 'p2', 'manual', null)`, [a.ambId]), /nothing available/)
    // …and the stats show the negative balance honestly.
    assert.equal((await db.stats(a.ambId)).available_cents, -200)
    rows = await db.ledger(a.ambId)
    assert.equal(sum(live(rows).filter((r) => r.status !== 'paid')), -200)
  })
})

describe('payout accounting', () => {
  async function withAvailable(cents) {
    const a = await db.ambassador()
    await db.q(`select dd_amb_add_commission($1, 'adjustment', $2, 0, $3, null, null, null, null, null, null, 'seed', '{}')`,
      [a.ambId, cents, `seed:${a.ambId}`])
    return a
  }

  test('a payout takes exactly the available entries and pending ones wait', async () => {
    const a = await db.ambassador()
    const c = await db.user()
    const shop = await db.shop()
    await db.attribute(c, a.code)
    await db.setStatus(await db.order(c, shop), 'delivered')        // $3 pending
    await db.expirePending()                                         // → available
    await db.setStatus(await db.order(c, shop), 'delivered')         // $1 still pending
    const p = await db.one(`select * from dd_amb_create_payout($1, null, 'x', 'manual', null)`, [a.ambId])
    assert.equal(Number(p.amount_cents), 300)
    assert.equal(p.entry_count, 1)
    const s = await db.stats(a.ambId)
    assert.deepEqual([s.available_cents, s.processing_cents, s.pending_cents, s.paid_cents], [0, 300, 100, 0])
    await db.q(`select dd_amb_mark_payout_paid($1, null, 'ZELLE-9')`, [p.id])
    await db.q(`select dd_amb_mark_payout_paid($1, null, 'ZELLE-9')`, [p.id])   // idempotent
    const s2 = await db.stats(a.ambId)
    assert.deepEqual([s2.processing_cents, s2.paid_cents], [0, 300])
    const entrySum = await db.val(`select sum(amount_cents)::int from dd_commission_ledger where payout_id = $1`, [p.id])
    assert.equal(entrySum, 300)
  })

  test('cancelling a payout returns its entries to available', async () => {
    const a = await withAvailable(1200)
    const p = await db.one(`select * from dd_amb_create_payout($1, null, 'x', 'manual', null)`, [a.ambId])
    await db.q(`select dd_amb_cancel_payout($1, null, 'wrong amount')`, [p.id])
    assert.equal((await db.stats(a.ambId)).available_cents, 1200)
    await assert.rejects(db.q(`select dd_amb_mark_payout_paid($1, null, 'r')`, [p.id]), /payout is cancelled/)
    const p2 = await db.one(`select * from dd_amb_create_payout($1, null, 'y', 'manual', null)`, [a.ambId])
    assert.equal(Number(p2.amount_cents), 1200)
  })

  test('a paid payout cannot be cancelled', async () => {
    const a = await withAvailable(500)
    const p = await db.one(`select * from dd_amb_create_payout($1, null, 'x', 'manual', null)`, [a.ambId])
    await db.q(`select dd_amb_mark_payout_paid($1, null, 'r')`, [p.id])
    await assert.rejects(db.q(`select dd_amb_cancel_payout($1, null, 'oops')`, [p.id]), /cannot be cancelled/)
  })

  test('reversal while a payout is in flight: cancel nets the pair to zero', async () => {
    const a = await db.ambassador()
    const c = await db.user()
    const shop = await db.shop()
    await db.attribute(c, a.code)
    const o = await db.order(c, shop, { subtotal: 20, total: 25 })
    await db.setStatus(o, 'delivered')
    await db.expirePending()
    const p = await db.one(`select * from dd_amb_create_payout($1, null, 'x', 'manual', null)`, [a.ambId])
    await db.refund(o, 25)                                          // locked → clawback
    await db.q(`select dd_amb_cancel_payout($1, null, 'refund')`, [p.id])
    const rows = await db.ledger(a.ambId)
    assert.deepEqual(rows.map((r) => [r.kind, r.status]), [['first_order', 'reversed'], ['clawback', 'reversed']])
    assert.equal((await db.stats(a.ambId)).available_cents, 0)
  })

  test('suspended ambassadors cannot be paid and nothing is ever negative-paid', async () => {
    const a = await withAvailable(500)
    await db.q('select dd_amb_set_status($1, $2, null, null)', [a.ambId, 'suspended'])
    await assert.rejects(db.q(`select dd_amb_create_payout($1, null, 'x', 'manual', null)`, [a.ambId]), /ambassador is suspended/)
    await assert.rejects(db.q(`insert into dd_ambassador_payouts (ambassador_id, amount_cents, idempotency_key) values ($1, 0, 'z')`, [a.ambId]), /check constraint/)
  })

  test('every payout action is in the audit log', async () => {
    const a = await withAvailable(500)
    const admin = await db.user({ role: 'admin' })
    const p = await db.one(`select * from dd_amb_create_payout($1, $2, 'x', 'zelle', null)`, [a.ambId, admin])
    await db.q(`select dd_amb_mark_payout_paid($1, $2, 'Z-1')`, [p.id, admin])
    const actions = (await db.q(`select action, actor_user_id from dd_ambassador_audit_log where ambassador_id = $1 order by id`, [a.ambId]))
    assert.deepEqual(actions.map((r) => r.action), ['status_approved', 'payout_created', 'payout_paid'])
    assert.equal(actions[2].actor_user_id, admin)
  })
})

describe('payout prerequisites', () => {
  async function owed(opts) {
    const a = await db.ambassador(opts)
    await db.q(`select dd_amb_add_commission($1, 'adjustment', 500, 0, $2, null, null, null, null, null, null, 'seed', '{}')`, [a.ambId, `seed:${a.ambId}`])
    return a
  }
  test('no payout without a W-9 on file', async () => {
    const a = await owed({ w9: false })
    await assert.rejects(db.q(`select dd_amb_create_payout($1, null, 'x', 'manual', null)`, [a.ambId]), /W-9 required/)
    await db.q(`update dd_users set w9_tax_id = '987654321', w9_submitted_at = now() where id = $1`, [a.userId])
    const p = await db.one(`select * from dd_amb_create_payout($1, null, 'x', 'manual', null)`, [a.ambId])
    assert.equal(Number(p.amount_cents), 500)
  })
  test('no payout before the agreement is accepted', async () => {
    const a = await owed({ agreement: false })
    await assert.rejects(db.q(`select dd_amb_create_payout($1, null, 'x', 'manual', null)`, [a.ambId]), /agreement/)
  })
  test('deleting the account keeps the financial records', async () => {
    const a = await owed()
    await db.q('delete from dd_users where id = $1', [a.userId])
    assert.equal(await db.val('select user_id from dd_ambassadors where id = $1', [a.ambId]), null)
    assert.equal((await db.ledger(a.ambId)).length, 1)
    await assert.rejects(db.q(`select dd_amb_create_payout($1, null, 'x', 'manual', null)`, [a.ambId]), /W-9 required/)
  })
})

describe('status workflow', () => {
  test('approval creates one primary AMB code; illegal transitions are refused', async () => {
    const a = await db.ambassador()
    assert.match(a.code, /^AMB[A-HJ-NP-Z2-9]{5}$/)
    await db.q('select dd_amb_set_status($1, $2, null, null)', [a.ambId, 'suspended'])
    await db.q('select dd_amb_set_status($1, $2, null, null)', [a.ambId, 'approved'])
    assert.equal(await db.val('select count(*)::int from dd_referral_codes where ambassador_id = $1', [a.ambId]), 1)
    await assert.rejects(db.q('select dd_amb_set_status($1, $2, null, null)', [a.ambId, 'rejected']), /cannot change approved to rejected/)
    await assert.rejects(db.q('select dd_amb_set_status($1, $2, null, null)', [a.ambId, 'pending']), /cannot change/)
  })
})

describe('authorization (RLS and grants)', () => {
  test('an ambassador reads only their own rows', async () => {
    const a = await db.ambassador()
    const b = await db.ambassador()
    for (const x of [a, b]) {
      await db.q(`select dd_amb_add_commission($1, 'adjustment', 100, 0, $2, null, null, null, null, null, null, 'x', '{}')`, [x.ambId, `s:${x.ambId}`])
    }
    const auth = await db.authIdOf(a.userId)
    const amb = await db.asUser(auth, 'select id from dd_ambassadors')
    const led = await db.asUser(auth, 'select ambassador_id from dd_commission_ledger')
    const codes = await db.asUser(auth, 'select code from dd_referral_codes')
    assert.deepEqual(amb.rows.map((r) => r.id), [a.ambId])
    assert.deepEqual(led.rows.map((r) => r.ambassador_id), [a.ambId])
    assert.deepEqual(codes.rows.map((r) => r.code), [a.code])
  })

  test('admin notes are not readable by the ambassador', async () => {
    const a = await db.ambassador()
    await db.q(`update dd_ambassadors set admin_notes = 'internal' where id = $1`, [a.ambId])
    const r = await db.asUser(await db.authIdOf(a.userId), 'select admin_notes from dd_ambassadors')
    assert.match(String(r.error?.message), /permission denied/)
  })

  test('clients cannot write commissions, payouts or rules, nor read attributions', async () => {
    const a = await db.ambassador()
    const auth = await db.authIdOf(a.userId)
    const attempts = [
      [`insert into dd_commission_ledger (ambassador_id, kind, amount_cents, status, idempotency_key) values ('${a.ambId}', 'adjustment', 99999, 'available', 'hack')`],
      [`update dd_commission_ledger set amount_cents = 99999`],
      [`insert into dd_ambassador_payouts (ambassador_id, amount_cents, idempotency_key) values ('${a.ambId}', 5, 'h')`],
      [`update dd_commission_rules set amount_cents = 99999`],
      [`update dd_ambassadors set status = 'approved'`],
      [`select * from dd_referral_attributions`],
      [`select * from dd_referral_events`],
      [`select * from dd_ambassador_audit_log`],
      [`select dd_amb_create_payout('${a.ambId}', null, 'k', 'manual', null)`],
      [`select dd_amb_set_status('${a.ambId}', 'approved', null, null)`],
      [`select dd_amb_confirm_pos_merchant(gen_random_uuid(), null)`],
    ]
    for (const [sql] of attempts) {
      const r = await db.asUser(auth, sql)
      assert.ok(r.error, `expected refusal: ${sql}`)
      assert.match(r.error.message, /permission denied/, sql)
    }
  })

  test('anonymous visitors read nothing', async () => {
    await db.ambassador()
    for (const t of ['dd_ambassadors', 'dd_referral_codes', 'dd_commission_ledger', 'dd_ambassador_payouts', 'dd_commission_rules']) {
      const r = await db.asUser(null, `select * from ${t}`)
      assert.match(String(r.error?.message), /permission denied/, t)
    }
  })
})

describe('order safety', () => {
  test('a failure inside the commission engine never blocks the order update', async () => {
    const a = await db.ambassador()
    const c = await db.user()
    await db.attribute(c, a.code)
    const o = await db.order(c, await db.shop())
    // Break the engine: the rule lookup now raises.
    await db.q(`create or replace function dd_amb_rule(p_type text, p_campaign uuid) returns dd_commission_rules
                language plpgsql as $$ begin raise exception 'boom'; end $$`)
    await db.setStatus(o, 'delivered')
    assert.equal(await db.val('select status from dd_orders where id = $1', [o]), 'delivered')
  })
})
