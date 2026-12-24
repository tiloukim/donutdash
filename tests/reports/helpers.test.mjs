// Report helpers: paging past PostgREST's 1,000-row cap, shop-local
// calendar math, and refund-aware sales tax. Run: npm run test:reports
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fetchAllRows, fetchInChunks, PAGE_SIZE } from '../../lib/supabase/fetch-all.ts'
import { zonedMidnightUtc, zonedParts, zonedYearRange } from '../../lib/timezone.ts'
import { taxAfterRefund } from '../../lib/constants.ts'

// A fake PostgREST: returns at most 1,000 rows per request, like the real one.
const fakeTable = (n) => (from, to) => {
  const hi = Math.min(to, from + 999, n - 1)
  const data = []
  for (let i = from; i <= hi; i++) data.push({ id: i, total: 1 })
  return Promise.resolve({ data, error: null })
}

test('fetchAllRows returns every row past the 1,000 cap', async () => {
  for (const n of [0, 1, 999, 1000, 1001, 2345, 5000]) {
    const rows = await fetchAllRows(fakeTable(n))
    assert.equal(rows.length, n, `n=${n}`)
    assert.equal(new Set(rows.map((r) => r.id)).size, n, 'no duplicates')
  }
})

test('fetchAllRows requests pages in order without gaps', async () => {
  const asked = []
  await fetchAllRows((from, to) => { asked.push([from, to]); return fakeTable(2500)(from, to) })
  assert.deepEqual(asked, [[0, 999], [1000, 1999], [2000, 2999]])
  assert.equal(PAGE_SIZE, 1000)
})

test('fetchAllRows surfaces errors instead of returning a partial set', async () => {
  let calls = 0
  await assert.rejects(fetchAllRows(() => (++calls === 2
    ? Promise.resolve({ data: null, error: { message: 'boom' } })
    : fakeTable(5000)(0, 999))), /boom/)
})

test('fetchInChunks splits a long id list', async () => {
  const seen = []
  const ids = Array.from({ length: 450 }, (_, i) => i)
  const out = await fetchInChunks(ids, async (chunk) => { seen.push(chunk.length); return chunk })
  assert.deepEqual(seen, [200, 200, 50])
  assert.equal(out.length, 450)
})

test('Central midnight, including both DST change days', () => {
  assert.equal(zonedMidnightUtc(2026, 12, 1).toISOString(), '2026-12-01T06:00:00.000Z')
  assert.equal(zonedMidnightUtc(2026, 7, 1).toISOString(), '2026-07-01T05:00:00.000Z')
  assert.equal(zonedMidnightUtc(2026, 3, 8).toISOString(), '2026-03-08T06:00:00.000Z')
  assert.equal(zonedMidnightUtc(2026, 11, 1).toISOString(), '2026-11-01T05:00:00.000Z')
  assert.equal(zonedMidnightUtc(2026, 12, 32).toISOString(), '2027-01-01T06:00:00.000Z', 'day overflow')
  assert.equal(zonedMidnightUtc(2026, 13, 1).toISOString(), '2027-01-01T06:00:00.000Z', 'month overflow')
})

test('New Year\'s Eve evening sales stay in their own year', () => {
  const y = zonedYearRange(2026)
  assert.equal(y.start, '2026-01-01T06:00:00.000Z')
  assert.equal(y.end, '2027-01-01T06:00:00.000Z')
  const nye9pm = '2027-01-01T03:00:00.000Z' // 9pm Dec 31 Central
  assert.ok(nye9pm >= y.start && nye9pm < y.end)
  assert.equal(zonedParts(nye9pm).ymd, '2026-12-31')
})

test('local hour and weekday', () => {
  assert.equal(zonedParts('2026-12-23T18:30:00Z').hour, 12)
  assert.equal(zonedParts('2026-12-20T18:00:00Z').weekday, 0) // Sunday
  assert.equal(zonedParts('2026-12-21T03:00:00Z').weekday, 0, '9pm Sunday Central is still Sunday')
  assert.equal(zonedParts('2026-12-23T12:00:00Z', 'America/Los_Angeles').hour, 4)
})

test('sales tax after refund is proportional', () => {
  assert.equal(taxAfterRefund({ tax: 2, total: 20, refund_amount: 0 }), 2)
  assert.equal(taxAfterRefund({ tax: 2, total: 20, refund_amount: 2 }), 1.8)
  assert.equal(taxAfterRefund({ tax: 2, total: 20, refund_amount: 20 }), 0)
  assert.equal(taxAfterRefund({ tax: 2, total: 20, refund_amount: 50 }), 0)
  assert.equal(taxAfterRefund({ tax: null, total: 20, refund_amount: 1 }), 0)
})

test('fetchAllByKeyset pages by last id and stops on a short page', async () => {
  const { fetchAllByKeyset } = await import('../../lib/supabase/fetch-all.ts')
  const ids = Array.from({ length: 2345 }, (_, i) => String(i).padStart(5, '0'))
  const afters = []
  const rows = await fetchAllByKeyset((after) => {
    afters.push(after)
    const start = after == null ? 0 : ids.indexOf(after) + 1
    return Promise.resolve({ data: ids.slice(start, start + 1000).map((id) => ({ id })), error: null })
  })
  assert.equal(rows.length, 2345)
  assert.deepEqual(afters, [null, '00999', '01999'])
})
