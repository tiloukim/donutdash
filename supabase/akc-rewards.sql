-- AngkorCoin (AKC) rewards — Phase 1.
--
-- AKC here is an off-chain points balance named after the AngKorCoin Solana
-- token (mint DGcoR98mryGSbvopz1Jtdv7z6rZV73GZboTzMyFDywkw). Nothing in this
-- file touches the blockchain. Withdrawing to a wallet is Phase 2 and is
-- deliberately absent.
--
-- How it differs from DonutDash Cash:
--   * Cash is funded by each shop and spendable only at that shop.
--   * AKC is funded by DonutDash and spendable at any shop — but only against
--     DonutDash's own fees (delivery + service fee) at online checkout, so a
--     shop's payout is never touched.
--
-- Rates (keep in sync with lib/akc.ts):
--   earn   10 AKC per $1 of order subtotal, on completed orders
--   spend  1,000 AKC = $1.00 off  (10 AKC = 1 cent)
--
-- Rules, same as DonutDash Cash:
--   1. Whole AKC as bigint. No floats touch a balance.
--   2. The ledger is the truth; dd_akc_accounts is a cache of it, updated only
--      in the same function that writes a ledger row.
--   3. Only the functions below move a balance. RLS is on with no policies,
--      so client roles cannot read or write either table; the functions are
--      revoked from client roles at the bottom.
--
-- Earning, refund clawback and restoring AKC spent on a cancelled order all
-- run from ONE trigger on dd_orders, so every path that completes, cancels or
-- refunds an order (driver app, register, shop dashboard, crons, admin) is
-- covered without each route remembering to call something.
--
-- Run in the Supabase SQL editor. Safe to re-run.

begin;

-- ─────────────────────────────────────────────────────────────────────────
-- Order columns
-- ─────────────────────────────────────────────────────────────────────────
alter table public.dd_orders
  add column if not exists akc_redeemed bigint not null default 0,
  add column if not exists akc_discount numeric(10,2) not null default 0;

comment on column public.dd_orders.akc_redeemed is 'AKC spent on this order (whole AKC).';
comment on column public.dd_orders.akc_discount is 'Dollars taken off the total for akc_redeemed. Platform-funded, capped at delivery + service fee.';

-- ─────────────────────────────────────────────────────────────────────────
-- Tables
-- ─────────────────────────────────────────────────────────────────────────
create table if not exists public.dd_akc_accounts (
  customer_id        uuid primary key references public.dd_users(id) on delete cascade,
  balance            bigint not null default 0 check (balance >= 0),
  lifetime_earned    bigint not null default 0,
  lifetime_redeemed  bigint not null default 0,
  -- AKC clawed back by a refund that the balance could not cover. Recovered
  -- from future earnings instead of driving the balance negative.
  recoverable_offset bigint not null default 0 check (recoverable_offset >= 0),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);

create table if not exists public.dd_akc_ledger (
  id               uuid primary key default gen_random_uuid(),
  customer_id      uuid not null references public.dd_users(id) on delete cascade,
  transaction_type text not null check (transaction_type in (
                     'EARN', 'REDEEM', 'REDEEM_RESTORE', 'REFUND_REVERSAL',
                     'CONVERSION', 'ADMIN_ADJUSTMENT')),
  amount           bigint not null,
  balance_after    bigint not null,
  order_id         uuid references public.dd_orders(id) on delete set null,
  idempotency_key  text not null unique,
  description      text,
  metadata         jsonb not null default '{}'::jsonb,
  created_at       timestamptz not null default now()
);

create index if not exists dd_akc_ledger_customer_idx on public.dd_akc_ledger (customer_id, created_at desc);
create index if not exists dd_akc_ledger_order_idx    on public.dd_akc_ledger (order_id);

alter table public.dd_akc_accounts enable row level security;
alter table public.dd_akc_ledger   enable row level security;

-- ─────────────────────────────────────────────────────────────────────────
-- Account accessor + lock
-- ─────────────────────────────────────────────────────────────────────────
-- Locks the customer's account for the rest of the transaction and returns
-- the row as it is under the lock. Every balance change goes through here, so
-- two orders completing at once cannot both compute from the same balance.
create or replace function public.dd_akc_lock_account(p_customer uuid)
returns public.dd_akc_accounts
language plpgsql security definer set search_path = public as $$
declare a public.dd_akc_accounts;
begin
  insert into public.dd_akc_accounts (customer_id) values (p_customer)
  on conflict (customer_id) do nothing;
  perform pg_advisory_xact_lock(hashtextextended('akc:' || p_customer::text, 0));
  select * into a from public.dd_akc_accounts where customer_id = p_customer;
  return a;
end;
$$;

-- ─────────────────────────────────────────────────────────────────────────
-- EARN — 10 AKC per $1 of subtotal, once per order, on completion
-- ─────────────────────────────────────────────────────────────────────────
create or replace function public.dd_akc_earn(p_order_id uuid)
returns public.dd_akc_ledger
language plpgsql security definer set search_path = public as $$
declare
  o public.dd_orders;
  a public.dd_akc_accounts;
  v_key text := 'earn:' || p_order_id::text;
  v_row public.dd_akc_ledger;
  v_gross bigint;
  v_offset bigint;
  v_applied bigint;
begin
  select * into v_row from public.dd_akc_ledger where idempotency_key = v_key;
  if found then return v_row; end if;

  select * into o from public.dd_orders where id = p_order_id;
  if not found or o.customer_id is null then return null; end if;

  -- The statuses the platform actually writes for a finished sale (same gate
  -- as dd_cash_earn).
  if coalesce(o.status, '') not in ('delivered', 'picked_up') then return null; end if;

  v_gross := floor(coalesce(o.subtotal, 0) * 10)::bigint;
  if v_gross <= 0 then return null; end if;

  a := public.dd_akc_lock_account(o.customer_id);

  -- Re-check under the lock: a concurrent call may have just earned.
  select * into v_row from public.dd_akc_ledger where idempotency_key = v_key;
  if found then return v_row; end if;

  v_offset  := least(v_gross, a.recoverable_offset);
  v_applied := v_gross - v_offset;

  insert into public.dd_akc_ledger (
    customer_id, transaction_type, amount, balance_after, order_id,
    idempotency_key, description, metadata
  ) values (
    o.customer_id, 'EARN', v_applied, a.balance + v_applied, o.id,
    v_key, 'Earned on order ' || coalesce(o.short_code, left(o.id::text, 8)),
    jsonb_build_object('gross', v_gross, 'offset_recovered', v_offset, 'subtotal', o.subtotal)
  ) returning * into v_row;

  update public.dd_akc_accounts
     set balance            = balance + v_applied,
         lifetime_earned    = lifetime_earned + v_applied,
         recoverable_offset = recoverable_offset - v_offset,
         updated_at         = now()
   where customer_id = o.customer_id;

  return v_row;
end;
$$;

-- ─────────────────────────────────────────────────────────────────────────
-- REDEEM — called by online checkout BEFORE the card is charged
-- ─────────────────────────────────────────────────────────────────────────
-- Raises AKC_INSUFFICIENT rather than clamping: the discount is already baked
-- into the total the customer is about to be charged, so a smaller redemption
-- would mean charging less than we were paid for. Checkout aborts instead.
create or replace function public.dd_akc_redeem(p_order_id uuid, p_customer uuid, p_amount bigint)
returns public.dd_akc_ledger
language plpgsql security definer set search_path = public as $$
declare
  a public.dd_akc_accounts;
  v_key text := 'redeem:' || p_order_id::text;
  v_row public.dd_akc_ledger;
begin
  if p_amount is null or p_amount <= 0 then return null; end if;

  a := public.dd_akc_lock_account(p_customer);

  select * into v_row from public.dd_akc_ledger where idempotency_key = v_key;
  if found then return v_row; end if;

  if a.balance < p_amount then
    raise exception 'AKC_INSUFFICIENT: balance % < requested %', a.balance, p_amount;
  end if;

  insert into public.dd_akc_ledger (
    customer_id, transaction_type, amount, balance_after, order_id,
    idempotency_key, description
  ) values (
    p_customer, 'REDEEM', -p_amount, a.balance - p_amount, p_order_id,
    v_key, 'AKC applied to delivery & service fees'
  ) returning * into v_row;

  update public.dd_akc_accounts
     set balance           = balance - p_amount,
         lifetime_redeemed = lifetime_redeemed + p_amount,
         updated_at        = now()
   where customer_id = p_customer;

  return v_row;
end;
$$;

-- ─────────────────────────────────────────────────────────────────────────
-- RESTORE — give back AKC spent on an order that was cancelled or fully
-- refunded (declined card, abandoned payment link, shop cancel…)
-- ─────────────────────────────────────────────────────────────────────────
create or replace function public.dd_akc_restore_redeem(p_order_id uuid)
returns public.dd_akc_ledger
language plpgsql security definer set search_path = public as $$
declare
  r public.dd_akc_ledger;
  a public.dd_akc_accounts;
  v_key text := 'restore:' || p_order_id::text;
  v_row public.dd_akc_ledger;
  v_amount bigint;
begin
  select * into v_row from public.dd_akc_ledger where idempotency_key = v_key;
  if found then return v_row; end if;

  select * into r from public.dd_akc_ledger where idempotency_key = 'redeem:' || p_order_id::text;
  if not found then return null; end if;
  v_amount := -r.amount;
  if v_amount <= 0 then return null; end if;

  a := public.dd_akc_lock_account(r.customer_id);
  select * into v_row from public.dd_akc_ledger where idempotency_key = v_key;
  if found then return v_row; end if;

  insert into public.dd_akc_ledger (
    customer_id, transaction_type, amount, balance_after, order_id,
    idempotency_key, description
  ) values (
    r.customer_id, 'REDEEM_RESTORE', v_amount, a.balance + v_amount, p_order_id,
    v_key, 'AKC returned — order cancelled or refunded'
  ) returning * into v_row;

  update public.dd_akc_accounts
     set balance           = balance + v_amount,
         lifetime_redeemed = lifetime_redeemed - v_amount,
         updated_at        = now()
   where customer_id = r.customer_id;

  return v_row;
end;
$$;

-- ─────────────────────────────────────────────────────────────────────────
-- CLAWBACK — take back `p_share` (0–1) of an order's earned AKC, cumulative
-- ─────────────────────────────────────────────────────────────────────────
-- Cumulative: a second partial refund only claws the difference between the
-- new target and what earlier clawbacks already took (including any part that
-- went to recoverable_offset, which the ledger amount alone would miss).
create or replace function public.dd_akc_claw_earn(p_order_id uuid, p_share numeric, p_key text)
returns public.dd_akc_ledger
language plpgsql security definer set search_path = public as $$
declare
  e public.dd_akc_ledger;
  a public.dd_akc_accounts;
  v_row public.dd_akc_ledger;
  v_target bigint;
  v_already bigint;
  v_claw bigint;
  v_from_balance bigint;
  v_to_offset bigint;
begin
  select * into v_row from public.dd_akc_ledger where idempotency_key = p_key;
  if found then return v_row; end if;

  select * into e from public.dd_akc_ledger where idempotency_key = 'earn:' || p_order_id::text;
  if not found then return null; end if;

  a := public.dd_akc_lock_account(e.customer_id);
  select * into v_row from public.dd_akc_ledger where idempotency_key = p_key;
  if found then return v_row; end if;

  v_target := round(coalesce((e.metadata->>'gross')::bigint, e.amount) * least(1, greatest(0, p_share)));
  select coalesce(sum((metadata->>'clawback')::bigint), 0) into v_already
    from public.dd_akc_ledger
   where order_id = p_order_id and transaction_type = 'REFUND_REVERSAL';

  v_claw := v_target - v_already;
  if v_claw <= 0 then return null; end if;

  v_from_balance := least(v_claw, a.balance);
  v_to_offset    := v_claw - v_from_balance;

  insert into public.dd_akc_ledger (
    customer_id, transaction_type, amount, balance_after, order_id,
    idempotency_key, description, metadata
  ) values (
    e.customer_id, 'REFUND_REVERSAL', -v_from_balance, a.balance - v_from_balance, p_order_id,
    p_key, 'Earned AKC reversed after refund or cancellation',
    jsonb_build_object('clawback', v_claw, 'to_offset', v_to_offset, 'share', p_share)
  ) returning * into v_row;

  update public.dd_akc_accounts
     set balance            = balance - v_from_balance,
         recoverable_offset = recoverable_offset + v_to_offset,
         updated_at         = now()
   where customer_id = e.customer_id;

  return v_row;
end;
$$;

-- Refund: claw back earned AKC in proportion to the refund; a full refund also
-- returns any AKC the customer spent on the order.
create or replace function public.dd_akc_reverse_refund(p_order_id uuid)
returns void
language plpgsql security definer set search_path = public as $$
declare
  o public.dd_orders;
  v_refunded bigint;
  v_total bigint;
begin
  select * into o from public.dd_orders where id = p_order_id;
  if not found then return; end if;
  v_refunded := round(coalesce(o.refund_amount, 0) * 100)::bigint;
  if v_refunded <= 0 then return; end if;
  v_total := greatest(round(coalesce(o.total, 0) * 100)::bigint, 1);

  if v_refunded >= v_total then
    perform public.dd_akc_restore_redeem(p_order_id);
  end if;
  perform public.dd_akc_claw_earn(
    p_order_id,
    least(1.0, v_refunded::numeric / v_total::numeric),
    'reversal:' || p_order_id::text || ':' || v_refunded::text
  );
end;
$$;

-- ─────────────────────────────────────────────────────────────────────────
-- The trigger
-- ─────────────────────────────────────────────────────────────────────────
-- Errors are caught and logged as warnings: a rewards problem must never
-- block an order from completing, cancelling or refunding.
create or replace function public.dd_akc_order_sync()
returns trigger
language plpgsql security definer set search_path = public as $$
begin
  begin
    if new.status = 'cancelled' then
      if tg_op = 'INSERT' or old.status is distinct from 'cancelled' then
        perform public.dd_akc_restore_redeem(new.id);
        perform public.dd_akc_claw_earn(new.id, 1.0, 'reversal:' || new.id::text || ':cancel');
      end if;
    elsif new.status in ('delivered', 'picked_up') and new.customer_id is not null then
      perform public.dd_akc_earn(new.id);
    end if;

    if tg_op = 'UPDATE' and coalesce(new.refund_amount, 0) > coalesce(old.refund_amount, 0) then
      perform public.dd_akc_reverse_refund(new.id);
    end if;
  exception when others then
    raise warning 'AKC sync failed for order %: %', new.id, sqlerrm;
  end;
  return null;
end;
$$;

drop trigger if exists dd_akc_order_sync on public.dd_orders;
create trigger dd_akc_order_sync
  after insert or update of status, customer_id, refund_amount on public.dd_orders
  for each row execute function public.dd_akc_order_sync();

-- ─────────────────────────────────────────────────────────────────────────
-- Lock down: server (service_role) only
-- ─────────────────────────────────────────────────────────────────────────
revoke all on function public.dd_akc_lock_account(uuid)            from public, anon, authenticated;
revoke all on function public.dd_akc_earn(uuid)                    from public, anon, authenticated;
revoke all on function public.dd_akc_redeem(uuid, uuid, bigint)    from public, anon, authenticated;
revoke all on function public.dd_akc_restore_redeem(uuid)          from public, anon, authenticated;
revoke all on function public.dd_akc_claw_earn(uuid, numeric, text) from public, anon, authenticated;
revoke all on function public.dd_akc_reverse_refund(uuid)          from public, anon, authenticated;
revoke all on function public.dd_akc_order_sync()                  from public, anon, authenticated;
grant execute on function public.dd_akc_earn(uuid)                 to service_role;
grant execute on function public.dd_akc_redeem(uuid, uuid, bigint) to service_role;
grant execute on function public.dd_akc_restore_redeem(uuid)       to service_role;
grant execute on function public.dd_akc_reverse_refund(uuid)       to service_role;

-- Ledger vs cached balance. Should always be empty.
create or replace view public.dd_akc_account_drift
with (security_invoker = true) as
  select a.customer_id,
         a.balance                     as account_balance,
         coalesce(sum(l.amount), 0)    as ledger_balance,
         a.balance - coalesce(sum(l.amount), 0) as drift
    from public.dd_akc_accounts a
    left join public.dd_akc_ledger l on l.customer_id = a.customer_id
   group by a.customer_id, a.balance
  having a.balance <> coalesce(sum(l.amount), 0);

-- ─────────────────────────────────────────────────────────────────────────
-- Convert the old loyalty points (10 AKC per point)
-- ─────────────────────────────────────────────────────────────────────────
-- dd_loyalty points were ALREADY converted once, into DonutDash Cash, by
-- donutdash-cash.sql (ledger key 'convert:loyalty:<user>'), but the points
-- column was never zeroed and kept accruing afterwards. Only the points earned
-- since that conversion are turned into AKC here, so nobody is paid twice.
--
-- Idempotent per user. dd_loyalty stays in place as the evidence.
do $$
declare
  r record;
  a public.dd_akc_accounts;
  v_key text;
  v_already bigint;
  v_points bigint;
  v_akc bigint;
  v_has_cash boolean := to_regclass('public.dd_cash_ledger') is not null;
begin
  for r in
    select l.user_id, l.points
      from public.dd_loyalty l
      join public.dd_users u on u.id = l.user_id
     where l.points > 0
  loop
    v_key := 'convert:loyalty:' || r.user_id::text;
    if exists (select 1 from public.dd_akc_ledger where idempotency_key = v_key) then
      continue;
    end if;

    v_already := 0;
    if v_has_cash then
      execute 'select coalesce(max((metadata->>''points'')::bigint), 0)
                 from public.dd_cash_ledger where idempotency_key = $1'
        into v_already using v_key;
    end if;

    v_points := greatest(r.points - v_already, 0);
    if v_points = 0 then continue; end if;
    v_akc := v_points * 10;

    a := public.dd_akc_lock_account(r.user_id);
    insert into public.dd_akc_ledger (
      customer_id, transaction_type, amount, balance_after,
      idempotency_key, description, metadata
    ) values (
      r.user_id, 'CONVERSION', v_akc, a.balance + v_akc,
      v_key, 'Converted from loyalty points at 1 point = 10 AKC',
      jsonb_build_object('points', v_points, 'points_already_converted_to_cash', v_already)
    );
    update public.dd_akc_accounts
       set balance         = balance + v_akc,
           lifetime_earned = lifetime_earned + v_akc,
           updated_at      = now()
     where customer_id = r.user_id;
  end loop;
end $$;

commit;
