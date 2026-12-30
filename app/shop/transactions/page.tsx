'use client'

import { useState, useEffect, useCallback } from 'react'

// Walk-in POS transactions, built for a phone first.
//
// The register's own "Today's Sales" screen was the only place these existed
// — /api/shop/orders filters to delivery + pickup, so an owner away from the
// shop could see that the day took $240 and not what any of it was.
//
// Read-only. Refund and reprint stay on the register: reprint needs the
// printer, and a refund from a phone with no drawer open and no customer
// present is a reconciliation problem rather than a feature.

type Sale = {
  id: string; shortCode: string | null; at: string; cashier: string | null
  paymentMethod: string | null; cardBrand: string | null; cardLast4: string | null
  authCode: string | null; refNumber: string | null
  subtotal: number; tax: number; taxRate: number | null; tip: number
  cardFee: number; cashDiscount: number; total: number
  refundAmount: number; refunded: boolean
  cashReceived: number | null; changeGiven: number | null
  items: { name: string; quantity: number; price: number }[]
}
type Totals = {
  net: number; cash: number; card: number; cashCount: number; cardCount: number
  tips: number; customerFees: number; cardPctFees: number; cardFlatFees: number; cardFlatRate: number; refunds: number
}

const money = (n: number) => '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const localDay = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const shiftDay = (day: string, deltaDays: number) => {
  const [y, m, d] = day.split('-').map(Number)
  const dt = new Date(y, m - 1, d + deltaDays)
  return localDay(dt)
}
const prettyDay = (day: string) => {
  const [y, m, d] = day.split('-').map(Number)
  return new Date(y, m - 1, d).toLocaleDateString('en-US', {
    weekday: 'short', month: 'short', day: 'numeric', year: 'numeric',
  })
}
// The span a range covers, inclusive — 1 for a single day. Arrows step the
// whole range by this, so a week stepped back is the previous week.
const spanDays = (from: string, to: string) => {
  const [a, b] = [from, to].map((d) => { const [y, m, dd] = d.split('-').map(Number); return new Date(y, m - 1, dd).getTime() })
  return Math.round((b - a) / 86400000) + 1
}
const prettyRange = (from: string, to: string) =>
  from === to ? prettyDay(from) : `${prettyDay(from)} – ${prettyDay(to)}`
// A time alone is ambiguous once the list spans more than one day.
const saleWhen = (iso: string, multiDay: boolean) =>
  multiDay
    ? new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
    : new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
const prettyTime = (iso: string) =>
  new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })

const prettyBrand = (b: string | null) =>
  !b ? null : b.charAt(0).toUpperCase() + b.slice(1).toLowerCase()

type Online = { count: number; sales: number; earnings: number }

type SquareSale = {
  id: string; at: string; tender: string
  cardBrand: string | null; cardLast4: string | null
  total: number; tip: number; fee: number | null; refundAmount: number
}
type SquareTotals = {
  net: number; cash: number; card: number
  cashCount: number; cardCount: number
  tips: number; fees: number; refunds: number
}
type SquareState = {
  connected: boolean
  sales: SquareSale[]
  totals: SquareTotals | null
  error?: string
}

export default function ShopTransactions() {
  // A range, not a day. from === to is the old single-day view.
  const [from, setFrom] = useState(localDay())
  const [to, setTo] = useState(localDay())
  const multiDay = from !== to
  const [sales, setSales] = useState<Sale[]>([])
  const [totals, setTotals] = useState<Totals | null>(null)
  const [online, setOnline] = useState<Online | null>(null)
  const [truncated, setTruncated] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  // Any number of sales open at once, so an owner can open the lot and read
  // every basket without tapping each row.
  const [openIds, setOpenIds] = useState<Set<string>>(new Set())
  // The sale lists start hidden: the totals are what an owner checks first,
  // and a busy day's list buries the Square section under it.
  const [showDd, setShowDd] = useState(false)
  const [showSq, setShowSq] = useState(false)
  const toggleOne = (id: string) => setOpenIds((prev) => {
    const next = new Set(prev)
    if (next.has(id)) next.delete(id); else next.add(id)
    return next
  })
  // This shop's OWN Square, or nothing. There is no platform fallback: the
  // last version of this panel read DonutDash's account and showed every
  // shop the same online orders under a heading saying "your register".
  const [sq, setSq] = useState<SquareState | null>(null)
  // The same days a week earlier (or, past a week, the period just before),
  // summed the same way as the grand total, for an up/down comparison.
  // null while loading; 'unavailable' if either register couldn't be read,
  // because a total missing one register would show a fake swing.
  const [prev, setPrev] = useState<{ key: string; total: number | 'unavailable' } | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      // The server builds the day boundaries from this, so a sale rung at
      // 7am in Tyler lands on the right date rather than the previous one.
      const tz = new Date().getTimezoneOffset()
      // The API caps at 500; a month of a busy register needs the lot, and
      // the truncation notice below covers anything beyond it.
      const limit = multiDay ? 500 : 100
      const res = await fetch(`/api/shop/walkin-sales?from=${from}&to=${to}&tz_offset=${tz}&limit=${limit}`)
      const d = await res.json()
      if (!res.ok) throw new Error(d.error || `Error ${res.status}`)
      setSales(d.sales || [])
      setTotals(d.totals || null)
      setOnline(d.online || null)
      setTruncated(!!d.truncated)

      // Fetched separately and never allowed to fail the page: the two
      // registers are independent, and an outage at Square is no reason to
      // hide the shop's own takings.
      setSq(null)
      fetch(`/api/shop/square-sales?from=${from}&to=${to}&tz_offset=${tz}`)
        .then((r) => r.json())
        .then((sqd: SquareState) => setSq(sqd))
        .catch(() => setSq({ connected: true, sales: [], totals: null, error: 'Could not reach Square.' }))

      // The comparison period. Never allowed to fail the page either.
      const back = spanDays(from, to) <= 7 ? 7 : spanDays(from, to)
      const pf = shiftDay(from, -back)
      const pt = shiftDay(to, -back)
      const key = `${from}|${to}`
      setPrev(null)
      Promise.all([
        fetch(`/api/shop/walkin-sales?from=${pf}&to=${pt}&tz_offset=${tz}&limit=1`).then((r) => r.ok ? r.json() : Promise.reject()),
        fetch(`/api/shop/square-sales?from=${pf}&to=${pt}&tz_offset=${tz}`).then((r) => r.json()),
      ])
        .then(([w, q]: [{ totals?: Totals; online?: Online }, SquareState]) => {
          if (q.connected && (q.error || !q.totals)) return setPrev({ key, total: 'unavailable' })
          const total = (w.totals?.net ?? 0) + (q.connected ? q.totals!.net : 0) + (w.online?.sales ?? 0)
          setPrev({ key, total: Math.round(total * 100) / 100 })
        })
        .catch(() => setPrev({ key, total: 'unavailable' }))

    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load sales')
      setSales([])
      setTotals(null)
      setOnline(null)
    } finally {
      setLoading(false)
    }
  }, [from, to, multiDay])

  useEffect(() => { load() }, [load])

  // Card takings less what the processor keeps. Cash is deliberately not
  // here: it is already in the till, and folding it into a "deposit" would
  // produce a number that can never be reconciled against a bank statement.
  // Card takings less the percentage the processor cuts off the batch at
  // settlement — 3.5% of what was run, which is not the same as the
  // convenience fee collected: customers pay 3.5% of the SUBTOTAL, the
  // processor takes 3.5% of the SETTLED TOTAL. Subtracting the collected
  // figure instead put this a dollar above what the bank sends, and above
  // what the register's own Banking screen says.
  //
  // The per-card charge is NOT subtracted: it is billed to the merchant
  // account monthly, so deducting it here would understate every day's
  // deposit and never match a statement.
  const ddDeposit = totals
    ? Math.round((totals.card - (totals.cardPctFees ?? 0)) * 100) / 100
    : 0
  const sqDeposit = sq?.connected && sq.totals
    ? Math.round((sq.totals.card - sq.totals.fees) * 100) / 100
    : 0
  // Everything sold, one figure: walk-in takings on every register plus
  // DonutDash online orders (food sales net of refunds).
  const sqOn = !!(sq?.connected && sq.totals)
  const walkinNet = (totals?.net ?? 0) + (sqOn ? sq!.totals!.net : 0)
  const walkinCash = (totals?.cash ?? 0) + (sqOn ? sq!.totals!.cash : 0)
  const walkinCard = (totals?.card ?? 0) + (sqOn ? sq!.totals!.card : 0)
  const walkinCount = (totals ? totals.cashCount + totals.cardCount : 0) + (sqOn ? sq!.totals!.cashCount + sq!.totals!.cardCount : 0)
  const cashCount = (totals?.cashCount ?? 0) + (sqOn ? sq!.totals!.cashCount : 0)
  const cardCount = (totals?.cardCount ?? 0) + (sqOn ? sq!.totals!.cardCount : 0)
  const onlineSales = online?.sales ?? 0
  const grandTotal = Math.round((walkinNet + onlineSales) * 100) / 100
  // The comparison total, only when it belongs to the range on screen and
  // both periods have both registers — the same rule the on-screen box uses.
  const prevTotal = prev && prev.key === `${from}|${to}` && typeof prev.total === 'number'
    && !(sq?.connected && (sq.error || !sq.totals))
    ? prev.total : null
  const cashInDrawer = Math.round(
    ((totals?.cash ?? 0) + (sq?.connected ? sq.totals?.cash ?? 0 : 0)) * 100,
  ) / 100

  const today = localDay()
  const span = spanDays(from, to)
  const atEnd = to >= today
  const setRange = (f: string, t: string) => {
    // Never let the ends cross — picking a From after To drags To along.
    if (f > t) [f, t] = [f, f]
    if (t > today) t = today
    setFrom(f); setTo(t)
  }
  const shift = (dir: -1 | 1) => {
    const f = shiftDay(from, dir * span)
    if (f > today) return
    setRange(f, shiftDay(to, dir * span))
  }
  const startOfWeek = () => {
    const d = new Date(); d.setDate(d.getDate() - d.getDay()); return localDay(d)
  }
  const startOfMonth = () => { const d = new Date(); return localDay(new Date(d.getFullYear(), d.getMonth(), 1)) }
  const presets: { label: string; f: string; t: string }[] = [
    { label: 'Today', f: today, t: today },
    { label: 'Yesterday', f: shiftDay(today, -1), t: shiftDay(today, -1) },
    { label: 'This week', f: startOfWeek(), t: today },
    { label: 'Last 7 days', f: shiftDay(today, -6), t: today },
    { label: 'This month', f: startOfMonth(), t: today },
  ]

  return (
    <div style={{ padding: '16px 14px 40px', maxWidth: 720, margin: '0 auto' }}>
      <div className="screen-only">
      <h1 style={{ fontSize: 22, fontWeight: 800, margin: '0 0 4px' }}>POS sales</h1>
      <p style={{ fontSize: 13, color: '#666', margin: '0 0 16px' }}>
        Every sale rung on the shop&apos;s register, for a day or a range of days. Figures are takings —
        what went through the till, including sales tax and the card fee — not revenue. The total at the
        top also adds your DonutDash online orders, so you see everything you sold in one number.
      </p>

      {/* Range picker. Arrows step the whole range (a day, or a week at a
          time), presets cover the common asks, and the two date fields
          are there for any span further back. */}
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 10 }}>
        <button onClick={() => shift(-1)} style={navBtn} aria-label="Previous period">‹</button>
        <div style={{ flex: 1, minWidth: 0, display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
          <label style={rangeLabel}>
            <span style={rangeCap}>From</span>
            <input
              type="date"
              value={from}
              max={today}
              onChange={(e) => e.target.value && setRange(e.target.value, to)}
              style={{ ...input, width: '100%', minWidth: 0 }}
            />
          </label>
          <label style={rangeLabel}>
            <span style={rangeCap}>To</span>
            <input
              type="date"
              value={to}
              min={from}
              max={today}
              onChange={(e) => e.target.value && setRange(from, e.target.value)}
              style={{ ...input, width: '100%', minWidth: 0 }}
            />
          </label>
        </div>
        <button
          onClick={() => shift(1)}
          disabled={atEnd}
          style={{ ...navBtn, opacity: atEnd ? 0.35 : 1 }}
          aria-label="Next period"
        >›</button>
      </div>

      <div style={{ display: 'flex', gap: 6, marginBottom: 10, flexWrap: 'wrap' }} className="no-print">
        {presets.map((p) => {
          const active = p.f === from && p.t === to
          return (
            <button
              key={p.label}
              onClick={() => setRange(p.f, p.t)}
              style={{ ...chip, ...(active ? chipActive : null) }}
            >{p.label}</button>
          )
        })}
      </div>

      <div style={{ display: 'flex', gap: 8, marginBottom: 14, flexWrap: 'wrap', alignItems: 'center' }} className="no-print">
        {multiDay && (
          <span style={{ fontSize: 13, color: '#666', fontWeight: 600 }}>{span} days</span>
        )}
        {/* Prints the range that's on screen, not "today" — an owner
            reconciling a drawer is almost always looking at days that have
            closed. */}
        <button
          onClick={() => window.print()}
          disabled={loading || !!error || (sales.length === 0 && !(sq?.sales?.length))}
          style={ghostBtn}
        >
          🖨 Print {prettyRange(from, to)}
        </button>
        {!loading && !error && totals && sq && (
          <Compare
            current={grandTotal}
            prev={prev && prev.key === `${from}|${to}` ? prev.total : null}
            label={compareLabel(from, to)}
            partial={to >= today}
            currentIncomplete={!!(sq.connected && (sq.error || !sq.totals))}
          />
        )}
      </div>

      {loading && <p style={{ color: '#666', fontSize: 14 }}>Loading…</p>}
      {error && (
        <div style={{ ...card, padding: 14, borderColor: '#F3C2C2', background: '#FFF6F6' }}>
          <p style={{ margin: 0, fontSize: 14, color: '#B42318' }}>{error}</p>
          <button onClick={load} style={{ ...ghostBtn, marginTop: 10 }}>Try again</button>
        </div>
      )}

      {!loading && !error && totals && (
        <div style={{ ...card, padding: 16, marginBottom: 14, background: '#FFF0F6', borderColor: '#FFC7E0' }}>
          <div style={{ fontSize: 12, color: '#9B1B5A', fontWeight: 700, letterSpacing: 0.4 }}>
            TOTAL SALES · WALK-IN + ONLINE
          </div>
          <div style={{ fontSize: 34, fontWeight: 800, letterSpacing: -1 }}>
            {money(grandTotal)}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: 10, marginTop: 12 }}>
            <Stat label={`Walk-in · ${walkinCount}`} value={money(walkinNet)} />
            <Stat label={`Cash · ${cashCount}`} value={money(walkinCash)} />
            <Stat label={`Card · ${cardCount}`} value={money(walkinCard)} />
            <Stat label={`Online · ${online?.count ?? 0}`} value={money(onlineSales)} />
          </div>
          <div style={{ fontSize: 12, color: '#666', marginTop: 8 }}>
            Walk-in is cash + card{sqOn ? ` (DonutDash ${money(totals.net)} · Square ${money(sq!.totals!.net)})` : ''}, including tax and card fees.
            {' '}Online is DonutDash delivery and pickup food sales after refunds
            {online && online.count > 0 ? ` — you receive ${money(online.earnings)} after commission, in your DonutDash payout` : ''}.
          </div>

          {/* What actually reaches the bank, which is not what was taken.
              Card money less the processor's cut; cash is excluded because
              it never goes through a processor at all — it is in the
              drawer, and a "deposit" figure that quietly included it would
              never match the statement. */}
          <div style={{ borderTop: '1px solid #FFC7E0', marginTop: 14, paddingTop: 12 }}>
            <div style={{ fontSize: 11, fontWeight: 800, letterSpacing: 0.6, color: '#B4005A' }}>
              EXPECTED IN THE BANK
            </div>
            <div style={{ fontSize: 24, fontWeight: 800, letterSpacing: -0.5, marginTop: 2 }}>
              {money(ddDeposit + sqDeposit)}
            </div>
            <div style={{ fontSize: 12, color: '#666', marginTop: 4 }}>
              DonutDash {money(ddDeposit)}
              {sq?.connected && sq.totals ? ` · Square ${money(sqDeposit)}` : ''}
              {cashInDrawer > 0 ? ` · ${money(cashInDrawer)} cash stays in the drawer` : ''}
            </div>
            {/* Square does not attach a processing fee until the payment
                settles, usually the next day. Today's deposit therefore
                reads high, and saying so beats having the statement
                disagree with the screen tomorrow. */}
            {sq?.connected && sq.totals && sq.totals.fees === 0 && sq.totals.cardCount > 0 && (
              <div style={{ fontSize: 11, color: '#8A6D3B', marginTop: 6 }}>
                Square hasn’t reported its fees for today yet — its deposit will be lower once they settle.
              </div>
            )}
          </div>
        </div>
      )}

      {!loading && !error && totals && (
        <>
          <SectionHead title="DonutDash POS" count={totals.cashCount + totals.cardCount} />
          {/* Net, not gross — a refunded sale should not read as money kept. */}
          <div style={{ ...card, padding: 16, marginBottom: 14 }}>
            <div style={{ fontSize: 12, color: '#666', fontWeight: 700, letterSpacing: 0.4 }}>TAKEN  ·  INCL. TAX &amp; FEES</div>
            <div style={{ fontSize: 34, fontWeight: 800, letterSpacing: -1 }}>{money(totals.net)}</div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: 10, marginTop: 14 }}>
              <Stat label={`Cash · ${totals.cashCount}`} value={money(totals.cash)} />
              <Stat label={`Card · ${totals.cardCount}`} value={money(totals.card)} />
              {/* Always shown, not only when non-zero. Square's row shows
                  tips whatever they are, and two registers whose stats
                  appear and disappear independently cannot be read side by
                  side — a missing Tips on one reads as a layout difference,
                  not as "no tips today". */}
              <Stat label="Tips" value={money(totals.tips)} />
              {/* Two fees, opposite directions, and the old single "Card
                  fees" line was the customer-paid one wearing a name that
                  could mean either. */}
              {/* Three figures because there are three, and collapsing them
                  is what made the old single line misread.

                  Customer fees  the convenience fee, collected
                  Processor      what iPOSpays deducts: 3.5% + $0.15 a card
                  Net cost       the difference, which is the only one of
                                 the three that is the shop's own money

                  The flat $0.15 is never recovered by a percentage fee, and
                  the two 3.5%s are not the same 3.5%: the customer's is on
                  the subtotal, the processor's is on the settled total with
                  tax and the fee itself inside it. Net cost is where both
                  gaps show up. */}
              {/* Named for where each one goes. Customers paid the fee and
                  the processor kept it; the per-card charge is the shop's
                  and arrives on a monthly bill rather than out of a
                  deposit. */}
              {totals.cardCount > 0 && (
                <Stat label="Fee to processor" value={money(totals.customerFees ?? 0)} />
              )}
              {/* Two charges, and the labels now match what each one is.
                  The ledger records them together in one figure per order,
                  which is why this showed $16.85 under "monthly" when the
                  monthly bill was $5.25 and the rest had already come out
                  of the deposit. */}
              {totals.cardCount > 0 && (
                <Stat label="Taken at settlement" value={`-${money(totals.cardPctFees ?? 0)}`} negative />
              )}
              {totals.cardCount > 0 && (
                <Stat
                  label={`Flat fee (${money(totals.cardFlatRate ?? 0)} × ${totals.cardCount})`}
                  value={`-${money(totals.cardFlatFees ?? 0)}`}
                  negative
                />
              )}
              {/* No net line.
                  The convenience fee and the shop's per-card charge are not
                  two sides of one number: the processor keeps the fee at
                  settlement and bills the per-card charge monthly. Setting
                  one against the other produced "Shop keeps $4.97", money
                  the shop never had. */}
              {totals.refunds > 0 && <Stat label="Refunded" value={`-${money(totals.refunds)}`} negative />}
            </div>
          </div>

          {truncated && (
            <p style={{ fontSize: 12, color: '#B54708', background: '#FFFAEB', border: '1px solid #FEDF89', borderRadius: 8, padding: '8px 10px', margin: '0 0 12px' }}>
              The list shows the most recent {sales.length} of {totals.cashCount + totals.cardCount} sales for {multiDay ? 'these days' : 'this day'}. The totals above include every sale.
            </p>
          )}

          {sales.length === 0 ? (
            <div style={{ ...card, padding: 24, textAlign: 'center' }}>
              <p style={{ margin: 0, color: '#666', fontSize: 14 }}>No POS sales {multiDay ? 'in this range' : 'on this day'}.</p>
            </div>
          ) : (
            <>
            <ListToggle open={showDd} count={sales.length} onClick={() => setShowDd(!showDd)} />
            {showDd && <div style={{ ...card, overflow: 'hidden' }}>
              {sales.map((s, i) => (
                <SaleRow
                  key={s.id}
                  sale={s}
                  first={i === 0}
                  open={openIds.has(s.id)}
                  multiDay={multiDay}
                  onToggle={() => toggleOne(s.id)}
                />
              ))}
            </div>}
            </>
          )}
        </>
      )}

      {/* This shop's OWN Square register.
          Rendered only when the shop has connected one — most shops have
          not, and an empty Square section on every shop's page is how the
          last version came to show DonutDash's online orders to merchants
          who had nothing to do with them. */}
      {!loading && !error && sq?.connected && (
        <div style={{ marginTop: 26 }}>
          <SectionHead title="Square POS" count={sq.sales.length} />

          {sq.error ? (
            <div style={{ ...card, padding: 14, borderColor: '#F3C2C2', background: '#FFF6F6' }}>
              <p style={{ margin: 0, fontSize: 14, color: '#B42318' }}>{sq.error}</p>
            </div>
          ) : sq.totals && (
            <>
              <div style={{ ...card, padding: 16, marginBottom: 14 }}>
                <div style={{ fontSize: 12, color: '#666', fontWeight: 700, letterSpacing: 0.4 }}>TAKEN  ·  INCL. TAX &amp; FEES</div>
                <div style={{ fontSize: 34, fontWeight: 800, letterSpacing: -1 }}>{money(sq.totals.net)}</div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: 10, marginTop: 14 }}>
                  <Stat label={`Cash · ${sq.totals.cashCount}`} value={money(sq.totals.cash)} />
                  <Stat label={`Card · ${sq.totals.cardCount}`} value={money(sq.totals.card)} />
                  <Stat label="Tips" value={money(sq.totals.tips)} />
                  {/* Square's own cut, which is the same kind of number as
                      Shop fees on the register above — both are money the
                      processor keeps, so both are shown as a deduction. */}
                  <Stat label="Square fees" value={`-${money(sq.totals.fees)}`} negative />
                  {sq.totals.refunds > 0 && <Stat label="Refunded" value={`-${money(sq.totals.refunds)}`} negative />}
                </div>
              </div>

              {sq.sales.length === 0 ? (
                <div style={{ ...card, padding: 24, textAlign: 'center' }}>
                  <p style={{ margin: 0, color: '#666', fontSize: 14 }}>No Square sales {multiDay ? 'in this range' : 'on this day'}.</p>
                </div>
              ) : (
                <>
                  <ListToggle open={showSq} count={sq.sales.length} onClick={() => setShowSq(!showSq)} />
                  {showSq && (
                    <div style={{ ...card, overflow: 'hidden' }}>
                      {sq.sales.map((s, i) => (
                        <SquareRow key={s.id} sale={s} first={i === 0} multiDay={multiDay} />
                      ))}
                    </div>
                  )}
                </>
              )}
            </>
          )}
        </div>
      )}
      </div>

      {/* ------------------------------------------------------------------
          Print view. Hidden on screen, and the ONLY thing visible on paper.
          The screen list collapses each sale behind a tap, which is right for
          a phone and useless on a printout — this lays every transaction for
          the selected day out flat, with the totals that have to reconcile
          against the drawer and the bank.
          ------------------------------------------------------------------ */}
      <style>{`
        #pos-print { display: none; }
        @media print {
          /* display:none, not visibility:hidden. Hidden elements still occupy
             their space, so a 59-sale day printed the report followed by
             several blank sheets where the on-screen list used to be. */
          .screen-only, .no-print { display: none !important; }
          #pos-print { display: block !important; }
          /* Each register starts a fresh sheet. They reconcile against
             different statements — the DonutDash batch against the processor,
             Square against Square — so a page that straddles both is a page
             that has to be cut in half before either can be filed. */
          .print-page { break-before: page; page-break-before: always; }
          .print-page:first-of-type { break-before: auto; page-break-before: auto; }
          table { page-break-inside: auto; }
          tr { page-break-inside: avoid; page-break-after: auto; }
          thead { display: table-header-group; }
          @page { margin: 14mm; }
        }
      `}</style>

      <div id="pos-print">
        <h2 style={{ fontSize: 18, fontWeight: 800, margin: '0 0 2px' }}>POS sales — {prettyRange(from, to)}</h2>
        <p style={{ fontSize: 11, color: '#444', margin: '0 0 12px' }}>
          Takings: what went through the till, including sales tax and the card fee. Not revenue.
          {truncated ? ` The sale list below shows the most recent ${sales.length}; the totals include every sale.` : ''}
        </p>

        {totals && (
          <table style={printTable}>
            <tbody>
              <tr><td style={ptLabel}>Taken — DonutDash ({totals.cashCount + totals.cardCount} sales)</td><td style={ptNum}>{money(totals.net)}</td></tr>
              {sq?.connected && sq.totals ? (
                <tr><td style={ptLabel}>Taken — Square ({sq.totals.cashCount + sq.totals.cardCount} sales)</td><td style={ptNum}>{money(sq.totals.net)}</td></tr>
              ) : null}
              <tr><td style={{ ...ptLabel, fontWeight: 800 }}>Walk-in taken</td><td style={{ ...ptNum, fontWeight: 800 }}>{money(walkinNet)}</td></tr>
              <tr><td style={ptLabel}>Cash ({totals.cashCount + (sq?.connected ? sq.totals?.cashCount ?? 0 : 0)})</td><td style={ptNum}>{money(totals.cash + (sq?.connected ? sq.totals?.cash ?? 0 : 0))}</td></tr>
              <tr><td style={ptLabel}>Card ({totals.cardCount + (sq?.connected ? sq.totals?.cardCount ?? 0 : 0)})</td><td style={ptNum}>{money(totals.card + (sq?.connected ? sq.totals?.card ?? 0 : 0))}</td></tr>
              <tr><td style={ptLabel}>Tips</td><td style={ptNum}>{money(totals.tips + (sq?.connected ? sq.totals?.tips ?? 0 : 0))}</td></tr>
              {totals.refunds > 0 ? <tr><td style={ptLabel}>Refunds</td><td style={ptNum}>-{money(totals.refunds)}</td></tr> : null}
              <tr><td style={ptLabel}>Online — DonutDash delivery &amp; pickup ({online?.count ?? 0} orders, food sales after refunds)</td><td style={ptNum}>{money(onlineSales)}</td></tr>
              <tr><td style={{ ...ptLabel, fontWeight: 800 }}>Total sales (walk-in + online)</td><td style={{ ...ptNum, fontWeight: 800 }}>{money(grandTotal)}</td></tr>
              {prevTotal !== null ? (
                <>
                  <tr><td style={ptLabel}>Total sales, {compareLabel(from, to)}</td><td style={ptNum}>{money(prevTotal)}</td></tr>
                  <tr>
                    <td style={ptLabel}>Change vs {compareLabel(from, to)}{to >= today ? ' (today not over yet)' : ''}</td>
                    <td style={{ ...ptNum, fontWeight: 800 }}>{changeText(grandTotal, prevTotal)}</td>
                  </tr>
                </>
              ) : null}
              <tr><td style={{ ...ptLabel, fontWeight: 800 }}>Expected in the bank</td><td style={{ ...ptNum, fontWeight: 800 }}>{money(ddDeposit + sqDeposit)}</td></tr>
              {cashInDrawer > 0 ? <tr><td style={ptLabel}>Cash stays in the drawer</td><td style={ptNum}>{money(cashInDrawer)}</td></tr> : null}
              {online && online.count > 0 ? <tr><td style={ptLabel}>Online — paid to you by DonutDash after commission</td><td style={ptNum}>{money(online.earnings)}</td></tr> : null}
            </tbody>
          </table>
        )}

        {sales.length > 0 && (
          <div className="print-page">
            <h3 style={printH3}>DonutDash register — {sales.length} sale{sales.length === 1 ? '' : 's'}</h3>
            {/* The same fee lines the screen shows for this register. They are
                what the deposit is reconciled against, so a printout without
                them can't be checked off a statement — which is most of why
                anyone prints this. Labels match the screen exactly; two
                figures that mean different things must not read alike. */}
            {totals && (
              <table style={printTable}>
                <tbody>
                  <tr><td style={ptLabel}>Taken · incl. tax &amp; fees</td><td style={ptNum}>{money(totals.net)}</td></tr>
                  <tr><td style={ptLabel}>Cash · {totals.cashCount}</td><td style={ptNum}>{money(totals.cash)}</td></tr>
                  <tr><td style={ptLabel}>Card · {totals.cardCount}</td><td style={ptNum}>{money(totals.card)}</td></tr>
                  {totals.tips > 0 ? <tr><td style={ptLabel}>Tips</td><td style={ptNum}>{money(totals.tips)}</td></tr> : null}
                  {totals.cardCount > 0 ? (
                    <>
                      <tr><td style={ptLabel}>Fee to processor</td><td style={ptNum}>{money(totals.customerFees ?? 0)}</td></tr>
                      <tr><td style={ptLabel}>Taken at settlement</td><td style={ptNum}>-{money(totals.cardPctFees ?? 0)}</td></tr>
                      <tr>
                        <td style={ptLabel}>Flat fee ({money(totals.cardFlatRate ?? 0)} × {totals.cardCount})</td>
                        <td style={ptNum}>-{money(totals.cardFlatFees ?? 0)}</td>
                      </tr>
                    </>
                  ) : null}
                  {totals.refunds > 0 ? <tr><td style={ptLabel}>Refunded</td><td style={ptNum}>-{money(totals.refunds)}</td></tr> : null}
                  <tr><td style={{ ...ptLabel, fontWeight: 800 }}>Expected in the bank</td><td style={{ ...ptNum, fontWeight: 800 }}>{money(ddDeposit)}</td></tr>
                </tbody>
              </table>
            )}
            <table style={printTable}>
              <colgroup>
                <col style={{ width: multiDay ? '15%' : '9%' }} /><col style={{ width: '8%' }} />
                <col style={{ width: '15%' }} /><col />
                <col style={{ width: '8%' }} /><col style={{ width: '11%' }} />
              </colgroup>
              <thead>
                <tr>
                  <th style={ptTh}>Time</th><th style={ptTh}>Ref</th><th style={ptTh}>Payment</th>
                  <th style={{ ...ptTh, whiteSpace: 'normal' }}>Items</th><th style={{ ...ptTh, textAlign: 'right' }}>Tip</th>
                  <th style={{ ...ptTh, textAlign: 'right' }}>Total</th>
                </tr>
              </thead>
              <tbody>
                {sales.map((row) => (
                  <tr key={row.id}>
                    <td style={ptTd}>{multiDay ? saleWhen(row.at, true) : prettyTime(row.at)}</td>
                    <td style={ptTd}>{row.shortCode ?? '—'}</td>
                    <td style={ptTd}>
                      {row.paymentMethod === 'cash'
                        ? 'Cash'
                        : [prettyBrand(row.cardBrand), row.cardLast4].filter(Boolean).join(' ') || 'Card'}
                      {row.refunded ? ' · REFUNDED' : ''}
                    </td>
                    <td style={ptItems}>{row.items.map((i) => `${i.quantity}x ${i.name}`).join(', ') || '—'}</td>
                    <td style={ptNum}>{row.tip ? money(row.tip) : '—'}</td>
                    <td style={ptNum}>{money(row.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {sq?.connected && sq.sales.length > 0 && (
          <div className="print-page">
            {/* Repeated because this is now its own sheet, and a page of
                figures with no date on it is useless once it's filed. */}
            <h3 style={printH3}>Square — {prettyRange(from, to)} — {sq.sales.length} sale{sq.sales.length === 1 ? '' : 's'}</h3>
            {/* Square reports one fee figure, not the split DonutDash has —
                showing an empty "flat fee" row here would invent a number. */}
            {sq.totals && (
              <table style={printTable}>
                <tbody>
                  <tr><td style={ptLabel}>Taken</td><td style={ptNum}>{money(sq.totals.net)}</td></tr>
                  <tr><td style={ptLabel}>Cash · {sq.totals.cashCount}</td><td style={ptNum}>{money(sq.totals.cash)}</td></tr>
                  <tr><td style={ptLabel}>Card · {sq.totals.cardCount}</td><td style={ptNum}>{money(sq.totals.card)}</td></tr>
                  {sq.totals.tips > 0 ? <tr><td style={ptLabel}>Tips</td><td style={ptNum}>{money(sq.totals.tips)}</td></tr> : null}
                  <tr><td style={ptLabel}>Square fees</td><td style={ptNum}>-{money(sq.totals.fees)}</td></tr>
                  {sq.totals.refunds > 0 ? <tr><td style={ptLabel}>Refunded</td><td style={ptNum}>-{money(sq.totals.refunds)}</td></tr> : null}
                  <tr><td style={{ ...ptLabel, fontWeight: 800 }}>Expected in the bank</td><td style={{ ...ptNum, fontWeight: 800 }}>{money(sqDeposit)}</td></tr>
                </tbody>
              </table>
            )}
            <table style={printTable}>
              <colgroup>
                <col style={{ width: '18%' }} /><col />
                <col style={{ width: '15%' }} /><col style={{ width: '18%' }} />
              </colgroup>
              <thead>
                <tr>
                  <th style={ptTh}>Time</th><th style={ptTh}>Payment</th>
                  <th style={{ ...ptTh, textAlign: 'right' }}>Tip</th>
                  <th style={{ ...ptTh, textAlign: 'right' }}>Total</th>
                </tr>
              </thead>
              <tbody>
                {sq.sales.map((row) => (
                  <tr key={row.id}>
                    <td style={ptTd}>{multiDay ? saleWhen(row.at, true) : prettyTime(row.at)}</td>
                    <td style={ptTd}>
                      {[prettyBrand(row.cardBrand), row.cardLast4].filter(Boolean).join(' ') || row.tender}
                      {row.refundAmount > 0 ? ' · REFUNDED' : ''}
                    </td>
                    <td style={ptNum}>{row.tip ? money(row.tip) : '—'}</td>
                    <td style={ptNum}>{money(row.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {sales.length === 0 && !(sq?.sales?.length) && (
          <p style={{ fontSize: 12 }}>No sales {multiDay ? 'in this range' : 'on this day'}.</p>
        )}
      </div>
    </div>
  )
}

/** Square reports payments, not line items — a basket would need its Orders
 *  API and a second round trip per sale. Time, tender and amount is what a
 *  reconciliation needs anyway. */
function SquareRow({ sale, first, multiDay }: { sale: SquareSale; first: boolean; multiDay: boolean }) {
  const time = saleWhen(sale.at, multiDay)
  const brand = sale.cardBrand
    ? sale.cardBrand.charAt(0) + sale.cardBrand.slice(1).toLowerCase()
    : null
  const how = sale.tender === 'CASH'
    ? 'Cash'
    : brand && sale.cardLast4 ? `${brand} ${sale.cardLast4}` : 'Card'
  const refunded = sale.refundAmount > 0
  return (
    <div style={{ padding: '12px 14px', borderTop: first ? 'none' : '1px solid #F0F0F0', display: 'flex', alignItems: 'center', gap: 10 }}>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontWeight: 700, fontSize: 14 }}>{time}</div>
        <div style={{ fontSize: 12, color: '#666' }}>
          {how}
          {sale.tip > 0 && ` · ${money(sale.tip)} tip`}
          {refunded && ` · refunded ${money(sale.refundAmount)}`}
        </div>
      </div>
      <div style={{ fontWeight: 800, fontSize: 16, color: refunded ? '#B42318' : '#111' }}>
        {money(sale.total)}
      </div>
    </div>
  )
}

function Stat({ label, value, negative, positive }: {
  label: string; value: string; negative?: boolean; positive?: boolean
}) {
  // Three states, not two. Money out is red, money kept is green, and
  // everything else is just a number — a figure that can go either way
  // needs to say which way it went without the reader doing the sum.
  const color = negative ? '#B42318' : positive ? '#0F7B45' : '#111'
  return (
    <div>
      <div style={{ fontSize: 11, color: '#777', fontWeight: 600 }}>{label}</div>
      <div style={{ fontSize: 17, fontWeight: 700, color }}>{value}</div>
    </div>
  )
}

function ListToggle({ open, count, onClick }: { open: boolean; count: number; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      aria-expanded={open}
      style={{
        width: '100%', padding: '11px 14px', marginBottom: open ? 8 : 0, borderRadius: 12,
        border: '1px solid #F3C6DD', background: '#FFF', color: '#E6007E',
        fontWeight: 700, fontSize: 14, cursor: 'pointer',
      }}
    >
      {open ? 'Hide sales ▲' : `Show all ${count} sale${count === 1 ? '' : 's'} ▼`}
    </button>
  )
}

/** What the comparison is against, in words an owner reads at a glance. */
function compareLabel(from: string, to: string) {
  const span = spanDays(from, to)
  const back = span <= 7 ? 7 : span
  const pf = shiftDay(from, -back)
  const [y, m, d] = pf.split('-').map(Number)
  const day = new Date(y, m - 1, d)
  if (span === 1) {
    return `last ${day.toLocaleDateString('en-US', { weekday: 'long' })}, ${day.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`
  }
  return span <= 7 ? 'the same days last week' : `the ${span} days before`
}

/** "▲ +$131.54 (+16.2%)" — arrows as well as signs, so it reads on a
 *  black-and-white printout where green and red don't survive. */
function changeText(current: number, prev: number) {
  const diff = Math.round((current - prev) * 100) / 100
  const up = diff >= 0
  const pct = prev > 0 ? ` (${up ? '+' : '−'}${(Math.abs(diff / prev) * 100).toFixed(1)}%)` : ''
  return `${diff === 0 ? '±' : up ? '▲ +' : '▼ −'}${money(Math.abs(diff))}${pct}`
}

function Compare({ current, prev, label, partial, currentIncomplete }: {
  current: number; prev: number | 'unavailable' | null; label: string; partial: boolean; currentIncomplete: boolean
}) {
  const box: React.CSSProperties = { display: 'inline-flex', flexDirection: 'column', padding: '6px 12px', borderRadius: 10, border: '1px solid #EEE', background: '#FFF', fontSize: 13, lineHeight: 1.35 }
  if (prev === null) return <span style={{ ...box, color: '#999' }}>Comparing with {label}…</span>
  if (prev === 'unavailable' || currentIncomplete) {
    return <span style={{ ...box, color: '#999' }}>Couldn&apos;t compare with {label}: a register didn&apos;t load.</span>
  }
  const diff = Math.round((current - prev) * 100) / 100
  const up = diff >= 0
  const color = diff === 0 ? '#555' : up ? '#0F7B45' : '#B42318'
  return (
    <span style={box}>
      <span style={{ color: '#666', fontWeight: 600 }}>vs {label}: {money(prev)}</span>
      <span style={{ color, fontWeight: 800, fontSize: 15 }}>{changeText(current, prev)}</span>
      {partial && <span style={{ color: '#999', fontSize: 11.5 }}>Today isn&apos;t over yet, so it will catch up.</span>}
    </span>
  )
}

function SectionHead({ title, count }: { title: string; count: number }) {
  return (
    <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, margin: '0 0 10px' }}>
      <h2 style={{ fontSize: 15, fontWeight: 800, margin: 0 }}>{title}</h2>
      <span style={{ fontSize: 12, color: '#777' }}>{count} sale{count === 1 ? '' : 's'}</span>
    </div>
  )
}



function SaleRow({ sale, first, open, onToggle, multiDay }: { sale: Sale; first: boolean; open: boolean; onToggle: () => void; multiDay: boolean }) {
  const time = saleWhen(sale.at, multiDay)
  const brand = prettyBrand(sale.cardBrand)
  const how = sale.paymentMethod === 'cash'
    ? 'Cash'
    : brand && sale.cardLast4 ? `${brand} ${sale.cardLast4}` : 'Card'

  return (
    <div style={{ borderTop: first ? 'none' : '1px solid #F0EAEF' }}>
      <button
        onClick={onToggle}
        style={{
          width: '100%', display: 'flex', alignItems: 'center', gap: 12, padding: '13px 14px',
          background: 'none', border: 'none', cursor: 'pointer', textAlign: 'left',
        }}
      >
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 15, fontWeight: 700 }}>
            {time}
            {sale.shortCode && <span style={{ color: '#999', fontWeight: 600 }}> · {sale.shortCode}</span>}
          </div>
          <div style={{ fontSize: 12.5, color: '#666', marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {how}
            {sale.cashier && ` · ${sale.cashier}`}
            {sale.items.length > 0 && ` · ${sale.items.reduce((n, i) => n + i.quantity, 0)} item${sale.items.reduce((n, i) => n + i.quantity, 0) === 1 ? '' : 's'}`}
          </div>
        </div>
        <div style={{ textAlign: 'right' }}>
          <div style={{
            fontSize: 16, fontWeight: 800,
            textDecoration: sale.refunded ? 'line-through' : 'none',
            color: sale.refunded ? '#999' : '#111',
          }}>{money(sale.total)}</div>
          {sale.refunded && (
            <div style={{ fontSize: 11, color: '#B42318', fontWeight: 700 }}>
              refunded {money(sale.refundAmount)}
            </div>
          )}
        </div>
        <span style={{ color: '#BBB', fontSize: 13 }}>{open ? '▲' : '▼'}</span>
      </button>

      {open && (
        <div style={{ padding: '0 14px 14px', fontSize: 13.5 }}>
          <div style={{ background: '#FAFAFA', borderRadius: 8, padding: 12 }}>
            {sale.items.map((it, i) => (
              <Line key={i} label={it.quantity > 1 ? `${it.quantity} × ${it.name}` : it.name} value={money(it.price * it.quantity)} />
            ))}
            <div style={{ borderTop: '1px dashed #DDD', margin: '8px 0' }} />
            <Line label="Subtotal" value={money(sale.subtotal)} />
            {sale.cashDiscount > 0 && <Line label="Cash discount" value={`-${money(sale.cashDiscount)}`} />}
            <Line
              label={sale.taxRate ? `Tax (${(sale.taxRate * 100).toFixed(sale.taxRate * 100 % 1 === 0 ? 0 : 2)}%)` : 'Tax'}
              value={money(sale.tax)}
            />
            {sale.tip > 0 && <Line label="Tip" value={money(sale.tip)} />}
            {sale.cardFee > 0 && <Line label="Card fee" value={money(sale.cardFee)} />}
            <div style={{ borderTop: '1px dashed #DDD', margin: '8px 0' }} />
            <Line label="Total" value={money(sale.total)} bold />
            {sale.cashReceived != null && (
              <>
                <Line label="Cash tendered" value={money(sale.cashReceived)} />
                <Line label="Change" value={money(sale.changeGiven ?? 0)} />
              </>
            )}
            {(sale.authCode || sale.refNumber) && (
              <div style={{ marginTop: 10, paddingTop: 8, borderTop: '1px dashed #DDD', fontSize: 11.5, color: '#777' }}>
                {sale.authCode && <div>Authorization: {sale.authCode}</div>}
                {/* The Ref # is what reconciles this row against the iPOSpays
                    Transactions log, which is the reason to show it at all. */}
                {sale.refNumber && <div>Ref #: {sale.refNumber}</div>}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

function Line({ label, value, bold }: { label: string; value: string; bold?: boolean }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, padding: '2px 0', fontWeight: bold ? 800 : 400 }}>
      <span style={{ color: bold ? '#111' : '#555' }}>{label}</span>
      <span>{value}</span>
    </div>
  )
}

// table-layout:fixed is the point. With auto layout the Items column took the
// width it wanted and squeezed the rest to nothing, so "TOTAL" printed as
// "TO/TA/L" and $23.14 came out as "$2/3.1/4" — a money column broken across
// three lines is worse than no column at all.
const printTable: React.CSSProperties = { width: '100%', borderCollapse: 'collapse', fontSize: 11, marginBottom: 14, tableLayout: 'fixed' }
// Only Items may wrap. Everything else is short and fixed-shape, and wrapping
// it just makes it unreadable.
const ptItems: React.CSSProperties = { borderBottom: '1px solid #ddd', padding: '3px 4px', verticalAlign: 'top', overflowWrap: 'anywhere' }
const printH3: React.CSSProperties = { fontSize: 13, fontWeight: 800, margin: '14px 0 6px' }
const ptTh: React.CSSProperties = { whiteSpace: 'nowrap', textAlign: 'left', borderBottom: '1px solid #000', padding: '3px 4px', fontSize: 10, textTransform: 'uppercase', letterSpacing: 0.3 }
const ptTd: React.CSSProperties = { whiteSpace: 'nowrap', borderBottom: '1px solid #ddd', padding: '3px 4px', verticalAlign: 'top' }
const ptLabel: React.CSSProperties = { padding: '2px 4px' }
const ptNum: React.CSSProperties = { whiteSpace: 'nowrap', padding: '3px 4px', textAlign: 'right', fontVariantNumeric: 'tabular-nums', borderBottom: '1px solid #ddd' }

const card: React.CSSProperties = { background: '#fff', borderRadius: 12, border: '1px solid #FFE4EF' }
const input: React.CSSProperties = { padding: '10px 12px', borderRadius: 8, border: '1px solid #ddd', fontSize: 16 }
const navBtn: React.CSSProperties = { padding: '10px 16px', borderRadius: 8, border: '1px solid #ddd', background: '#fff', fontSize: 18, fontWeight: 700, cursor: 'pointer', lineHeight: 1 }
const ghostBtn: React.CSSProperties = { padding: '8px 14px', borderRadius: 8, border: '1px solid #ddd', background: '#fff', fontSize: 13, fontWeight: 700, cursor: 'pointer' }
const rangeLabel: React.CSSProperties = { flex: '1 1 140px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2 }
const rangeCap: React.CSSProperties = { fontSize: 11, fontWeight: 700, color: '#777', letterSpacing: 0.3 }
const chip: React.CSSProperties = { padding: '6px 12px', borderRadius: 999, border: '1px solid #ddd', background: '#fff', fontSize: 13, fontWeight: 700, cursor: 'pointer' }
const chipActive: React.CSSProperties = { background: '#FF1F8E', borderColor: '#FF1F8E', color: '#fff' }
