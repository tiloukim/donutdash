# DonutDash Ambassador Platform

Ambassadors share a personal link (`/r/<CODE>`) or code. They earn commissions when the
customers and shops they bring in complete orders. Admins review applications, set the rates,
and record payouts made outside DonutDash.

## Pages

| Path | Who | What |
| --- | --- | --- |
| `/ambassador` | everyone | Program explainer, live rates and levels, application form, application status (EN / ខ្មែរ) |
| `/ambassador/dashboard` | approved ambassadors | Tabs: **Overview** (setup checklist, news, level, stats, weekly chart, funnel, challenges, leaderboard, activity) · **Share** (link, QR, share buttons tagged by channel, custom code, invite note, printable flyers, channel results, materials) · **Referrals** (who joined and ordered, masked names) · **Earnings** (request payout, ledger, payouts, W-9) · **Settings** (email/push, leave the program, FAQ) |
| `/r/<CODE>/flyer` | anyone | Printable flyer with a QR code (`?for=shop` for shop owners), tagged `s=flyer` |
| `/r/<CODE>` | visitors | Ambassador codes → `/api/ambassador/track` (click + 30-day cookie) → ordering page. `?for=shop` → shop signup with the code. Driver (`DRV…`) and shop (`SHOP…`) codes keep their existing landing page. |
| `/admin/ambassadors` | admin, managers granted in Role Access | Overview (KPIs, cost per new customer, top ambassadors, channels, campaigns, trend) · Ambassadors (bulk approve/reject, territory and tags, bonus/deduction, forfeit, primary code) · Review (fraud holds) · Payouts (minimum, requests, bulk create, payout sheet) · Challenges & news · Rules & settings · Campaigns · Audit |

## Setup

1. **Apply the migration** (staging first). In the Supabase SQL editor, run
   `supabase/ambassador/0001_ambassador_platform.sql`. It is idempotent and wrapped in a
   transaction. It needs `dd_orders.order_type`, `fulfillment_type`, `promo_discount`,
   `refund_amount` and `short_code`, and `dd_shops.pos_enabled`, which earlier migrations added.
   Then run `supabase/ambassador/0002_ambassador_growth.sql` (same rules: idempotent, one
   transaction, needs 0001). Nothing applies either automatically.
2. **Environment variables.** Nothing new is required. Optional:

   ```bash
   # Salt for hashing visitor IPs in click analytics (any long random string).
   AMBASSADOR_IP_SALT=change-me-to-a-random-string
   # Public base URL used in ambassadors' referral links. Defaults to the request origin.
   NEXT_PUBLIC_SITE_URL=https://donutdash.app
   # Already used by the other crons; /api/cron/ambassador-release and
   # /api/cron/ambassador-notify (every 10 minutes) require it.
   CRON_SECRET=...
   ```

   `SUPABASE_SERVICE_ROLE_KEY` is only ever read on the server (`lib/supabase/server.ts`).
3. **Give managers access** (optional). New admin pages start admin-only. In `/admin/access-matrix`,
   tick `/admin/ambassadors` for the manager roles that should see it. Rules, payouts,
   POS confirmations and exports also require admin or general manager.
4. **Review the defaults** in Admin → Ambassadors → Rules & settings (rates, levels and the
   program settings below).

## Growth features (0002)

| Feature | How it works |
| --- | --- |
| Fraud holds | A first or repeat order commission is **held** when the order used a card the ambassador has used, was delivered to the ambassador's own address, or the ambassador got more than `ambassador_velocity_limit` new customers in 24 hours. Held money is never released or paid until an admin approves it (Review tab). Rejecting reverses it. |
| Custom codes | Ambassadors pick their own code once every `ambassador_vanity_cooldown_days`. Old codes keep working. DRV/SHOP/AMB prefixes, reserved words, the welcome promo code and codes used by any other referral program are refused. |
| Channel tracking | Links carry `?s=whatsapp|facebook|x|telegram|sms|email|qr|flyer|…`. The click and the customer's attribution keep the channel, so ambassadors and admins see which channels bring customers who order. |
| Challenges | Admins create time-boxed challenges or lifetime milestones (new customers, new shops or referred orders → bonus). The notify cron awards each one once per ambassador, as a `challenge_bonus` with `ambassador_bonus_pending_days`. |
| Leaderboard | This month's top ambassadors by new customers, opt-in only, shown as "Maria C.". Everyone sees their own rank. Admins can turn it off. |
| Notifications | Database triggers queue events in `dd_ambassador_notifications`. `/api/cron/ambassador-notify` sends them by email (Resend) and push, in the ambassador's language. Application, approval, rejection, suspension and payout emails always go. The rest respect the ambassador's settings. Commissions are batched into one message. |
| Announcements | Shown on every approved ambassador's dashboard and pushed. Optionally emailed. |
| Money tools | Bonus or deduction (`dd_amb_adjust`, reason required, idempotent), forfeit all unpaid commissions (optionally on suspension), minimum payout, ambassador payout requests, bulk payout creation, a payout sheet CSV. |
| Analytics | Weekly chart, funnel and channels per ambassador. Program overview with referred sales, commissions, cost per new customer, top ambassadors, campaigns and a weekly trend. |

Program settings (`dd_platform_settings`, edited in Rules & settings):

| Key | Default |
| --- | --- |
| `ambassador_min_payout_cents` | 2500 ($25) |
| `ambassador_velocity_limit` | 10 new customers / 24 h |
| `ambassador_vanity_cooldown_days` | 30 |
| `ambassador_bonus_pending_days` | 14 |
| `ambassador_leaderboard_enabled` | true |

## Default rules (all editable)

| Rule | Amount | Min order | Pending | Window |
| --- | --- | --- | --- | --- |
| First completed customer order | $3.00 | $10.00 | 14 days | within 90 days of referral |
| Repeat order | $1.00 | $10.00 | 14 days | within 30 days of first order, no cap |
| New active merchant (first completed online order) | $25.00 | — | 30 days | within 180 days of referral |
| New paying POS merchant (admin confirms) | $50.00 | — | 30 days | — |
| Level bonus | per level (all $0 to start) | — | 14 days | — |

Levels: Bronze 1–19, Silver 20–49, Gold 50–99, Platinum 100+ qualifying referrals per calendar
month (US Central). A qualifying referral is a live first-order commission.

The min-order, pending-period and window defaults are suggestions, not decided policy.

## How commissions work

- **Order value** is the food subtotal minus promo discount minus refunds, in integer cents.
  Fees and tips never count.
- **Completed** means `delivered`, or `picked_up` on a *pickup* order. A delivery order picked up
  by the driver is not complete. POS register sales (`pos_walkin`) never earn.
- **Attribution** is first-touch and permanent: one ambassador per customer and per shop. It is
  refused for self-referrals (same account, phone or email), for customers who already have a
  non-cancelled online order, and for shops that already have a completed order.
- Everything is decided in Postgres by a trigger on `dd_orders`, so every path that completes,
  cancels or refunds an order is covered. Engine errors are logged as warnings and never block
  the order.
- **Idempotency.** Every ledger row has a unique `idempotency_key`, and partial unique indexes
  allow one live first-order commission per customer and one merchant commission of each kind
  per shop.
- **Refunds and cancellations.** Cancelling, or fully refunding, reverses the order's commissions.
  A partial refund reverses only what the order no longer qualifies for. An unpaid commission is
  marked `reversed`. One already in a payout keeps its place and gets a negative `clawback`
  that comes off the next payout. A cancelled first order lets the customer's next qualifying
  order count as their first.
- Level bonuses are not taken back if later refunds drop the month's count.

## Payouts

Payouts are manual. Nothing sends money.

1. **Ready to pay** lists available commissions, marks ambassadors who asked to be paid, and
   shows what blocks a payout (W-9, agreement, payout details). **Create payout** locks them into
   one payout record. The click carries an idempotency key, so a double click creates one payout.
   Below the minimum it asks first. **Create all eligible payouts** does this for everyone at or
   above the minimum.
   Held (fraud review) commissions are never included.
2. Pay the ambassador outside DonutDash (Zelle, PayPal, check).
3. **Mark paid** with the transaction reference, or **Cancel**, which returns the commissions
   to the pool. **Payout sheet** downloads every open payout with name, method, where to send it
   and the amount, for paying by hand or a bulk upload to your bank or PayPal. Uploading is up to you.

`lib/ambassador/payouts.ts` holds a `PayoutProvider` interface. The Stripe Connect provider
refuses until it is implemented. That file explains where a transfer and webhook would go.

## Before launch: compliance and program rules

- **One referral program per person.** A customer who used a friend/driver
  referral code can't be credited to an ambassador, and an ambassador's
  customer can't then redeem a friend code (`/api/referral`). The same goes
  for shops and the shop referral program (`/api/shop/referral`).
- **Ambassador Agreement** — `lib/ambassador/agreement.ts`. A plain-language
  **draft**: have a lawyer review it. Ambassadors accept it when applying;
  bump `AGREEMENT_VERSION` when the text changes and everyone is asked to
  accept the new version on their dashboard. No payout until accepted.
- **W-9 before payment.** Ambassadors fill in a W-9 on their dashboard
  (stored in the same `dd_users.w9_*` columns drivers use; the tax ID is never
  shown back). `dd_amb_create_payout` refuses without one. *Payouts → 1099
  report* totals what each ambassador was paid in a calendar year and flags
  who is over the 1099-NEC threshold ($600 through 2025, $2,000 from 2026 —
  confirm with your accountant). Deleting an account archives the W-9 to
  `dd_tax_archive` like drivers, and keeps the commission/payout history.
- **FTC disclosure.** Every ready-made share message and caption says the
  ambassador earns a reward (`#ad`, `#DonutDashAmbassador`), and the dashboard
  reminds them to disclose in their own posts. The agreement requires it.
- **A reason for customers to click.** An ambassador link shows an invite
  card — “Tony invited you to DonutDash” — with the current welcome offer
  from */admin/settings* (applied automatically to a new customer's first
  order). If the welcome offer is off, the card just says who invited them.

## Security

- All writes go through server routes using the service role, with the caller checked in
  `lib/ambassador/server.ts`. Admin access follows the Role Access matrix (`lib/ambassador/access.ts`).
- RLS lets an ambassador read only their own application, codes, ledger and payouts.
  `admin_notes` is hidden by column grants. Clients can write nothing. Events, attributions and
  the audit log are service-role only.
- Ambassadors never see customer contact details. In the Referrals tab, customers appear as
  first name plus last initial ("Maria C."), with the date they joined and whether they ordered.
- Territory, tags and admin notes are admin-only (no column grant).
- Visitor IPs are stored hashed. Click counting is rate-limited per IP and code.

## Tests

```bash
npm run test:ambassador   # PGlite runs the real migration in-process + pure TS helpers
npm run typecheck
npm run lint
```
