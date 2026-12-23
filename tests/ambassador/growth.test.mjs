// Migration 0002 — fraud holds, vanity codes, challenges, leaderboard,
// notifications, payouts tools, analytics. Runs the real SQL in PGlite.

import { test, describe, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { freshDb } from './db.mjs'

let db
beforeEach(async () => { db = await freshDb() })
afterEach(async () => { await db.close() })

describe('fraud review holds', () => {
  test('a referred order paid with the ambassador’s own card is held, not released', async () => {
    const a = await db.ambassador()
    const shop = await db.shop()
    const own = await db.order(a.userId, shop, { card: 'fp_amb' })
    await db.setStatus(own, 'delivered')
    await db.referredOrder(a, { shop, card: 'fp_amb' })
    const [e] = await db.q(`select held, risk_flags, status from dd_commission_ledger where ambassador_id = $1`, [a.ambId])
    assert.equal(e.held, true)
    assert.deepEqual(e.risk_flags, ['shared_card'])
    await db.expirePending()
    assert.equal(await db.val(`select status from dd_commission_ledger where ambassador_id = $1`, [a.ambId]), 'pending')
  })

  test('same delivery address as the ambassador is held; a different one is not', async () => {
    const a = await db.ambassador()
    const shop = await db.shop()
    const own = await db.order(a.userId, shop, { address: '12 Main St', city: 'Tyler' })
    await db.setStatus(own, 'delivered')
    await db.referredOrder(a, { shop, address: ' 12 MAIN ST ', city: 'tyler' })
    await db.referredOrder(a, { shop, address: '99 Oak Ave', city: 'Tyler' })
    const rows = await db.q(`select held, risk_flags from dd_commission_ledger where ambassador_id = $1 order by created_at`, [a.ambId])
    assert.deepEqual(rows.map((r) => r.held), [true, false])
    assert.deepEqual(rows[0].risk_flags, ['shared_address'])
  })

  test('first orders beyond the 24-hour velocity limit are held', async () => {
    await db.setting('ambassador_velocity_limit', 2)
    const a = await db.ambassador()
    for (let i = 0; i < 3; i++) await db.referredOrder(a)
    const held = await db.q(`select held from dd_commission_ledger where ambassador_id = $1 order by created_at`, [a.ambId])
    assert.deepEqual(held.map((r) => r.held), [false, false, true])
  })

  test('review: approve releases when due; reject reverses; both are audited', async () => {
    await db.setting('ambassador_velocity_limit', 0)
    const a = await db.ambassador()
    await db.referredOrder(a)
    await db.referredOrder(a)
    const [e1, e2] = await db.q(`select id from dd_commission_ledger where ambassador_id = $1 order by created_at`, [a.ambId])
    await db.q(`update dd_commission_ledger set available_at = now() - interval '1 day'`)
    await db.q('select dd_amb_review_hold($1, null, true, null)', [e1.id])
    await db.q('select dd_amb_review_hold($1, null, false, $2)', [e2.id, 'Same household'])
    const rows = await db.q(`select status, held, reversal_reason from dd_commission_ledger where ambassador_id = $1 order by created_at`, [a.ambId])
    assert.deepEqual(rows.map((r) => [r.status, r.held]), [['available', false], ['reversed', false]])
    assert.equal(rows[1].reversal_reason, 'Same household')
    await assert.rejects(db.q('select dd_amb_review_hold($1, null, true, null)', [e1.id]), /not on hold/)
    const actions = (await db.q(`select action from dd_ambassador_audit_log where ambassador_id = $1`, [a.ambId])).map((r) => r.action)
    assert.ok(actions.includes('hold_approved') && actions.includes('hold_rejected'))
  })
})

describe('custom codes', () => {
  test('an ambassador picks a code; the old one keeps working', async () => {
    const a = await db.ambassador()
    const row = await db.one(`select * from dd_amb_set_vanity_code($1, 'maria', null, false)`, [a.ambId])
    assert.equal(row.code, 'MARIA')
    const codes = await db.q(`select code, is_primary, is_active from dd_referral_codes where ambassador_id = $1 order by created_at`, [a.ambId])
    assert.deepEqual(codes.map((c) => [c.code, c.is_primary, c.is_active]), [[a.code, false, true], ['MARIA', true, true]])
    const c = await db.user()
    assert.equal((await db.attribute(c, a.code)).ok, true)
  })

  test('taken, reserved, badly formed and too-soon changes are refused; admins skip the cooldown', async () => {
    const a = await db.ambassador()
    const b = await db.ambassador()
    await db.q(`select dd_amb_set_vanity_code($1, 'TONY', null, false)`, [a.ambId])
    await assert.rejects(db.q(`select dd_amb_set_vanity_code($1, 'TONY', null, false)`, [b.ambId]), /taken/)
    await db.q(`update dd_users set referral_code = 'DRVJOE1' where id = $1`, [await db.user()])
    await assert.rejects(db.q(`select dd_amb_set_vanity_code($1, 'DRVJOE1', null, false)`, [b.ambId]), /reserved/)
    await assert.rejects(db.q(`select dd_amb_set_vanity_code($1, 'DONUTDASH', null, false)`, [b.ambId]), /reserved/)
    await db.setting('welcome_promo_code', 'tyler10')
    await assert.rejects(db.q(`select dd_amb_set_vanity_code($1, 'TYLER10', null, false)`, [b.ambId]), /reserved/)
    await assert.rejects(db.q(`select dd_amb_set_vanity_code($1, 'AB', null, false)`, [b.ambId]), /4 to 20/)
    await assert.rejects(db.q(`select dd_amb_set_vanity_code($1, 'TONY2', null, false)`, [a.ambId]), /change your code again/)
    const r = await db.one(`select * from dd_amb_set_vanity_code($1, 'TONY2', null, true)`, [a.ambId])
    assert.equal(r.code, 'TONY2')
  })

  test('pending ambassadors cannot choose a code', async () => {
    const a = await db.ambassador({ status: 'pending' })
    await assert.rejects(db.q(`select dd_amb_set_vanity_code($1, 'EARLY', null, false)`, [a.ambId]), /approved/)
  })
})

describe('challenges and milestones', () => {
  test('reaching the target pays the bonus once; reversed or held orders do not count', async () => {
    const a = await db.ambassador()
    const ch = await db.val(`insert into dd_ambassador_challenges (name, metric, target, reward_cents) values ('First 2', 'first_orders', 2, 1000) returning id`)
    const first = await db.referredOrder(a)
    assert.equal(await db.val('select dd_amb_award_challenges()'), 0)
    await db.setStatus(first.order, 'cancelled')
    await db.referredOrder(a)
    assert.equal(await db.val('select dd_amb_challenge_progress($1, $2)', [a.ambId, ch]), 1)
    await db.referredOrder(a)
    assert.equal(await db.val('select dd_amb_award_challenges()'), 1)
    assert.equal(await db.val('select dd_amb_award_challenges()'), 0)
    const bonus = await db.q(`select amount_cents::int as amount, status from dd_commission_ledger where ambassador_id = $1 and kind = 'challenge_bonus'`, [a.ambId])
    assert.deepEqual(bonus, [{ amount: 1000, status: 'pending' }])
  })

  test('a time-limited challenge only counts orders inside its window', async () => {
    const a = await db.ambassador()
    await db.referredOrder(a)
    const ch = await db.val(`insert into dd_ambassador_challenges (name, metric, target, reward_cents, starts_at, ends_at)
                             values ('Holiday', 'first_orders', 1, 500, now() + interval '1 hour', now() + interval '2 days') returning id`)
    assert.equal(await db.val('select dd_amb_challenge_progress($1, $2)', [a.ambId, ch]), 0)
    assert.equal(await db.val('select dd_amb_award_challenges()'), 0)
  })
})

describe('leaderboard', () => {
  test('only opted-in ambassadors are listed, by first name and initial; rank counts everyone', async () => {
    const a = await db.ambassador()
    const b = await db.ambassador()
    await db.q(`update dd_ambassadors set name = 'Maria  de la Cruz', leaderboard_opt_in = true where id = $1`, [a.ambId])
    await db.referredOrder(a)
    await db.referredOrder(b)
    await db.referredOrder(b)
    const board = await db.q('select rank, display_name, referrals from dd_amb_leaderboard(10)')
    assert.deepEqual(board, [{ rank: 1, display_name: 'Maria C.', referrals: 1 }])
    assert.equal(await db.val('select dd_amb_my_rank($1)', [a.ambId]), 2)
    assert.equal(await db.val('select dd_amb_my_rank($1)', [b.ambId]), 1)
  })
})

describe('notifications outbox', () => {
  test('application, approval, commission, payout and announcement each queue one notification', async () => {
    const a = await db.ambassador({ status: 'pending' })
    await db.q('select dd_amb_set_status($1, $2, null, null)', [a.ambId, 'approved'])
    const code = await db.val('select code from dd_referral_codes where ambassador_id = $1', [a.ambId])
    await db.referredOrder({ ...a, code })
    await db.expirePending()
    const p = await db.one(`select * from dd_amb_create_payout($1, null, 'k1', 'zelle', null)`, [a.ambId])
    await db.q(`select dd_amb_mark_payout_paid($1, null, 'ZEL-1')`, [p.id])
    await db.q(`select dd_amb_mark_payout_paid($1, null, 'ZEL-1')`, [p.id])
    await db.q(`insert into dd_ambassador_announcements (title, body) values ('Holiday push', 'Double bonus this week')`)
    const kinds = (await db.notifications(a.ambId)).map((n) => n.kind)
    assert.deepEqual(kinds, ['application_received', 'approved', 'commission', 'payout_paid', 'announcement'])
  })

  test('a held commission notifies as held, not as earned', async () => {
    await db.setting('ambassador_velocity_limit', 0)
    const a = await db.ambassador()
    await db.referredOrder(a)
    const kinds = (await db.notifications(a.ambId)).map((n) => n.kind)
    assert.ok(kinds.includes('held'))
    assert.ok(!kinds.includes('commission'))
  })

  test('creating a payout clears the payout request', async () => {
    const a = await db.ambassador()
    await db.referredOrder(a)
    await db.expirePending()
    await db.q(`update dd_ambassadors set payout_requested_at = now() where id = $1`, [a.ambId])
    await db.q(`select dd_amb_create_payout($1, null, 'k2', 'manual', null)`, [a.ambId])
    assert.equal(await db.val('select payout_requested_at from dd_ambassadors where id = $1', [a.ambId]), null)
  })
})

describe('money tools', () => {
  test('adjustments: bonuses add, deductions reduce the next payout, keys are idempotent', async () => {
    const a = await db.ambassador()
    await db.referredOrder(a)
    await db.expirePending()
    const key = randomUUID()
    await db.q(`select dd_amb_adjust($1, null, 500, 'Event bonus', $2)`, [a.ambId, key])
    await db.q(`select dd_amb_adjust($1, null, 500, 'Event bonus', $2)`, [a.ambId, key])
    await db.q(`select dd_amb_adjust($1, null, -100, 'Duplicate correction', $2)`, [a.ambId, randomUUID()])
    await assert.rejects(db.q(`select dd_amb_adjust($1, null, 100, '  ', $2)`, [a.ambId, randomUUID()]), /reason/)
    const p = await db.one(`select * from dd_amb_create_payout($1, null, 'k3', 'manual', null)`, [a.ambId])
    assert.equal(Number(p.amount_cents), 300 + 500 - 100)
  })

  test('forfeit on suspension reverses unpaid commissions but not ones already in a payout', async () => {
    const a = await db.ambassador()
    await db.referredOrder(a)
    await db.expirePending()
    await db.q(`select dd_amb_create_payout($1, null, 'k4', 'manual', null)`, [a.ambId])
    await db.referredOrder(a)
    assert.equal(await db.val('select dd_amb_forfeit_unpaid($1, null, $2)', [a.ambId, 'Fake accounts']), 1)
    const rows = await db.q(`select status, payout_id is not null as locked from dd_commission_ledger where ambassador_id = $1 order by created_at`, [a.ambId])
    assert.deepEqual(rows.map((r) => [r.status, r.locked]), [['available', true], ['reversed', false]])
  })

  test('payable detail shows eligibility, minimum and blockers', async () => {
    await db.setting('ambassador_min_payout_cents', 500)
    const ok = await db.ambassador()
    await db.q(`update dd_ambassadors set payout_details = 'zelle@example.test' where id = $1`, [ok.ambId])
    const noW9 = await db.ambassador({ w9: false })
    for (const amb of [ok, ok, noW9]) await db.referredOrder(amb)
    await db.expirePending()
    const rows = await db.q('select ambassador_id, available_cents::int as cents, eligible, meets_minimum, blockers from dd_amb_payable_detail()')
    const byId = Object.fromEntries(rows.map((r) => [r.ambassador_id, r]))
    assert.deepEqual([byId[ok.ambId].cents, byId[ok.ambId].eligible, byId[ok.ambId].meets_minimum, byId[ok.ambId].blockers], [600, true, true, []])
    assert.equal(byId[noW9.ambId].eligible, false)
    assert.equal(byId[noW9.ambId].meets_minimum, false)
    assert.deepEqual(byId[noW9.ambId].blockers, ['no_w9', 'no_payout_details'])
  })
})

describe('analytics', () => {
  test('weekly series, channels and program overview add up', async () => {
    const a = await db.ambassador()
    await db.q(`insert into dd_referral_events (ambassador_id, event_type, channel) values ($1, 'click', 'instagram'), ($1, 'click', 'instagram'), ($1, 'click', null)`, [a.ambId])
    const { customer } = await db.referredOrder(a)
    await db.q(`update dd_referral_attributions set channel = 'instagram' where customer_id = $1`, [customer])

    const series = await db.q('select * from dd_amb_series($1, 4)', [a.ambId])
    assert.equal(series.length, 4)
    const thisWeek = series.at(-1)
    assert.deepEqual([thisWeek.clicks, thisWeek.new_customers, thisWeek.first_orders, Number(thisWeek.earned_cents)], [3, 1, 1, 300])

    const ch = await db.q('select * from dd_amb_channels($1)', [a.ambId])
    assert.deepEqual(ch.map((r) => [r.channel, r.clicks, r.new_customers, r.first_orders]), [['instagram', 2, 1, 1], ['direct', 1, 0, 0]])

    const o = await db.val(`select dd_amb_program_overview(now() - interval '1 day', now() + interval '1 minute')`)
    assert.equal(o.new_customers, 1)
    assert.equal(o.clicks, 3)
    assert.equal(o.referred_gmv_cents, 2000)
    assert.equal(o.earned_cents, 300)
    assert.equal(o.cost_per_new_customer_cents, 300)
    assert.equal(o.top[0].id, a.ambId)
  })
})

describe('authorization for the new tables', () => {
  test('ambassadors read only their own notifications; nobody else reads admin-only columns', async () => {
    const a = await db.ambassador()
    const b = await db.ambassador()
    await db.q(`update dd_ambassadors set territory = 'East Texas' where id = $1`, [a.ambId])
    const mine = await db.asUser(await db.authIdOf(a.userId), 'select ambassador_id from dd_ambassador_notifications')
    assert.ok(mine.rows.length > 0 && mine.rows.every((r) => r.ambassador_id === a.ambId))
    const terr = await db.asUser(await db.authIdOf(a.userId), 'select territory from dd_ambassadors')
    assert.ok(terr.error, 'territory must not be readable by ambassadors')
    const write = await db.asUser(await db.authIdOf(b.userId), `insert into dd_ambassador_challenges (name, metric, target, reward_cents) values ('x', 'first_orders', 1, 1)`)
    assert.ok(write.error)
    const rpc = await db.asUser(await db.authIdOf(b.userId), `select dd_amb_adjust($1, null, 100000, 'free money', 'x')`, [b.ambId])
    assert.ok(rpc.error)
  })
})
