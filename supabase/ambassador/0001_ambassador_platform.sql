-- ═════════════════════════════════════════════════════════════════════════
-- DonutDash Ambassador Platform — migration 0001
-- ═════════════════════════════════════════════════════════════════════════
-- Run in the Supabase SQL editor (or `psql -f`) AFTER the base schema,
-- pos-extensions.sql, pickup-orders.sql, order-refund-details.sql,
-- referrals.sql, shop-referrals.sql and driver-w9-data.sql. Safe
-- to re-run: every object is created idempotently and the seeds use
-- ON CONFLICT DO NOTHING, so admin-edited values are never overwritten.
--
-- What it adds
--   dd_ambassadors              applications + approved ambassadors
--   dd_referral_codes           one or more codes per ambassador (/r/<code>)
--   dd_ambassador_campaigns     campaigns: landing page, dates, materials
--   dd_referral_events          clicks / signups / checkout code entries
--   dd_referral_attributions    customer → ambassador, shop → ambassador
--   dd_commission_rules         admin-configurable amounts and conditions
--   dd_ambassador_levels        Bronze/Silver/Gold/Platinum + bonuses
--   dd_commission_ledger        every commission, reversal and clawback
--   dd_ambassador_payouts       admin-approved manual payouts
--   dd_ambassador_audit_log     who did what, for every admin action
--
-- Money is integer cents everywhere (bigint). dd_orders keeps dollars as
-- numeric; the engine converts with round(x * 100) at the boundary.
--
-- How commissions happen
--   A trigger on dd_orders (like the AKC reward trigger) calls
--   dd_amb_order_sync on every status / refund change, so every path that
--   completes, cancels or refunds an order is covered — checkout, shop
--   portal, POS, driver app, admin tools, crons. It never blocks the order:
--   failures are caught and raised as warnings.
--
--   Every ledger row has a unique idempotency_key, and partial unique
--   indexes allow at most one live first-order commission per attribution
--   and one live merchant commission per shop, so retries, duplicate
--   webhooks and concurrent updates cannot pay twice.
--
-- One referral program per person: a customer who used a customer/driver
-- referral code (dd_users.referred_by, dd_referrals) cannot also be credited
-- to an ambassador, and a shop in dd_shop_referrals cannot be either. The
-- API routes for those programs refuse the reverse case.
--
-- Nothing here moves real money. Payouts are recorded by an admin after
-- they have paid the ambassador outside the system, and only once the
-- ambassador has a W-9 on file (dd_users.w9_*, shared with drivers).
-- ═════════════════════════════════════════════════════════════════════════

begin;

-- ─────────────────────────────────────────────────────────────────────────
-- Tables
-- ─────────────────────────────────────────────────────────────────────────

create table if not exists public.dd_ambassadors (
  id               uuid primary key default gen_random_uuid(),
  -- Set null if the account is deleted: commissions and payouts are financial
  -- records and stay (the tax data is archived by /api/account/delete).
  user_id          uuid unique references public.dd_users(id) on delete set null,
  name             text not null check (length(btrim(name)) between 1 and 120),
  email            text not null check (length(email) between 3 and 254),
  phone            text check (phone is null or length(phone) <= 32),
  city             text check (city is null or length(city) <= 120),
  social_links     jsonb not null default '[]'::jsonb check (jsonb_typeof(social_links) = 'array'),
  motivation       text check (motivation is null or length(motivation) <= 2000),
  status           text not null default 'pending'
                     check (status in ('pending', 'approved', 'rejected', 'suspended')),
  status_reason    text check (status_reason is null or length(status_reason) <= 1000),
  payout_method    text check (payout_method is null or payout_method in ('manual', 'paypal', 'zelle', 'check', 'stripe_connect')),
  payout_details   text check (payout_details is null or length(payout_details) <= 500),
  stripe_account_id text,                      -- reserved for Stripe Connect
  admin_notes      text check (admin_notes is null or length(admin_notes) <= 4000),
  -- Independent-contractor agreement (lib/ambassador/agreement.ts) the
  -- ambassador last accepted, and when.
  agreement_version     text check (agreement_version is null or length(agreement_version) <= 32),
  agreement_accepted_at timestamptz,
  applied_at       timestamptz not null default now(),
  reviewed_at      timestamptz,
  reviewed_by      uuid references public.dd_users(id) on delete set null,
  approved_at      timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index if not exists dd_ambassadors_status_idx on public.dd_ambassadors (status, applied_at desc);

create table if not exists public.dd_ambassador_campaigns (
  id               uuid primary key default gen_random_uuid(),
  name             text not null check (length(btrim(name)) between 1 and 120),
  slug             text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{0,62}$'),
  description      text check (description is null or length(description) <= 2000),
  destination_path text not null default '/' check (destination_path ~ '^/[^/]' or destination_path = '/'),
  materials        jsonb not null default '[]'::jsonb check (jsonb_typeof(materials) = 'array'),
  starts_at        timestamptz,
  ends_at          timestamptz,
  is_active        boolean not null default true,
  created_by       uuid references public.dd_users(id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  check (ends_at is null or starts_at is null or ends_at > starts_at)
);

create table if not exists public.dd_referral_codes (
  id             uuid primary key default gen_random_uuid(),
  ambassador_id  uuid not null references public.dd_ambassadors(id) on delete cascade,
  code           text not null unique check (code ~ '^[A-Z0-9]{4,20}$'),
  campaign_id    uuid references public.dd_ambassador_campaigns(id) on delete set null,
  is_primary     boolean not null default false,
  is_active      boolean not null default true,
  created_at     timestamptz not null default now()
);
create index if not exists dd_referral_codes_amb_idx on public.dd_referral_codes (ambassador_id);
create unique index if not exists dd_referral_codes_one_primary
  on public.dd_referral_codes (ambassador_id) where is_primary;

create table if not exists public.dd_referral_events (
  id             bigint generated always as identity primary key,
  ambassador_id  uuid not null references public.dd_ambassadors(id) on delete cascade,
  code_id        uuid references public.dd_referral_codes(id) on delete set null,
  event_type     text not null check (event_type in ('click', 'signup', 'checkout_code', 'merchant_signup', 'attribution_rejected')),
  visitor_id     text check (visitor_id is null or length(visitor_id) <= 64),
  ip_hash        text check (ip_hash is null or length(ip_hash) <= 128),
  user_agent     text check (user_agent is null or length(user_agent) <= 400),
  referrer       text check (referrer is null or length(referrer) <= 400),
  user_id        uuid references public.dd_users(id) on delete set null,
  metadata       jsonb not null default '{}'::jsonb,
  created_at     timestamptz not null default now()
);
create index if not exists dd_referral_events_amb_idx on public.dd_referral_events (ambassador_id, event_type, created_at desc);

create table if not exists public.dd_referral_attributions (
  id               uuid primary key default gen_random_uuid(),
  subject_type     text not null check (subject_type in ('customer', 'merchant')),
  customer_id      uuid references public.dd_users(id) on delete cascade,
  shop_id          uuid references public.dd_shops(id) on delete cascade,
  ambassador_id    uuid not null references public.dd_ambassadors(id) on delete cascade,
  code_id          uuid references public.dd_referral_codes(id) on delete set null,
  campaign_id      uuid references public.dd_ambassador_campaigns(id) on delete set null,
  source           text not null check (source in ('link', 'checkout_code', 'signup_code', 'admin')),
  attributed_at    timestamptz not null default now(),
  first_order_id   uuid references public.dd_orders(id) on delete set null,
  first_order_at   timestamptz,
  created_at       timestamptz not null default now(),
  check ((subject_type = 'customer' and customer_id is not null and shop_id is null)
      or (subject_type = 'merchant' and shop_id is not null and customer_id is null))
);
-- First touch wins: a customer (or shop) is attributed to at most one ambassador, ever.
create unique index if not exists dd_referral_attr_customer_uq on public.dd_referral_attributions (customer_id) where subject_type = 'customer';
create unique index if not exists dd_referral_attr_shop_uq     on public.dd_referral_attributions (shop_id)     where subject_type = 'merchant';
create index if not exists dd_referral_attr_amb_idx on public.dd_referral_attributions (ambassador_id, attributed_at desc);

create table if not exists public.dd_commission_rules (
  id               uuid primary key default gen_random_uuid(),
  rule_type        text not null check (rule_type in ('first_order', 'repeat_order', 'merchant_active', 'merchant_pos_paid', 'level_bonus')),
  campaign_id      uuid references public.dd_ambassador_campaigns(id) on delete cascade,
  amount_cents     bigint not null default 0 check (amount_cents between 0 and 1000000),
  min_order_cents  bigint not null default 0 check (min_order_cents >= 0),
  pending_days     integer not null default 14 check (pending_days between 0 and 365),
  -- first_order / merchant_active: days after attribution the first qualifying order must happen.
  -- repeat_order: days after the first qualifying order that repeats still earn.
  window_days      integer check (window_days is null or window_days between 1 and 3650),
  -- repeat_order: cap on repeat commissions per customer (null = no cap).
  max_count        integer check (max_count is null or max_count >= 0),
  is_active        boolean not null default true,
  updated_by       uuid references public.dd_users(id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create unique index if not exists dd_commission_rules_type_campaign_uq
  on public.dd_commission_rules (rule_type, coalesce(campaign_id, '00000000-0000-0000-0000-000000000000'::uuid));

create table if not exists public.dd_ambassador_levels (
  key              text primary key check (key ~ '^[a-z0-9_]{1,32}$'),
  name             text not null,
  min_referrals    integer not null check (min_referrals >= 1),
  bonus_cents      bigint not null default 0 check (bonus_cents between 0 and 10000000),
  sort_order       integer not null default 0,
  updated_at       timestamptz not null default now()
);

create table if not exists public.dd_ambassador_payouts (
  id               uuid primary key default gen_random_uuid(),
  ambassador_id    uuid not null references public.dd_ambassadors(id) on delete restrict,
  amount_cents     bigint not null check (amount_cents > 0),
  entry_count      integer not null default 0,
  status           text not null default 'approved' check (status in ('approved', 'paid', 'cancelled')),
  method           text not null default 'manual' check (method in ('manual', 'paypal', 'zelle', 'check', 'stripe_connect')),
  reference        text check (reference is null or length(reference) <= 200),
  notes            text check (notes is null or length(notes) <= 2000),
  idempotency_key  text not null unique,
  provider_payload jsonb not null default '{}'::jsonb,   -- for a future Stripe Connect transfer id etc.
  created_by       uuid references public.dd_users(id) on delete set null,
  paid_by          uuid references public.dd_users(id) on delete set null,
  cancelled_by     uuid references public.dd_users(id) on delete set null,
  created_at       timestamptz not null default now(),
  paid_at          timestamptz,
  cancelled_at     timestamptz
);
create index if not exists dd_ambassador_payouts_amb_idx on public.dd_ambassador_payouts (ambassador_id, created_at desc);
create index if not exists dd_ambassador_payouts_status_idx on public.dd_ambassador_payouts (status);

create table if not exists public.dd_commission_ledger (
  id               uuid primary key default gen_random_uuid(),
  ambassador_id    uuid not null references public.dd_ambassadors(id) on delete restrict,
  kind             text not null check (kind in ('first_order', 'repeat_order', 'merchant_active', 'merchant_pos_paid', 'level_bonus', 'clawback', 'adjustment')),
  amount_cents     bigint not null check (amount_cents <> 0),
  -- pending  : inside the pending period
  -- available: payable; may be locked into a payout (payout_id set)
  -- paid     : settled by a paid payout
  -- reversed : cancelled before it was paid (counts for nothing)
  status           text not null check (status in ('pending', 'available', 'paid', 'reversed')),
  available_at     timestamptz not null default now(),
  rule_id          uuid references public.dd_commission_rules(id) on delete set null,
  attribution_id   uuid references public.dd_referral_attributions(id) on delete set null,
  order_id         uuid references public.dd_orders(id) on delete set null,
  shop_id          uuid references public.dd_shops(id) on delete set null,
  customer_id      uuid references public.dd_users(id) on delete set null,
  campaign_id      uuid references public.dd_ambassador_campaigns(id) on delete set null,
  payout_id        uuid references public.dd_ambassador_payouts(id) on delete set null,
  reverses_id      uuid references public.dd_commission_ledger(id) on delete set null,
  idempotency_key  text not null unique,
  description      text,
  metadata         jsonb not null default '{}'::jsonb,
  reversed_at      timestamptz,
  reversal_reason  text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  check (amount_cents > 0 or kind in ('clawback', 'adjustment'))
);
create index if not exists dd_commission_ledger_amb_idx    on public.dd_commission_ledger (ambassador_id, created_at desc);
create index if not exists dd_commission_ledger_order_idx  on public.dd_commission_ledger (order_id);
create index if not exists dd_commission_ledger_payout_idx on public.dd_commission_ledger (payout_id);
create index if not exists dd_commission_ledger_due_idx    on public.dd_commission_ledger (available_at) where status = 'pending';
-- At most one live first-order commission per attributed customer…
create unique index if not exists dd_commission_ledger_one_first
  on public.dd_commission_ledger (attribution_id) where kind = 'first_order' and status <> 'reversed';
-- …and one live commission of each merchant kind per shop.
create unique index if not exists dd_commission_ledger_one_merchant
  on public.dd_commission_ledger (shop_id, kind) where kind in ('merchant_active', 'merchant_pos_paid') and status <> 'reversed';

create table if not exists public.dd_ambassador_audit_log (
  id               bigint generated always as identity primary key,
  actor_user_id    uuid references public.dd_users(id) on delete set null,
  ambassador_id    uuid references public.dd_ambassadors(id) on delete set null,
  action           text not null,
  details          jsonb not null default '{}'::jsonb,
  created_at       timestamptz not null default now()
);
create index if not exists dd_ambassador_audit_amb_idx on public.dd_ambassador_audit_log (ambassador_id, created_at desc);
create index if not exists dd_ambassador_audit_time_idx on public.dd_ambassador_audit_log (created_at desc);

-- ─────────────────────────────────────────────────────────────────────────
-- Seeds (configurable afterwards from /admin/ambassadors)
-- ─────────────────────────────────────────────────────────────────────────
insert into public.dd_commission_rules (rule_type, amount_cents, min_order_cents, pending_days, window_days, max_count) values
  ('first_order',       300, 1000, 14,   90, null),
  ('repeat_order',      100, 1000, 14,   30, null),
  ('merchant_active',  2500,    0, 30,  180, null),
  ('merchant_pos_paid',5000,    0, 30, null, null),
  ('level_bonus',         0,    0, 14, null, null)
on conflict do nothing;

insert into public.dd_ambassador_levels (key, name, min_referrals, bonus_cents, sort_order) values
  ('bronze',     'Bronze',     1,   0, 1),
  ('silver',     'Silver',    20,   0, 2),
  ('gold',       'Gold',      50,   0, 3),
  ('platinum',   'Platinum', 100,   0, 4)
on conflict (key) do nothing;

-- ─────────────────────────────────────────────────────────────────────────
-- Helpers
-- ─────────────────────────────────────────────────────────────────────────

-- The calling user's dd_users.id (for RLS). NULL when not signed in.
create or replace function public.dd_amb_my_user_id()
returns uuid
language sql stable security definer set search_path = public as $$
  select id from public.dd_users where auth_id = auth.uid() limit 1
$$;

create or replace function public.dd_amb_my_ambassador_id()
returns uuid
language sql stable security definer set search_path = public as $$
  select a.id from public.dd_ambassadors a
   where a.user_id = (select id from public.dd_users where auth_id = auth.uid() limit 1)
$$;

-- An online order that reached the customer. For delivery orders
-- 'picked_up' only means the driver collected it, so it does not count.
create or replace function public.dd_amb_is_completed(o public.dd_orders)
returns boolean
language sql immutable as $$
  select coalesce(o.order_type, 'delivery') in ('delivery', 'pickup')
     and (o.status = 'delivered'
          or (o.status = 'picked_up' and coalesce(o.fulfillment_type, o.order_type) = 'pickup'))
$$;

-- What an order is worth for commission purposes, in cents: food subtotal
-- less promo discount less anything refunded. Fees and tips never count.
create or replace function public.dd_amb_order_value_cents(o public.dd_orders)
returns bigint
language sql immutable as $$
  select greatest(0,
           round(coalesce(o.subtotal, 0) * 100)::bigint
         - round(coalesce(o.promo_discount, 0) * 100)::bigint
         - round(coalesce(o.refund_amount, 0) * 100)::bigint)
$$;

-- The rule in force for a type, preferring a campaign override.
create or replace function public.dd_amb_rule(p_type text, p_campaign uuid)
returns public.dd_commission_rules
language sql stable security definer set search_path = public as $$
  select r.* from public.dd_commission_rules r
   where r.rule_type = p_type
     and (r.campaign_id = p_campaign or r.campaign_id is null)
   order by (r.campaign_id is null)   -- campaign row first
   limit 1
$$;

create or replace function public.dd_amb_lock(p_ambassador uuid)
returns void
language sql as $$
  select pg_advisory_xact_lock(hashtextextended('amb:' || p_ambassador::text, 0))
$$;

create or replace function public.dd_amb_audit(p_actor uuid, p_ambassador uuid, p_action text, p_details jsonb)
returns void
language sql security definer set search_path = public as $$
  insert into public.dd_ambassador_audit_log (actor_user_id, ambassador_id, action, details)
  values (p_actor, p_ambassador, p_action, coalesce(p_details, '{}'::jsonb))
$$;

create or replace function public.dd_amb_normalize_code(p_code text)
returns text
language sql immutable as $$
  select upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'))
$$;

-- Phone numbers compared by their last 10 digits, so +1 (903) 555-0100 = 9035550100.
create or replace function public.dd_amb_phone_key(p_phone text)
returns text
language sql immutable as $$
  select nullif(right(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'), 10), '')
$$;

-- A new unique AMB code: AMB + 5 chars without look-alikes (0/O, 1/I/L).
create or replace function public.dd_amb_generate_code()
returns text
language plpgsql volatile as $$
declare
  alphabet constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  v text;
  i int;
begin
  loop
    v := 'AMB';
    for i in 1..5 loop
      v := v || substr(alphabet, 1 + floor(random() * length(alphabet))::int, 1);
    end loop;
    exit when not exists (select 1 from public.dd_referral_codes where code = v);
  end loop;
  return v;
end;
$$;

-- ─────────────────────────────────────────────────────────────────────────
-- Ledger writer — the only place commissions are inserted
-- ─────────────────────────────────────────────────────────────────────────
-- Returns the new row, or NULL when the idempotency key or a one-live-entry
-- index already holds an equivalent row (a duplicate is a quiet no-op).
create or replace function public.dd_amb_add_commission(
  p_ambassador uuid, p_kind text, p_amount bigint, p_pending_days int, p_key text,
  p_rule uuid, p_attribution uuid, p_order uuid, p_shop uuid, p_customer uuid,
  p_campaign uuid, p_description text, p_metadata jsonb
) returns public.dd_commission_ledger
language plpgsql security definer set search_path = public as $$
declare
  v_row public.dd_commission_ledger;
  v_pending boolean := coalesce(p_pending_days, 0) > 0;
begin
  if coalesce(p_amount, 0) = 0 then return null; end if;
  perform public.dd_amb_lock(p_ambassador);
  if exists (select 1 from public.dd_commission_ledger where idempotency_key = p_key) then
    return null;
  end if;
  begin
    insert into public.dd_commission_ledger (
      ambassador_id, kind, amount_cents, status, available_at, rule_id, attribution_id,
      order_id, shop_id, customer_id, campaign_id, idempotency_key, description, metadata
    ) values (
      p_ambassador, p_kind, p_amount,
      case when v_pending then 'pending' else 'available' end,
      now() + make_interval(days => coalesce(p_pending_days, 0)),
      p_rule, p_attribution, p_order, p_shop, p_customer, p_campaign, p_key, p_description,
      coalesce(p_metadata, '{}'::jsonb)
    ) returning * into v_row;
  exception when unique_violation then
    return null;
  end;
  return v_row;
end;
$$;

-- ─────────────────────────────────────────────────────────────────────────
-- Reversal — cancel a commission, or claw it back if it was already locked
-- into a payout. Idempotent per entry.
-- ─────────────────────────────────────────────────────────────────────────
create or replace function public.dd_amb_reverse_entry(p_entry uuid, p_reason text)
returns public.dd_commission_ledger
language plpgsql security definer set search_path = public as $$
declare
  e public.dd_commission_ledger;
  v_row public.dd_commission_ledger;
begin
  select * into e from public.dd_commission_ledger where id = p_entry;
  if not found or e.amount_cents <= 0 then return null; end if;
  perform public.dd_amb_lock(e.ambassador_id);
  select * into e from public.dd_commission_ledger where id = p_entry;   -- re-read under the lock
  if e.status = 'reversed' or e.reversed_at is not null then return e; end if;

  if e.payout_id is null and e.status in ('pending', 'available') then
    update public.dd_commission_ledger
       set status = 'reversed', reversed_at = now(), reversal_reason = p_reason, updated_at = now()
     where id = e.id
     returning * into v_row;
    return v_row;
  end if;

  -- Already in a payout (approved or paid): leave it there and book a
  -- negative entry that comes off the ambassador's next payout.
  update public.dd_commission_ledger
     set reversed_at = now(), reversal_reason = p_reason, updated_at = now()
   where id = e.id;
  insert into public.dd_commission_ledger (
    ambassador_id, kind, amount_cents, status, available_at, order_id, shop_id, customer_id,
    campaign_id, reverses_id, idempotency_key, description, metadata
  ) values (
    e.ambassador_id, 'clawback', -e.amount_cents, 'available', now(), e.order_id, e.shop_id,
    e.customer_id, e.campaign_id, e.id, 'amb:claw:' || e.id::text,
    'Reversal: ' || coalesce(e.description, e.kind), jsonb_build_object('reason', p_reason)
  )
  on conflict (idempotency_key) do nothing
  returning * into v_row;
  return v_row;
end;
$$;

-- Reverse the order's live commissions. With p_value_cents set (a partial
-- refund), only those whose rule minimum the refunded order no longer meets.
create or replace function public.dd_amb_reverse_order(p_order uuid, p_reason text, p_value_cents bigint default null)
returns integer
language plpgsql security definer set search_path = public as $$
declare
  r record;
  n integer := 0;
begin
  for r in
    select l.id, coalesce(cr.min_order_cents, 0) as min_cents
      from public.dd_commission_ledger l
      left join public.dd_commission_rules cr on cr.id = l.rule_id
     where l.order_id = p_order and l.amount_cents > 0 and l.reversed_at is null and l.status <> 'reversed'
       and l.kind in ('first_order', 'repeat_order', 'merchant_active')
  loop
    if p_value_cents is null or p_value_cents < greatest(r.min_cents, 1) then
      perform public.dd_amb_reverse_entry(r.id, p_reason);
      n := n + 1;
    end if;
  end loop;
  return n;
end;
$$;

-- ─────────────────────────────────────────────────────────────────────────
-- Levels
-- ─────────────────────────────────────────────────────────────────────────
-- Qualifying referrals this calendar month (US Central): live first-order
-- commissions earned in the month.
create or replace function public.dd_amb_monthly_referrals(p_ambassador uuid, p_at timestamptz default now())
returns integer
language sql stable security definer set search_path = public as $$
  select count(*)::int from public.dd_commission_ledger
   where ambassador_id = p_ambassador
     and kind = 'first_order'
     and status <> 'reversed'
     and date_trunc('month', created_at at time zone 'America/Chicago')
       = date_trunc('month', p_at at time zone 'America/Chicago')
$$;

create or replace function public.dd_amb_level_for(p_count integer)
returns public.dd_ambassador_levels
language sql stable security definer set search_path = public as $$
  select * from public.dd_ambassador_levels
   where min_referrals <= coalesce(p_count, 0)
   order by min_referrals desc
   limit 1
$$;

-- Award every level bonus reached this month that has not been awarded yet.
-- The key is per ambassador, month and level, so each bonus pays once.
create or replace function public.dd_amb_award_level_bonuses(p_ambassador uuid)
returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_rule public.dd_commission_rules := public.dd_amb_rule('level_bonus', null);
  v_count integer := public.dd_amb_monthly_referrals(p_ambassador);
  v_month text := to_char(now() at time zone 'America/Chicago', 'YYYY-MM');
  lvl record;
  n integer := 0;
begin
  if v_rule.id is null or not v_rule.is_active then return 0; end if;
  for lvl in
    select * from public.dd_ambassador_levels
     where min_referrals <= v_count and bonus_cents > 0
     order by min_referrals
  loop
    if public.dd_amb_add_commission(
         p_ambassador, 'level_bonus', lvl.bonus_cents, v_rule.pending_days,
         'amb:level:' || p_ambassador::text || ':' || v_month || ':' || lvl.key,
         v_rule.id, null, null, null, null, null,
         lvl.name || ' level bonus (' || v_month || ')',
         jsonb_build_object('month', v_month, 'level', lvl.key, 'referrals', v_count)
       ) is not null then
      n := n + 1;
    end if;
  end loop;
  return n;
end;
$$;

-- ─────────────────────────────────────────────────────────────────────────
-- Attribution
-- ─────────────────────────────────────────────────────────────────────────
-- Attribute a customer to the ambassador who owns p_code. First touch wins.
-- Returns {ok, reason, attribution_id, ambassador_id}. Reasons:
--   attributed, already_attributed (same ambassador; ok = true),
--   attributed_elsewhere, invalid_code, inactive_campaign, ambassador_inactive,
--   self_referral, existing_customer, unknown_customer
create or replace function public.dd_amb_attribute_customer(p_customer uuid, p_code text, p_source text)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_code public.dd_referral_codes;
  v_amb public.dd_ambassadors;
  v_camp public.dd_ambassador_campaigns;
  v_user public.dd_users;
  v_amb_user public.dd_users;
  v_existing public.dd_referral_attributions;
  v_id uuid;
  v_source text := case when p_source in ('link', 'checkout_code', 'signup_code', 'admin') then p_source else 'link' end;
begin
  select * into v_code from public.dd_referral_codes where code = public.dd_amb_normalize_code(p_code) and is_active;
  if not found then return jsonb_build_object('ok', false, 'reason', 'invalid_code'); end if;
  select * into v_amb from public.dd_ambassadors where id = v_code.ambassador_id;
  if v_amb.status <> 'approved' then return jsonb_build_object('ok', false, 'reason', 'ambassador_inactive'); end if;
  if v_code.campaign_id is not null then
    select * into v_camp from public.dd_ambassador_campaigns where id = v_code.campaign_id;
    if not v_camp.is_active or (v_camp.starts_at is not null and v_camp.starts_at > now())
       or (v_camp.ends_at is not null and v_camp.ends_at <= now()) then
      return jsonb_build_object('ok', false, 'reason', 'inactive_campaign');
    end if;
  end if;

  select * into v_user from public.dd_users where id = p_customer;
  if not found then return jsonb_build_object('ok', false, 'reason', 'unknown_customer'); end if;

  select * into v_existing from public.dd_referral_attributions
   where subject_type = 'customer' and customer_id = p_customer;
  if found then
    return jsonb_build_object(
      'ok', v_existing.ambassador_id = v_amb.id,
      'reason', case when v_existing.ambassador_id = v_amb.id then 'already_attributed' else 'attributed_elsewhere' end,
      'attribution_id', v_existing.id, 'ambassador_id', v_existing.ambassador_id);
  end if;

  select * into v_amb_user from public.dd_users where id = v_amb.user_id;
  if p_customer = v_amb.user_id
     or (public.dd_amb_phone_key(v_user.phone) is not null
         and public.dd_amb_phone_key(v_user.phone) in (public.dd_amb_phone_key(v_amb_user.phone), public.dd_amb_phone_key(v_amb.phone)))
     or lower(v_user.email) in (lower(v_amb_user.email), lower(v_amb.email)) then
    insert into public.dd_referral_events (ambassador_id, code_id, event_type, user_id, metadata)
    values (v_amb.id, v_code.id, 'attribution_rejected', p_customer, jsonb_build_object('reason', 'self_referral'));
    return jsonb_build_object('ok', false, 'reason', 'self_referral');
  end if;

  -- One referral program per person.
  if v_user.referred_by is not null
     or exists (select 1 from public.dd_referrals where referee_id = p_customer) then
    insert into public.dd_referral_events (ambassador_id, code_id, event_type, user_id, metadata)
    values (v_amb.id, v_code.id, 'attribution_rejected', p_customer, jsonb_build_object('reason', 'referred_elsewhere'));
    return jsonb_build_object('ok', false, 'reason', 'referred_elsewhere');
  end if;

  -- Only new customers: no earlier online order that was not cancelled.
  if exists (select 1 from public.dd_orders
              where customer_id = p_customer and status <> 'cancelled'
                and coalesce(order_type, 'delivery') in ('delivery', 'pickup')) then
    insert into public.dd_referral_events (ambassador_id, code_id, event_type, user_id, metadata)
    values (v_amb.id, v_code.id, 'attribution_rejected', p_customer, jsonb_build_object('reason', 'existing_customer'));
    return jsonb_build_object('ok', false, 'reason', 'existing_customer');
  end if;

  insert into public.dd_referral_attributions (subject_type, customer_id, ambassador_id, code_id, campaign_id, source)
  values ('customer', p_customer, v_amb.id, v_code.id, v_code.campaign_id, v_source)
  on conflict do nothing
  returning id into v_id;
  if v_id is null then   -- lost a race to another attribution
    select * into v_existing from public.dd_referral_attributions where subject_type = 'customer' and customer_id = p_customer;
    return jsonb_build_object('ok', v_existing.ambassador_id = v_amb.id,
      'reason', case when v_existing.ambassador_id = v_amb.id then 'already_attributed' else 'attributed_elsewhere' end,
      'attribution_id', v_existing.id, 'ambassador_id', v_existing.ambassador_id);
  end if;

  insert into public.dd_referral_events (ambassador_id, code_id, event_type, user_id, metadata)
  values (v_amb.id, v_code.id, case when v_source = 'checkout_code' then 'checkout_code' else 'signup' end, p_customer,
          jsonb_build_object('source', v_source));
  return jsonb_build_object('ok', true, 'reason', 'attributed', 'attribution_id', v_id, 'ambassador_id', v_amb.id);
end;
$$;

-- Attribute a shop (merchant) to an ambassador. Only shops with no completed
-- online orders yet, and never the ambassador's own shop.
create or replace function public.dd_amb_attribute_shop(p_shop uuid, p_code text, p_source text, p_actor uuid)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_code public.dd_referral_codes;
  v_amb public.dd_ambassadors;
  v_shop public.dd_shops;
  v_existing public.dd_referral_attributions;
  v_id uuid;
  v_source text := case when p_source in ('link', 'signup_code', 'admin') then p_source else 'signup_code' end;
begin
  select * into v_code from public.dd_referral_codes where code = public.dd_amb_normalize_code(p_code) and is_active;
  if not found then return jsonb_build_object('ok', false, 'reason', 'invalid_code'); end if;
  select * into v_amb from public.dd_ambassadors where id = v_code.ambassador_id;
  if v_amb.status <> 'approved' then return jsonb_build_object('ok', false, 'reason', 'ambassador_inactive'); end if;
  select * into v_shop from public.dd_shops where id = p_shop;
  if not found then return jsonb_build_object('ok', false, 'reason', 'unknown_shop'); end if;
  if v_shop.owner_id = v_amb.user_id then return jsonb_build_object('ok', false, 'reason', 'self_referral'); end if;

  select * into v_existing from public.dd_referral_attributions where subject_type = 'merchant' and shop_id = p_shop;
  if found then
    return jsonb_build_object('ok', v_existing.ambassador_id = v_amb.id,
      'reason', case when v_existing.ambassador_id = v_amb.id then 'already_attributed' else 'attributed_elsewhere' end,
      'attribution_id', v_existing.id);
  end if;
  if exists (select 1 from public.dd_orders o where o.shop_id = p_shop and public.dd_amb_is_completed(o)) then
    return jsonb_build_object('ok', false, 'reason', 'existing_merchant');
  end if;
  -- One referral program per shop.
  if exists (select 1 from public.dd_shop_referrals
              where referee_shop_id = p_shop or (v_shop.owner_id is not null and referee_user_id = v_shop.owner_id)) then
    return jsonb_build_object('ok', false, 'reason', 'referred_elsewhere');
  end if;

  insert into public.dd_referral_attributions (subject_type, shop_id, ambassador_id, code_id, campaign_id, source)
  values ('merchant', p_shop, v_amb.id, v_code.id, v_code.campaign_id, v_source)
  on conflict do nothing
  returning id into v_id;
  if v_id is null then return jsonb_build_object('ok', false, 'reason', 'attributed_elsewhere'); end if;

  insert into public.dd_referral_events (ambassador_id, code_id, event_type, user_id, metadata)
  values (v_amb.id, v_code.id, 'merchant_signup', v_shop.owner_id, jsonb_build_object('shop_id', p_shop, 'source', v_source));
  if p_actor is not null then
    perform public.dd_amb_audit(p_actor, v_amb.id, 'merchant_attributed', jsonb_build_object('shop_id', p_shop, 'code', v_code.code));
  end if;
  return jsonb_build_object('ok', true, 'reason', 'attributed', 'attribution_id', v_id, 'ambassador_id', v_amb.id);
end;
$$;

-- ─────────────────────────────────────────────────────────────────────────
-- Earning
-- ─────────────────────────────────────────────────────────────────────────
-- Customer commissions for one completed order: the first qualifying order
-- earns first_order, later ones within the window earn repeat_order.
create or replace function public.dd_amb_earn_customer(o public.dd_orders)
returns void
language plpgsql security definer set search_path = public as $$
declare
  att public.dd_referral_attributions;
  amb public.dd_ambassadors;
  r_first public.dd_commission_rules;
  r_rep public.dd_commission_rules;
  v_value bigint := public.dd_amb_order_value_cents(o);
  v_first public.dd_commission_ledger;
  v_new public.dd_commission_ledger;
  v_repeats integer;
  v_ref text := coalesce(o.short_code, left(o.id::text, 8));
begin
  if o.customer_id is null then return; end if;
  select * into att from public.dd_referral_attributions where subject_type = 'customer' and customer_id = o.customer_id;
  if not found then return; end if;
  if o.created_at < att.attributed_at then return; end if;          -- ordered before the referral
  select * into amb from public.dd_ambassadors where id = att.ambassador_id;
  if amb.status <> 'approved' then return; end if;
  if o.customer_id = amb.user_id then return; end if;

  r_first := public.dd_amb_rule('first_order', att.campaign_id);
  r_rep   := public.dd_amb_rule('repeat_order', att.campaign_id);

  -- Serialize per ambassador before deciding first vs repeat, so two orders
  -- completing at once cannot both be judged "first" (one would then lose
  -- its repeat commission to the unique index).
  perform public.dd_amb_lock(amb.id);

  select * into v_first from public.dd_commission_ledger
   where attribution_id = att.id and kind = 'first_order' and status <> 'reversed';

  if v_first.id is null then
    if r_first.id is null or not r_first.is_active then return; end if;
    if v_value < r_first.min_order_cents then return; end if;
    if r_first.window_days is not null and o.created_at > att.attributed_at + make_interval(days => r_first.window_days) then return; end if;
    v_new := public.dd_amb_add_commission(
      amb.id, 'first_order', r_first.amount_cents, r_first.pending_days, 'amb:first:' || o.id::text,
      r_first.id, att.id, o.id, o.shop_id, o.customer_id, att.campaign_id,
      'New customer first order ' || v_ref,
      jsonb_build_object('order_value_cents', v_value));
    if v_new.id is not null then
      update public.dd_referral_attributions set first_order_id = o.id, first_order_at = now() where id = att.id;
      perform public.dd_amb_award_level_bonuses(amb.id);
    end if;
    return;
  end if;

  if v_first.order_id = o.id then return; end if;                   -- the first order itself
  if r_rep.id is null or not r_rep.is_active then return; end if;
  if v_value < r_rep.min_order_cents then return; end if;
  if r_rep.window_days is not null
     and o.created_at > coalesce(att.first_order_at, v_first.created_at) + make_interval(days => r_rep.window_days) then return; end if;
  if r_rep.max_count is not null then
    select count(*) into v_repeats from public.dd_commission_ledger
     where attribution_id = att.id and kind = 'repeat_order' and status <> 'reversed';
    if v_repeats >= r_rep.max_count then return; end if;
  end if;
  perform public.dd_amb_add_commission(
    amb.id, 'repeat_order', r_rep.amount_cents, r_rep.pending_days, 'amb:repeat:' || o.id::text,
    r_rep.id, att.id, o.id, o.shop_id, o.customer_id, att.campaign_id,
    'Repeat order ' || v_ref, jsonb_build_object('order_value_cents', v_value));
end;
$$;

-- Merchant commission: the referred shop's first completed online order.
create or replace function public.dd_amb_earn_merchant(o public.dd_orders)
returns void
language plpgsql security definer set search_path = public as $$
declare
  att public.dd_referral_attributions;
  amb public.dd_ambassadors;
  shop public.dd_shops;
  r public.dd_commission_rules;
  v_value bigint := public.dd_amb_order_value_cents(o);
begin
  select * into att from public.dd_referral_attributions where subject_type = 'merchant' and shop_id = o.shop_id;
  if not found then return; end if;
  if o.created_at < att.attributed_at then return; end if;
  select * into amb from public.dd_ambassadors where id = att.ambassador_id;
  if amb.status <> 'approved' then return; end if;
  select * into shop from public.dd_shops where id = o.shop_id;
  if not shop.is_active then return; end if;
  -- Orders the ambassador or the shop owner placed do not prove a live merchant.
  if o.customer_id is not distinct from amb.user_id or o.customer_id is not distinct from shop.owner_id then return; end if;

  r := public.dd_amb_rule('merchant_active', att.campaign_id);
  if r.id is null or not r.is_active then return; end if;
  perform public.dd_amb_lock(amb.id);
  if v_value < r.min_order_cents or v_value <= 0 then return; end if;
  if r.window_days is not null and o.created_at > att.attributed_at + make_interval(days => r.window_days) then return; end if;
  if exists (select 1 from public.dd_commission_ledger
              where shop_id = o.shop_id and kind = 'merchant_active' and status <> 'reversed') then return; end if;

  perform public.dd_amb_add_commission(
    amb.id, 'merchant_active', r.amount_cents, r.pending_days, 'amb:merchant_active:' || o.id::text,
    r.id, att.id, o.id, o.shop_id, null, att.campaign_id,
    'New active merchant: ' || shop.name, jsonb_build_object('order_value_cents', v_value));
end;
$$;

-- Admin-confirmed: the referred shop is now paying for DonutDash POS.
-- DonutDash does not bill POS in-app, so a person confirms it.
create or replace function public.dd_amb_confirm_pos_merchant(p_shop uuid, p_actor uuid)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  att public.dd_referral_attributions;
  amb public.dd_ambassadors;
  shop public.dd_shops;
  r public.dd_commission_rules;
  v_row public.dd_commission_ledger;
begin
  select * into att from public.dd_referral_attributions where subject_type = 'merchant' and shop_id = p_shop;
  if not found then return jsonb_build_object('ok', false, 'reason', 'not_attributed'); end if;
  select * into amb from public.dd_ambassadors where id = att.ambassador_id;
  if amb.status <> 'approved' then return jsonb_build_object('ok', false, 'reason', 'ambassador_inactive'); end if;
  select * into shop from public.dd_shops where id = p_shop;
  if not coalesce(shop.pos_enabled, false) then return jsonb_build_object('ok', false, 'reason', 'pos_not_enabled'); end if;
  r := public.dd_amb_rule('merchant_pos_paid', att.campaign_id);
  if r.id is null or not r.is_active then return jsonb_build_object('ok', false, 'reason', 'rule_inactive'); end if;

  v_row := public.dd_amb_add_commission(
    amb.id, 'merchant_pos_paid', r.amount_cents, r.pending_days, 'amb:merchant_pos:' || p_shop::text,
    r.id, att.id, null, p_shop, null, att.campaign_id,
    'New paying POS merchant: ' || shop.name, jsonb_build_object('confirmed_by', p_actor));
  if v_row.id is null then return jsonb_build_object('ok', false, 'reason', 'already_awarded'); end if;
  perform public.dd_amb_audit(p_actor, amb.id, 'pos_merchant_confirmed', jsonb_build_object('shop_id', p_shop, 'entry_id', v_row.id));
  return jsonb_build_object('ok', true, 'entry_id', v_row.id);
end;
$$;

-- ─────────────────────────────────────────────────────────────────────────
-- The order trigger
-- ─────────────────────────────────────────────────────────────────────────
create or replace function public.dd_amb_order_sync()
returns trigger
language plpgsql security definer set search_path = public as $$
begin
  begin
    if new.status = 'cancelled' then
      perform public.dd_amb_reverse_order(new.id, 'order_cancelled');
    elsif public.dd_amb_is_completed(new) then
      -- A full refund reverses everything; a partial one reverses what the
      -- order no longer qualifies for under each commission's own minimum.
      if tg_op = 'UPDATE' and coalesce(new.refund_amount, 0) > coalesce(old.refund_amount, 0) then
        if coalesce(new.refund_amount, 0) >= coalesce(new.total, 0) then
          perform public.dd_amb_reverse_order(new.id, 'order_refunded');
        else
          perform public.dd_amb_reverse_order(new.id, 'order_partially_refunded', public.dd_amb_order_value_cents(new));
        end if;
      else
        perform public.dd_amb_earn_customer(new);
        perform public.dd_amb_earn_merchant(new);
      end if;
    end if;
  exception when others then
    raise warning 'Ambassador commission sync failed for order %: %', new.id, sqlerrm;
  end;
  return null;
end;
$$;

drop trigger if exists dd_amb_order_sync on public.dd_orders;
create trigger dd_amb_order_sync
  after insert or update of status, refund_amount on public.dd_orders
  for each row execute function public.dd_amb_order_sync();

-- ─────────────────────────────────────────────────────────────────────────
-- Pending → available, run daily by /api/cron/ambassador-release
-- ─────────────────────────────────────────────────────────────────────────
create or replace function public.dd_amb_release_due()
returns integer
language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  update public.dd_commission_ledger
     set status = 'available', updated_at = now()
   where status = 'pending' and available_at <= now();
  get diagnostics n = row_count;
  return n;
end;
$$;

-- ─────────────────────────────────────────────────────────────────────────
-- Payouts (manual, admin-approved). Accounting invariant:
--   payout.amount_cents = sum(amount_cents) of the entries it holds,
--   and an entry belongs to at most one non-cancelled payout.
-- ─────────────────────────────────────────────────────────────────────────
create or replace function public.dd_amb_create_payout(
  p_ambassador uuid, p_actor uuid, p_key text, p_method text, p_notes text
) returns public.dd_ambassador_payouts
language plpgsql security definer set search_path = public as $$
declare
  amb public.dd_ambassadors;
  v_existing public.dd_ambassador_payouts;
  v_total bigint;
  v_count integer;
  v_row public.dd_ambassador_payouts;
begin
  if coalesce(btrim(p_key), '') = '' then raise exception 'AMB_PAYOUT: idempotency key required'; end if;
  select * into v_existing from public.dd_ambassador_payouts where idempotency_key = p_key;
  if found then return v_existing; end if;

  select * into amb from public.dd_ambassadors where id = p_ambassador;
  if not found then raise exception 'AMB_PAYOUT: unknown ambassador'; end if;
  if amb.status <> 'approved' then raise exception 'AMB_PAYOUT: ambassador is %', amb.status; end if;
  if not exists (select 1 from public.dd_users u
                  where u.id = amb.user_id and u.w9_tax_id is not null and u.w9_submitted_at is not null) then
    raise exception 'AMB_PAYOUT: W-9 required — ask the ambassador to submit it from their dashboard';
  end if;
  if amb.agreement_accepted_at is null then
    raise exception 'AMB_PAYOUT: the ambassador has not accepted the ambassador agreement';
  end if;

  perform public.dd_amb_lock(p_ambassador);
  select * into v_existing from public.dd_ambassador_payouts where idempotency_key = p_key;
  if found then return v_existing; end if;

  perform public.dd_amb_release_due();
  select coalesce(sum(amount_cents), 0), count(*) into v_total, v_count
    from public.dd_commission_ledger
   where ambassador_id = p_ambassador and status = 'available' and payout_id is null;
  if v_total <= 0 then raise exception 'AMB_PAYOUT: nothing available to pay'; end if;

  insert into public.dd_ambassador_payouts (ambassador_id, amount_cents, entry_count, status, method, notes, idempotency_key, created_by)
  values (p_ambassador, v_total, v_count, 'approved',
          case when p_method in ('manual', 'paypal', 'zelle', 'check', 'stripe_connect') then p_method else 'manual' end,
          p_notes, p_key, p_actor)
  returning * into v_row;

  update public.dd_commission_ledger
     set payout_id = v_row.id, updated_at = now()
   where ambassador_id = p_ambassador and status = 'available' and payout_id is null;

  perform public.dd_amb_audit(p_actor, p_ambassador, 'payout_created',
    jsonb_build_object('payout_id', v_row.id, 'amount_cents', v_total, 'entries', v_count));
  return v_row;
end;
$$;

create or replace function public.dd_amb_mark_payout_paid(p_payout uuid, p_actor uuid, p_reference text)
returns public.dd_ambassador_payouts
language plpgsql security definer set search_path = public as $$
declare v_row public.dd_ambassador_payouts;
begin
  select * into v_row from public.dd_ambassador_payouts where id = p_payout for update;
  if not found then raise exception 'AMB_PAYOUT: unknown payout'; end if;
  if v_row.status = 'paid' then return v_row; end if;
  if v_row.status <> 'approved' then raise exception 'AMB_PAYOUT: payout is %', v_row.status; end if;

  update public.dd_ambassador_payouts
     set status = 'paid', paid_at = now(), paid_by = p_actor, reference = nullif(btrim(coalesce(p_reference, '')), '')
   where id = p_payout returning * into v_row;
  update public.dd_commission_ledger set status = 'paid', updated_at = now() where payout_id = p_payout;
  perform public.dd_amb_audit(p_actor, v_row.ambassador_id, 'payout_paid',
    jsonb_build_object('payout_id', p_payout, 'amount_cents', v_row.amount_cents, 'reference', v_row.reference));
  return v_row;
end;
$$;

create or replace function public.dd_amb_cancel_payout(p_payout uuid, p_actor uuid, p_reason text)
returns public.dd_ambassador_payouts
language plpgsql security definer set search_path = public as $$
declare v_row public.dd_ambassador_payouts;
begin
  select * into v_row from public.dd_ambassador_payouts where id = p_payout for update;
  if not found then raise exception 'AMB_PAYOUT: unknown payout'; end if;
  if v_row.status = 'cancelled' then return v_row; end if;
  if v_row.status <> 'approved' then raise exception 'AMB_PAYOUT: a paid payout cannot be cancelled'; end if;

  update public.dd_ambassador_payouts
     set status = 'cancelled', cancelled_at = now(), cancelled_by = p_actor,
         notes = concat_ws(E'\n', notes, 'Cancelled: ' || coalesce(p_reason, ''))
   where id = p_payout returning * into v_row;
  -- Entries go back to the pool. An entry reversed while it was locked here
  -- already has a clawback:
  --   • clawback still unlocked → the pair cancels out: both become reversed.
  --   • clawback already in another payout → it has been deducted there, so
  --     the entry returns as available and the two still net to zero.
  update public.dd_commission_ledger e
     set payout_id = null,
         status = case
           when e.reversed_at is not null and exists (
             select 1 from public.dd_commission_ledger c
              where c.reverses_id = e.id and c.kind = 'clawback' and c.payout_id is null and c.status = 'available')
           then 'reversed'
           else 'available' end,
         updated_at = now()
   where e.payout_id = p_payout;
  update public.dd_commission_ledger c
     set status = 'reversed', reversed_at = coalesce(c.reversed_at, now()), updated_at = now()
   where c.kind = 'clawback' and c.payout_id is null and c.status = 'available'
     and exists (select 1 from public.dd_commission_ledger e
                  where e.id = c.reverses_id and e.status = 'reversed' and e.payout_id is null);
  perform public.dd_amb_audit(p_actor, v_row.ambassador_id, 'payout_cancelled',
    jsonb_build_object('payout_id', p_payout, 'reason', p_reason));
  return v_row;
end;
$$;

-- Ambassadors with money ready to pay (after releasing anything now due).
create or replace function public.dd_amb_payable()
returns table (ambassador_id uuid, available_cents bigint, entry_count integer, oldest_at timestamptz)
language plpgsql security definer set search_path = public as $$
begin
  perform public.dd_amb_release_due();
  return query
    select l.ambassador_id, sum(l.amount_cents)::bigint, count(*)::int, min(l.available_at)
      from public.dd_commission_ledger l
     where l.status = 'available' and l.payout_id is null
     group by l.ambassador_id
    having sum(l.amount_cents) > 0
     order by sum(l.amount_cents) desc;
end;
$$;

-- ─────────────────────────────────────────────────────────────────────────
-- Review: approve / reject / suspend / reinstate, with the audit row and
-- (on first approval) the ambassador's primary code, in one transaction.
-- ─────────────────────────────────────────────────────────────────────────
create or replace function public.dd_amb_set_status(p_ambassador uuid, p_status text, p_actor uuid, p_reason text)
returns public.dd_ambassadors
language plpgsql security definer set search_path = public as $$
declare
  a public.dd_ambassadors;
  v_allowed boolean;
begin
  select * into a from public.dd_ambassadors where id = p_ambassador for update;
  if not found then raise exception 'AMB_STATUS: unknown ambassador'; end if;
  if a.status = p_status then return a; end if;
  v_allowed := case p_status
    when 'approved'  then a.status in ('pending', 'rejected', 'suspended')
    when 'rejected'  then a.status = 'pending'
    when 'suspended' then a.status = 'approved'
    else false end;
  if not v_allowed then raise exception 'AMB_STATUS: cannot change % to %', a.status, p_status; end if;

  update public.dd_ambassadors
     set status = p_status,
         status_reason = nullif(btrim(coalesce(p_reason, '')), ''),
         reviewed_at = now(), reviewed_by = p_actor,
         approved_at = case when p_status = 'approved' then coalesce(approved_at, now()) else approved_at end,
         updated_at = now()
   where id = p_ambassador
   returning * into a;

  if p_status = 'approved' and not exists (select 1 from public.dd_referral_codes where ambassador_id = a.id) then
    insert into public.dd_referral_codes (ambassador_id, code, is_primary) values (a.id, public.dd_amb_generate_code(), true);
  end if;
  perform public.dd_amb_audit(p_actor, a.id, 'status_' || p_status, jsonb_build_object('reason', p_reason));
  return a;
end;
$$;

-- ─────────────────────────────────────────────────────────────────────────
-- Stats for the dashboard and admin list
-- ─────────────────────────────────────────────────────────────────────────
create or replace function public.dd_amb_stats(p_ambassador uuid)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_monthly integer := public.dd_amb_monthly_referrals(p_ambassador);
  v_level public.dd_ambassador_levels := public.dd_amb_level_for(v_monthly);
  v_next public.dd_ambassador_levels;
  j jsonb;
begin
  select * into v_next from public.dd_ambassador_levels where min_referrals > v_monthly order by min_referrals limit 1;
  select jsonb_build_object(
    'clicks',            (select count(*) from public.dd_referral_events where ambassador_id = p_ambassador and event_type = 'click'),
    'unique_visitors',   (select count(distinct coalesce(visitor_id, ip_hash)) from public.dd_referral_events where ambassador_id = p_ambassador and event_type = 'click'),
    'new_customers',     (select count(*) from public.dd_referral_attributions where ambassador_id = p_ambassador and subject_type = 'customer'),
    'new_merchants',     (select count(*) from public.dd_referral_attributions where ambassador_id = p_ambassador and subject_type = 'merchant'),
    'completed_orders',  (select count(distinct order_id) from public.dd_commission_ledger
                           where ambassador_id = p_ambassador and kind in ('first_order', 'repeat_order') and status <> 'reversed'),
    'pending_cents',     (select coalesce(sum(amount_cents), 0) from public.dd_commission_ledger
                           where ambassador_id = p_ambassador and status = 'pending'),
    'available_cents',   (select coalesce(sum(amount_cents), 0) from public.dd_commission_ledger
                           where ambassador_id = p_ambassador and status = 'available' and payout_id is null),
    'processing_cents',  (select coalesce(sum(l.amount_cents), 0) from public.dd_commission_ledger l
                           join public.dd_ambassador_payouts p on p.id = l.payout_id
                           where l.ambassador_id = p_ambassador and p.status = 'approved'),
    'paid_cents',        (select coalesce(sum(amount_cents), 0) from public.dd_ambassador_payouts
                           where ambassador_id = p_ambassador and status = 'paid'),
    'monthly_referrals', v_monthly,
    'level',             case when v_level.key is null then null else jsonb_build_object('key', v_level.key, 'name', v_level.name) end,
    'next_level',        case when v_next.key is null then null else
                           jsonb_build_object('key', v_next.key, 'name', v_next.name, 'min_referrals', v_next.min_referrals) end
  ) into j;
  return j;
end;
$$;

-- ─────────────────────────────────────────────────────────────────────────
-- Row Level Security
-- ─────────────────────────────────────────────────────────────────────────
-- API routes use the service role and check the caller themselves; these
-- policies make the tables safe even if a client queries them directly.
-- Ambassadors read only their own rows. Nobody but the service role writes.

alter table public.dd_ambassadors           enable row level security;
alter table public.dd_referral_codes        enable row level security;
alter table public.dd_ambassador_campaigns  enable row level security;
alter table public.dd_referral_events       enable row level security;
alter table public.dd_referral_attributions enable row level security;
alter table public.dd_commission_rules      enable row level security;
alter table public.dd_ambassador_levels     enable row level security;
alter table public.dd_commission_ledger     enable row level security;
alter table public.dd_ambassador_payouts    enable row level security;
alter table public.dd_ambassador_audit_log  enable row level security;

drop policy if exists "amb own row" on public.dd_ambassadors;
create policy "amb own row" on public.dd_ambassadors
  for select to authenticated using (user_id = (select public.dd_amb_my_user_id()));

drop policy if exists "amb own codes" on public.dd_referral_codes;
create policy "amb own codes" on public.dd_referral_codes
  for select to authenticated using (ambassador_id = (select public.dd_amb_my_ambassador_id()));

drop policy if exists "amb own ledger" on public.dd_commission_ledger;
create policy "amb own ledger" on public.dd_commission_ledger
  for select to authenticated using (ambassador_id = (select public.dd_amb_my_ambassador_id()));

drop policy if exists "amb own payouts" on public.dd_ambassador_payouts;
create policy "amb own payouts" on public.dd_ambassador_payouts
  for select to authenticated using (ambassador_id = (select public.dd_amb_my_ambassador_id()));

-- Program terms are public to signed-in users.
drop policy if exists "amb levels readable" on public.dd_ambassador_levels;
create policy "amb levels readable" on public.dd_ambassador_levels for select to authenticated using (true);
drop policy if exists "amb active rules readable" on public.dd_commission_rules;
create policy "amb active rules readable" on public.dd_commission_rules for select to authenticated using (is_active);
drop policy if exists "amb active campaigns readable" on public.dd_ambassador_campaigns;
create policy "amb active campaigns readable" on public.dd_ambassador_campaigns
  for select to authenticated using (is_active and (select public.dd_amb_my_ambassador_id()) is not null);

-- dd_referral_events, dd_referral_attributions and dd_ambassador_audit_log
-- have no client policies: they hold other people's data (visitor hashes,
-- customer ids), so only the service role reads them.

revoke insert, update, delete, truncate on
  public.dd_ambassadors, public.dd_referral_codes, public.dd_ambassador_campaigns,
  public.dd_referral_events, public.dd_referral_attributions, public.dd_commission_rules,
  public.dd_ambassador_levels, public.dd_commission_ledger, public.dd_ambassador_payouts,
  public.dd_ambassador_audit_log
  from anon, authenticated;
revoke select on
  public.dd_referral_events, public.dd_referral_attributions, public.dd_ambassador_audit_log
  from anon, authenticated;
revoke select on
  public.dd_ambassadors, public.dd_referral_codes, public.dd_ambassador_campaigns, public.dd_commission_rules,
  public.dd_ambassador_levels, public.dd_commission_ledger, public.dd_ambassador_payouts
  from anon;
grant select on
  public.dd_referral_codes, public.dd_ambassador_campaigns, public.dd_commission_rules,
  public.dd_ambassador_levels, public.dd_commission_ledger, public.dd_ambassador_payouts
  to authenticated;
-- Ambassadors see their own application, but never admin_notes or reviewed_by.
revoke select on public.dd_ambassadors from authenticated;
grant select (id, user_id, name, email, phone, city, social_links, motivation, status, status_reason,
              payout_method, payout_details, agreement_version, agreement_accepted_at,
              applied_at, reviewed_at, approved_at, created_at, updated_at)
  on public.dd_ambassadors to authenticated;

-- Functions: only the service role may call anything that writes. The two
-- RLS helpers stay callable by signed-in users (policies need them).
do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig, p.proname
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname like 'dd\_amb\_%'
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    execute format('grant execute on function %s to service_role', f.sig);
    if f.proname in ('dd_amb_my_user_id', 'dd_amb_my_ambassador_id') then
      execute format('grant execute on function %s to authenticated', f.sig);
    end if;
  end loop;
end;
$$;

commit;
