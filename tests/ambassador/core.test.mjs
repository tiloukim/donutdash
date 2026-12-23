// Pure TypeScript helpers (Node 24 strips the types on import).
// Run: npm run test:ambassador

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import {
  normalizeCode, isValidCodeFormat, isLegacyReferralCode, safeNextPath, ambassadorNextPath,
  formatCents, parseDollarsToCents, toCsv, validateApplication, normalizeSocialLink, isFinalAttributionReason,
} from '../../lib/ambassador/core.ts'
import { ambassadorAdminAccess } from '../../lib/ambassador/access.ts'
import { getPayoutProvider, isPayoutMethod } from '../../lib/ambassador/payouts.ts'
import { translate } from '../../lib/ambassador/i18n.ts'

describe('referral codes', () => {
  test('normalize matches the SQL normalizer', () => {
    assert.equal(normalizeCode(' amb-k7q 2m '), 'AMBK7Q2M')
    assert.equal(normalizeCode(null), '')
    assert.equal(normalizeCode('<script>'), 'SCRIPT')
  })
  test('format and legacy prefixes', () => {
    assert.ok(isValidCodeFormat('AMBK7Q2M'))
    assert.ok(!isValidCodeFormat('AB1'))
    assert.ok(!isValidCodeFormat('A'.repeat(21)))
    assert.ok(isLegacyReferralCode('DRV123') && isLegacyReferralCode('SHOPABC') && !isLegacyReferralCode('AMB123'))
  })
})

describe('redirect safety', () => {
  test('only same-site paths survive', () => {
    for (const bad of ['https://evil.test', '//evil.test', '/\\evil.test', 'javascript:alert(1)', '/a\nb', '', 42, null, '/' + 'a'.repeat(400)]) {
      assert.equal(safeNextPath(bad, '/'), '/', String(bad))
    }
    assert.equal(safeNextPath('/shops?city=tyler'), '/shops?city=tyler')
  })
  test('post-login next is limited to the ambassador pages', () => {
    assert.equal(ambassadorNextPath('/ambassador'), '/ambassador')
    assert.equal(ambassadorNextPath('/ambassador#apply'), '/ambassador#apply')
    assert.equal(ambassadorNextPath('/ambassador/dashboard'), '/ambassador/dashboard')
    assert.equal(ambassadorNextPath('/ambassadorx'), null)
    assert.equal(ambassadorNextPath('/admin'), null)
    assert.equal(ambassadorNextPath('//ambassador'), null)
  })
})

describe('money in cents', () => {
  test('formatting', () => {
    assert.equal(formatCents(300), '$3.00')
    assert.equal(formatCents(-250), '-$2.50')
    assert.equal(formatCents(123456789), '$1,234,567.89')
    assert.equal(formatCents(null), '$0.00')
  })
  test('parsing admin input without float drift', () => {
    assert.equal(parseDollarsToCents('3'), 300)
    assert.equal(parseDollarsToCents('0.1'), 10)
    assert.equal(parseDollarsToCents('$1,250.05'), 125005)
    assert.equal(parseDollarsToCents('19.99'), 1999)
    assert.equal(parseDollarsToCents(0.07), 7)
    for (const bad of ['-1', '1.234', 'abc', '', '1e3', -5, NaN]) assert.equal(parseDollarsToCents(bad), null, String(bad))
  })
})

describe('CSV export', () => {
  test('quotes, escapes and defuses spreadsheet formulas', () => {
    const csv = toCsv(['a', 'b', 'c'], [['=HYPERLINK("x")', 'he said "hi", ok', -300], ['+1', null, '@sum']])
    const [h, r1, r2] = csv.trim().split('\r\n')
    assert.equal(h, 'a,b,c')
    assert.equal(r1, `"'=HYPERLINK(""x"")","he said ""hi"", ok",-300`)
    assert.equal(r2, `'+1,,'@sum`)
  })
})

describe('application validation', () => {
  const ok = { name: 'Maya Lee', email: 'Maya@Example.com', phone: '(903) 555-0100', city: 'Tyler', social_links: ['instagram.com/maya', 'https://tiktok.com/@maya'] }
  test('accepts and normalizes a good application', () => {
    const r = validateApplication(ok)
    assert.equal(r.ok, true)
    assert.equal(r.value.email, 'maya@example.com')
    assert.deepEqual(r.value.social_links, ['https://instagram.com/maya', 'https://tiktok.com/@maya'])
  })
  test('rejects bad fields with the field name', () => {
    assert.equal(validateApplication({ ...ok, name: 'M' }).field, 'name')
    assert.equal(validateApplication({ ...ok, email: 'nope' }).field, 'email')
    assert.equal(validateApplication({ ...ok, phone: '123' }).field, 'phone')
    assert.equal(validateApplication({ ...ok, social_links: ['javascript:alert(1)'] }).field, 'social_links')
    assert.equal(validateApplication({ ...ok, social_links: ['a.co/1', 'a.co/2', 'a.co/3', 'a.co/4', 'a.co/5', 'a.co/6'] }).field, 'social_links')
  })
  test('social links: http(s) only, no credentials', () => {
    assert.equal(normalizeSocialLink('ftp://x.com'), null)
    assert.equal(normalizeSocialLink('https://user:pw@x.com'), null)
    assert.equal(normalizeSocialLink('localhost'), null)
  })
})

describe('admin authorization', () => {
  test('admin can do everything', () => {
    assert.deepEqual(ambassadorAdminAccess('admin', []), { view: true, money: true })
  })
  test('managers need the page granted; only general managers touch money', () => {
    assert.deepEqual(ambassadorAdminAccess('marketing_manager', []), { view: false, money: false })
    assert.deepEqual(ambassadorAdminAccess('marketing_manager', ['marketing_manager']), { view: true, money: false })
    assert.deepEqual(ambassadorAdminAccess('field_manager', ['field_manager']), { view: true, money: false })
    assert.deepEqual(ambassadorAdminAccess('general_manager', ['general_manager']), { view: true, money: true })
    assert.deepEqual(ambassadorAdminAccess('general_manager', ['marketing_manager']), { view: false, money: false })
  })
  test('non-staff roles never get in, whatever the matrix says', () => {
    for (const role of ['customer', 'driver', 'shop_owner', 'cashier', '', null, undefined]) {
      assert.deepEqual(ambassadorAdminAccess(role, ['customer', 'driver', 'shop_owner', 'cashier', '']), { view: false, money: false }, String(role))
    }
  })
})

describe('payout providers', () => {
  test('manual methods record; Stripe Connect refuses until it is built', async () => {
    for (const m of ['manual', 'paypal', 'zelle', 'check']) {
      const p = getPayoutProvider(m)
      assert.equal(p.isManual, true)
      assert.deepEqual(await p.send({ payoutId: 'x', ambassadorId: 'y', amountCents: 100, destination: null }), { kind: 'recorded_externally' })
    }
    const stripe = getPayoutProvider('stripe_connect')
    assert.equal(stripe.isManual, false)
    assert.equal((await stripe.send({ payoutId: 'x', ambassadorId: 'y', amountCents: 100, destination: null })).kind, 'refused')
    assert.ok(isPayoutMethod('zelle') && !isPayoutMethod('venmo'))
  })
})

describe('attribution messages', () => {
  test('only a missing account is worth retrying', () => {
    assert.equal(isFinalAttributionReason('unknown_customer'), false)
    for (const r of ['attributed', 'self_referral', 'existing_customer', 'invalid_code']) assert.equal(isFinalAttributionReason(r), true)
  })
})

describe('translations', () => {
  test('placeholders survive in both languages', () => {
    assert.equal(translate('en', 'dash.toNext', { n: 3, level: 'Gold' }), '3 more referrals this month to reach Gold')
    assert.ok(translate('km', 'dash.toNext', { n: 3, level: 'Gold' }).includes('Gold'))
    assert.ok(!translate('km', 'dash.toNext', { n: 3, level: 'Gold' }).includes('{'))
  })
})
