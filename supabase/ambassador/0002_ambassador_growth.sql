-- ═════════════════════════════════════════════════════════════════════════
-- DonutDash Ambassador Platform — migration 0002: growth, trust, insight
-- ═════════════════════════════════════════════════════════════════════════
-- Run AFTER 0001_ambassador_platform.sql. Safe to re-run.
--
-- What it adds
--   Notifications   dd_ambassador_notifications: an outbox filled by
--                   triggers (application, approval, commissions, payouts,
--                   levels, challenges, holds, announcements) and drained by
--                   /api/cron/ambassador-notify (email + web push), also the
--                   dashboard's in-app feed.
--   Fraud review    first/repeat-order commissions that share a card or an
--                   address with the ambassador, or arrive faster than the
--                   velocity limit, are held for review instead of released.
--   Custom codes    ambassadors pick a vanity code (e.g. MARIA); old codes
--                   keep working.
--   Channels        /r/CODE?s=instagram — clicks and customers are tagged
--                   with the channel the link was shared on.
--   Challenges      time-limited goals and lifetime milestones that pay a
--                   one-time bonus.
--   Leaderboard     opt-in monthly ranking (first name + initial only).
--   Announcements   admin news shown on the dashboard, optionally emailed.
--   Payouts         minimum payout, "request payout", forfeit on suspension,
--                   manual adjustments.
--   Analytics       weekly series, channel breakdown, program overview.
--
-- Settings live in dd_platform_settings (key/value, text), editable from
-- /admin/ambassadors → Rules:
--   ambassador_min_payout_cents       default 2500
--   ambassador_velocity_limit         default 10 (first orders per 24h)
--   ambassador_vanity_cooldown_days   default 30
--   ambassador_bonus_pending_days     default 14
--   ambassador_leaderboard_enabled    default true
-- ═════════════════════════════════════════════════════════════════════════

begin;

-- ─────────────────────────────────────────────────────────────────────────
-- Columns
-- ─────────────────────────────────────────────────────────────────────────
alter table public.dd_ambassadors
  add column if not exists notify_email        boolean not null default true,
  add column if not exists notify_push         boolean not null default true,
  add column if not exists lang                text not null default 'en',
  add column if not exists leaderboard_opt_in  boolean not null default false,
  add column if not exists invite_message      text,
  add column if not exists payout_requested_at timestamptz,
  add column if not exists code_changed_at     timestamptz,
  add column if not exists territory           text,         -- admin only
  add column if not exists tags                text[] not null default '{}';  -- admin only
do $$ begin
  alter table public.dd_ambassadors add constraint dd_ambassadors_lang_chk check (lang in ('en', 'km'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.dd_ambassadors add constraint dd_ambassadors_invite_chk
    check (invite_message is null or length(invite_message) <= 200);
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.dd_ambassadors add constraint dd_ambassadors_territory_chk
    check (territory is null or length(territory) <= 120);
exception when duplicate_object then null; end $$;

alter table public.dd_referral_events       add column if not exists channel text;
alter table public.dd_referral_attributions add column if not exists channel text;
do $$ begin
  alter table public.dd_referral_events add constraint dd_referral_events_channel_chk
    check (channel is null or channel ~ '^[a-z0-9_-]{1,32}$');
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.dd_referral_attributions add constraint dd_referral_attr_channel_chk
    check (channel is null or channel ~ '^[a-z0-9_-]{1,32}$');
exception when duplicate_object then null; end $$;

alter table public.dd_commission_ledger
  add column if not exists held        boolean not null default false,
  add column if not exists risk_flags  text[] not null default '{}',
  add column if not exists reviewed_at timestamptz,
  add column if not exists reviewed_by uuid references public.dd_users(id) on delete set null;
create index if not exists dd_commission_ledger_held_idx on public.dd_commission_ledger (created_at) where held;

-- New ledger kind: challenge_bonus. Replace whatever the kind check is called.
do $$
declare c record;
begin
  for c in
    select conname from pg_constraint
     where conrelid = 'public.dd_commission_ledger'::regclass and contype = 'c'
       and pg_get_constraintdef(oid) like '%kind%first_order%repeat_order%'
       and conname <> 'dd_commission_ledger_kind_chk'
  loop
    execute format('alter table public.dd_commission_ledger drop constraint %I', c.conname);
  end loop;
  begin
    alter table public.dd_commission_ledger add constraint dd_commission_ledger_kind_chk
      check (kind in ('first_order', 'repeat_order', 'merchant_active', 'merchant_pos_paid',
                      'level_bonus', 'challenge_bonus', 'clawback', 'adjustment'));
  exception when duplicate_object then null; end;
end $$;

-- ─────────────────────────────────────────────────────────────────────────
-- New tables
-- ─────────────────────────────────────────────────────────────────────────
create table if not exists public.dd_ambassador_challenges (
  id           uuid primary key default gen_random_uuid(),
  name         text not null check (length(btrim(name)) between 1 and 120),
  description  text check (description is null or length(description) <= 1000),
  -- What counts (always qualifying, non-reversed commissions — not raw signups):
  --   first_orders     new customers whose first order qualified
  --   new_merchants    shops that became active
  --   completed_orders first + repeat orders
  metric       text not null check (metric in ('first_orders', 'new_merchants', 'completed_orders')),
  target       integer not null check (target between 1 and 100000),
  reward_cents bigint not null check (reward_cents between 1 and 1000000),
  starts_at    timestamptz,          -- null + null = lifetime milestone
  ends_at      timestamptz,
  is_active    boolean not null default true,
  created_by   uuid references public.dd_users(id) on delete set null,
  created_at   timestamptz not null default now(),
  check (ends_at is null or starts_at is null or ends_at > starts_at)
);

create table if not exists public.dd_ambassador_announcements (
  id          uuid primary key default gen_random_uuid(),
  title       text not null check (length(btrim(title)) between 1 and 120),
  body        text not null check (length(btrim(body)) between 1 and 2000),
  link_url    text check (link_url is null or (length(link_url) <= 500 and (link_url ~ '^https://' or link_url ~ '^/[^/]'))),
  send_email  boolean not null default false,
  is_active   boolean not null default true,
  created_by  uuid references public.dd_users(id) on delete set null,
  created_at  timestamptz not null default now()
);

create table if not exists public.dd_ambassador_notifications (
  id            bigint generated always as identity primary key,
  ambassador_id uuid not null references public.dd_ambassadors(id) on delete cascade,
  kind          text not null check (kind in ('application_received', 'approved', 'rejected', 'suspended',
                  'commission', 'payout_paid', 'level_up', 'challenge_completed', 'held', 'announcement')),
  payload       jsonb not null default '{}'::jsonb,
  dedupe_key    text not null unique,
  created_at    timestamptz not null default now(),
  sent_at       timestamptz,
  attempts      integer not null default 0,
  last_error    text
);
create index if not exists dd_amb_notif_unsent_idx on public.dd_ambassador_notifications (created_at) where sent_at is null;
create index if not exists dd_amb_notif_amb_idx on public.dd_ambassador_notifications (ambassador_id, created_at desc);

-- ─────────────────────────────────────────────────────────────────────────
-- Helpers
-- ─────────────────────────────────────────────────────────────────────────
create or replace function public.dd_amb_setting_int(p_key text, p_default integer)
returns integer
language plpgsql stable security definer set search_path = public as $$
declare v text;
begin
  select value into v from public.dd_platform_settings where key = p_key;
  if v ~ '^\d{1,9}$' then return v::integer; end if;
  return p_default;
exception when others then
  return p_default;
end;
$$;

create or replace function public.dd_amb_notify(p_ambassador uuid, p_kind text, p_key text, p_payload jsonb)
returns void
language plpgsql security definer set search_path = public as $$
begin
  insert into public.dd_ambassador_notifications (ambassador_id, kind, dedupe_key, payload)
  values (p_ambassador, p_kind, p_key, coalesce(p_payload, '{}'::jsonb))
  on conflict (dedupe_key) do nothing;
end;
$$;

-- ─────────────────────────────────────────────────────────────────────────
-- Fraud review: hold suspicious customer commissions (BEFORE INSERT)
-- ─────────────────────────────────────────────────────────────────────────
create or replace function public.dd_amb_risk_check()
returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_user uuid;
  o public.dd_orders;
  v_flags text[] := '{}';
  v_recent integer;
begin
  if new.kind not in ('first_order', 'repeat_order') or new.order_id is null then return new; end if;
  select user_id into v_user from public.dd_ambassadors where id = new.ambassador_id;
  select * into o from public.dd_orders where id = new.order_id;
  if v_user is not null and o.id is not null then
    if o.card_fingerprint is not null and exists (
      select 1 from public.dd_orders x
       where x.customer_id = v_user and x.card_fingerprint = o.card_fingerprint) then
      v_flags := array_append(v_flags, 'shared_card');
    end if;
    if coalesce(btrim(o.delivery_address), '') <> '' and exists (
      select 1 from public.dd_orders x
       where x.customer_id = v_user and x.status <> 'cancelled'
         and lower(btrim(x.delivery_address)) = lower(btrim(o.delivery_address))
         and lower(btrim(coalesce(x.delivery_city, ''))) = lower(btrim(coalesce(o.delivery_city, '')))) then
      v_flags := array_append(v_flags, 'shared_address');
    end if;
  end if;
  if new.kind = 'first_order' then
    select count(*) into v_recent from public.dd_commission_ledger
     where ambassador_id = new.ambassador_id and kind = 'first_order'
       and created_at > now() - interval '24 hours';
    if v_recent >= public.dd_amb_setting_int('ambassador_velocity_limit', 10) then
      v_flags := array_append(v_flags, 'velocity');
    end if;
  end if;
  if array_length(v_flags, 1) > 0 then
    new.held := true;
    new.risk_flags := v_flags;
    new.status := 'pending';
  end if;
  return new;
end;
$$;

drop trigger if exists dd_amb_risk_check on public.dd_commission_ledger;
create trigger dd_amb_risk_check
  before insert on public.dd_commission_ledger
  for each row execute function public.dd_amb_risk_check();

-- Held entries never release on their own.
create or replace function public.dd_amb_release_due()
returns integer
language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  update public.dd_commission_ledger
     set status = 'available', updated_at = now()
   where status = 'pending' and available_at <= now() and not held;
  get diagnostics n = row_count;
  return n;
end;
$$;

-- Admin decision on a held entry: approve (release when due) or reject (reverse).
create or replace function public.dd_amb_review_hold(p_entry uuid, p_actor uuid, p_approve boolean, p_note text)
returns public.dd_commission_ledger
language plpgsql security definer set search_path = public as $$
declare e public.dd_commission_ledger;
begin
  select * into e from public.dd_commission_ledger where id = p_entry;
  if not found then raise exception 'AMB_REVIEW: unknown entry'; end if;
  if not e.held then raise exception 'AMB_REVIEW: this commission is not on hold'; end if;
  perform public.dd_amb_lock(e.ambassador_id);
  if p_approve then
    update public.dd_commission_ledger
       set held = false, reviewed_at = now(), reviewed_by = p_actor, updated_at = now()
     where id = p_entry returning * into e;
    perform public.dd_amb_release_due();
  else
    update public.dd_commission_ledger
       set held = false, reviewed_at = now(), reviewed_by = p_actor
     where id = p_entry;
    perform public.dd_amb_reverse_entry(p_entry, coalesce(nullif(btrim(p_note), ''), 'Rejected in review'));
    select * into e from public.dd_commission_ledger where id = p_entry;
  end if;
  perform public.dd_amb_audit(p_actor, e.ambassador_id, case when p_approve then 'hold_approved' else 'hold_rejected' end,
    jsonb_build_object('entry_id', p_entry, 'flags', e.risk_flags, 'note', p_note));
  return e;
end;
$$;

-- ─────────────────────────────────────────────────────────────────────────
-- Notification producers
-- ─────────────────────────────────────────────────────────────────────────
create or replace function public.dd_amb_notify_ambassador()
returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    perform public.dd_amb_notify(new.id, 'application_received', 'app:' || new.id::text || ':' || extract(epoch from new.applied_at)::bigint, '{}');
  elsif new.status is distinct from old.status then
    if new.status = 'pending' then
      perform public.dd_amb_notify(new.id, 'application_received', 'app:' || new.id::text || ':' || extract(epoch from new.applied_at)::bigint, '{}');
    elsif new.status in ('approved', 'rejected', 'suspended') then
      perform public.dd_amb_notify(new.id, new.status,
        'status:' || new.id::text || ':' || new.status || ':' || extract(epoch from now())::bigint,
        jsonb_build_object('reason', new.status_reason, 'reinstated', old.status = 'suspended'));
    end if;
  end if;
  return null;
end;
$$;
drop trigger if exists dd_amb_notify_ambassador on public.dd_ambassadors;
create trigger dd_amb_notify_ambassador
  after insert or update of status, applied_at on public.dd_ambassadors
  for each row execute function public.dd_amb_notify_ambassador();

create or replace function public.dd_amb_notify_ledger()
returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_count integer;
  v_level public.dd_ambassador_levels;
  v_month text;
begin
  if new.amount_cents <= 0 or new.kind in ('clawback', 'adjustment') then return null; end if;
  if new.held then
    perform public.dd_amb_notify(new.ambassador_id, 'held', 'held:' || new.id::text,
      jsonb_build_object('amount_cents', new.amount_cents, 'kind', new.kind));
  elsif new.kind = 'challenge_bonus' then
    perform public.dd_amb_notify(new.ambassador_id, 'challenge_completed', 'chal:' || new.id::text,
      jsonb_build_object('amount_cents', new.amount_cents, 'description', new.description));
  else
    perform public.dd_amb_notify(new.ambassador_id, 'commission', 'comm:' || new.id::text,
      jsonb_build_object('amount_cents', new.amount_cents, 'kind', new.kind, 'description', new.description));
  end if;
  -- Level reached this month?
  if new.kind = 'first_order' then
    v_count := public.dd_amb_monthly_referrals(new.ambassador_id);
    select * into v_level from public.dd_ambassador_levels where min_referrals = v_count limit 1;
    if v_level.key is not null and v_count > 1 then
      v_month := to_char(now() at time zone 'America/Chicago', 'YYYY-MM');
      perform public.dd_amb_notify(new.ambassador_id, 'level_up',
        'level:' || new.ambassador_id::text || ':' || v_month || ':' || v_level.key,
        jsonb_build_object('level', v_level.name, 'referrals', v_count));
    end if;
  end if;
  return null;
end;
$$;
drop trigger if exists dd_amb_notify_ledger on public.dd_commission_ledger;
create trigger dd_amb_notify_ledger
  after insert on public.dd_commission_ledger
  for each row execute function public.dd_amb_notify_ledger();

create or replace function public.dd_amb_notify_payout()
returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    -- A payout answers any open payout request.
    update public.dd_ambassadors set payout_requested_at = null where id = new.ambassador_id and payout_requested_at is not null;
  elsif new.status = 'paid' and old.status is distinct from 'paid' then
    perform public.dd_amb_notify(new.ambassador_id, 'payout_paid', 'paid:' || new.id::text,
      jsonb_build_object('amount_cents', new.amount_cents, 'method', new.method));
  end if;
  return null;
end;
$$;
drop trigger if exists dd_amb_notify_payout on public.dd_ambassador_payouts;
create trigger dd_amb_notify_payout
  after insert or update of status on public.dd_ambassador_payouts
  for each row execute function public.dd_amb_notify_payout();

create or replace function public.dd_amb_notify_announcement()
returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.is_active then
    insert into public.dd_ambassador_notifications (ambassador_id, kind, dedupe_key, payload)
    select a.id, 'announcement', 'ann:' || new.id::text || ':' || a.id::text,
           jsonb_build_object('announcement_id', new.id, 'title', new.title, 'body', new.body,
                              'link_url', new.link_url, 'email', new.send_email)
      from public.dd_ambassadors a where a.status = 'approved'
    on conflict (dedupe_key) do nothing;
  end if;
  return null;
end;
$$;
drop trigger if exists dd_amb_notify_announcement on public.dd_ambassador_announcements;
create trigger dd_amb_notify_announcement
  after insert on public.dd_ambassador_announcements
  for each row execute function public.dd_amb_notify_announcement();

-- ─────────────────────────────────────────────────────────────────────────
-- Custom (vanity) codes
-- ─────────────────────────────────────────────────────────────────────────
-- Returns the new code row. The previous primary code stays active, so
-- links and flyers already shared keep working.
create or replace function public.dd_amb_set_vanity_code(p_ambassador uuid, p_code text, p_actor uuid, p_is_admin boolean)
returns public.dd_referral_codes
language plpgsql security definer set search_path = public as $$
declare
  a public.dd_ambassadors;
  v_code text := public.dd_amb_normalize_code(p_code);
  v_cool integer := public.dd_amb_setting_int('ambassador_vanity_cooldown_days', 30);
  v_row public.dd_referral_codes;
  v_welcome text;
begin
  select * into a from public.dd_ambassadors where id = p_ambassador for update;
  if not found then raise exception 'AMB_CODE: unknown ambassador'; end if;
  if a.status <> 'approved' then raise exception 'AMB_CODE: only approved ambassadors can choose a code'; end if;
  if v_code is null or v_code !~ '^[A-Z0-9]{4,20}$' then
    raise exception 'AMB_CODE: use 4 to 20 letters and numbers';
  end if;
  if v_code ~ '^(DRV|SHOP|AMB)' or v_code in (
       'DONUTDASH', 'DONUT', 'DONUTS', 'ADMIN', 'SUPPORT', 'HELP', 'OFFICIAL', 'STAFF', 'TEAM', 'TEST',
       'FREE', 'WELCOME', 'PROMO', 'DISCOUNT', 'COUPON', 'REFUND', 'SECURITY', 'DRIVER', 'SHOP', 'POS') then
    raise exception 'AMB_CODE: that code is reserved — try another';
  end if;
  select value into v_welcome from public.dd_platform_settings where key = 'welcome_promo_code';
  if v_welcome is not null and upper(btrim(v_welcome)) = v_code then
    raise exception 'AMB_CODE: that code is reserved — try another';
  end if;
  if not p_is_admin and a.code_changed_at is not null
     and a.code_changed_at > now() - make_interval(days => v_cool) then
    raise exception 'AMB_CODE: you can change your code again after %',
      to_char((a.code_changed_at + make_interval(days => v_cool)) at time zone 'America/Chicago', 'Mon DD, YYYY');
  end if;
  if exists (select 1 from public.dd_referral_codes where code = v_code and ambassador_id <> p_ambassador)
     or exists (select 1 from public.dd_users where upper(referral_code) = v_code)
     or exists (select 1 from public.dd_shops where upper(referral_code) = v_code) then
    raise exception 'AMB_CODE: that code is taken — try another';
  end if;

  update public.dd_referral_codes set is_primary = false where ambassador_id = p_ambassador and is_primary;
  insert into public.dd_referral_codes (ambassador_id, code, is_primary, is_active)
  values (p_ambassador, v_code, true, true)
  on conflict (code) do update set is_primary = true, is_active = true
  returning * into v_row;
  update public.dd_ambassadors set code_changed_at = now(), updated_at = now() where id = p_ambassador;
  perform public.dd_amb_audit(p_actor, p_ambassador, 'vanity_code', jsonb_build_object('code', v_code, 'by_admin', p_is_admin));
  return v_row;
end;
$$;

-- ─────────────────────────────────────────────────────────────────────────
-- Challenges and milestones
-- ─────────────────────────────────────────────────────────────────────────
create or replace function public.dd_amb_challenge_progress(p_ambassador uuid, p_challenge uuid)
returns integer
language plpgsql stable security definer set search_path = public as $$
declare
  c public.dd_ambassador_challenges;
  n integer;
begin
  select * into c from public.dd_ambassador_challenges where id = p_challenge;
  if not found then return 0; end if;
  select count(*) into n from public.dd_commission_ledger l
   where l.ambassador_id = p_ambassador and l.status <> 'reversed' and not l.held
     and l.kind = any (case c.metric
                         when 'first_orders' then array['first_order']
                         when 'new_merchants' then array['merchant_active']
                         else array['first_order', 'repeat_order'] end)
     and (c.starts_at is null or l.created_at >= c.starts_at)
     and (c.ends_at is null or l.created_at < c.ends_at);
  return n;
end;
$$;

-- Pays every ambassador who has reached a live challenge's target. Idempotent
-- (one bonus per ambassador per challenge). Called by the notify cron.
create or replace function public.dd_amb_award_challenges()
returns integer
language plpgsql security definer set search_path = public as $$
declare
  c public.dd_ambassador_challenges;
  a record;
  n integer := 0;
  v_pending integer := public.dd_amb_setting_int('ambassador_bonus_pending_days', 14);
begin
  for c in
    select * from public.dd_ambassador_challenges
     where is_active and (starts_at is null or starts_at <= now())
       and (ends_at is null or ends_at > now() - interval '3 days')   -- late completions settle
  loop
    for a in select id from public.dd_ambassadors where status = 'approved' loop
      if public.dd_amb_challenge_progress(a.id, c.id) >= c.target then
        if (public.dd_amb_add_commission(
             a.id, 'challenge_bonus', c.reward_cents, v_pending,
             'amb:challenge:' || c.id::text || ':' || a.id::text,
             null, null, null, null, null, null,
             c.name || ' — bonus', jsonb_build_object('challenge_id', c.id, 'target', c.target)
           )).id is not null then
          n := n + 1;
        end if;
      end if;
    end loop;
  end loop;
  return n;
end;
$$;

-- ─────────────────────────────────────────────────────────────────────────
-- Leaderboard (monthly, America/Chicago)
-- ─────────────────────────────────────────────────────────────────────────
-- "Maria Kim" → "Maria K." — what other ambassadors may see.
create or replace function public.dd_amb_display_name(p_name text)
returns text
language sql immutable set search_path = public as $$
  select case when array_length(w, 1) > 1 then w[1] || ' ' || upper(left(w[array_length(w, 1)], 1)) || '.'
              else coalesce(w[1], 'Ambassador') end
    from (select regexp_split_to_array(btrim(coalesce(p_name, '')), '\s+') as w) x;
$$;

create or replace function public.dd_amb_leaderboard(p_limit integer default 10)
returns table (rank integer, ambassador_id uuid, display_name text, referrals integer)
language sql stable security definer set search_path = public as $$
  with m as (
    select date_trunc('month', now() at time zone 'America/Chicago') at time zone 'America/Chicago' as start
  ), counts as (
    select l.ambassador_id, count(*)::int as referrals
      from public.dd_commission_ledger l, m
     where l.kind = 'first_order' and l.status <> 'reversed' and not l.held and l.created_at >= m.start
     group by l.ambassador_id
  )
  select (rank() over (order by c.referrals desc))::int,
         a.id,
         public.dd_amb_display_name(a.name),
         c.referrals
    from counts c join public.dd_ambassadors a on a.id = c.ambassador_id
   where a.status = 'approved' and a.leaderboard_opt_in
   order by c.referrals desc, a.approved_at
   limit greatest(1, least(coalesce(p_limit, 10), 50));
$$;

-- This ambassador's position among all approved ambassadors this month.
create or replace function public.dd_amb_my_rank(p_ambassador uuid)
returns integer
language sql stable security definer set search_path = public as $$
  with m as (
    select date_trunc('month', now() at time zone 'America/Chicago') at time zone 'America/Chicago' as start
  ), counts as (
    select l.ambassador_id, count(*)::int as n
      from public.dd_commission_ledger l, m
     where l.kind = 'first_order' and l.status <> 'reversed' and not l.held and l.created_at >= m.start
     group by l.ambassador_id
  )
  select case when (select n from counts where ambassador_id = p_ambassador) is null then null
         else 1 + (select count(*)::int from counts c join public.dd_ambassadors a on a.id = c.ambassador_id
                    where a.status = 'approved' and c.n > (select n from counts where ambassador_id = p_ambassador)) end;
$$;

-- ─────────────────────────────────────────────────────────────────────────
-- Money tools
-- ─────────────────────────────────────────────────────────────────────────
-- Manual adjustment (bonus or deduction). Positive amounts are available at
-- once; negative ones are deducted from the next payout.
create or replace function public.dd_amb_adjust(p_ambassador uuid, p_actor uuid, p_amount bigint, p_reason text, p_key text)
returns public.dd_commission_ledger
language plpgsql security definer set search_path = public as $$
declare v public.dd_commission_ledger;
begin
  if coalesce(p_amount, 0) = 0 then raise exception 'AMB_ADJUST: amount must not be zero'; end if;
  if abs(p_amount) > 100000000 then raise exception 'AMB_ADJUST: amount too large'; end if;
  if coalesce(btrim(p_reason), '') = '' then raise exception 'AMB_ADJUST: a reason is required'; end if;
  if not exists (select 1 from public.dd_ambassadors where id = p_ambassador) then
    raise exception 'AMB_ADJUST: unknown ambassador';
  end if;
  v := public.dd_amb_add_commission(p_ambassador, 'adjustment', p_amount, 0, 'amb:adj:' || p_key,
         null, null, null, null, null, null, btrim(p_reason), jsonb_build_object('by', p_actor));
  if v.id is null then
    select * into v from public.dd_commission_ledger where idempotency_key = 'amb:adj:' || p_key;
  else
    perform public.dd_amb_audit(p_actor, p_ambassador, 'adjustment',
      jsonb_build_object('entry_id', v.id, 'amount_cents', p_amount, 'reason', p_reason));
  end if;
  return v;
end;
$$;

-- On suspension for abuse: reverse everything not yet in a payout.
create or replace function public.dd_amb_forfeit_unpaid(p_ambassador uuid, p_actor uuid, p_reason text)
returns integer
language plpgsql security definer set search_path = public as $$
declare e record; n integer := 0;
begin
  perform public.dd_amb_lock(p_ambassador);
  for e in
    select id from public.dd_commission_ledger
     where ambassador_id = p_ambassador and status in ('pending', 'available') and payout_id is null
       and amount_cents > 0 and kind <> 'adjustment'
  loop
    perform public.dd_amb_reverse_entry(e.id, coalesce(nullif(btrim(p_reason), ''), 'Forfeited on suspension'));
    n := n + 1;
  end loop;
  perform public.dd_amb_audit(p_actor, p_ambassador, 'forfeit_unpaid', jsonb_build_object('entries', n, 'reason', p_reason));
  return n;
end;
$$;

-- Payable list with eligibility, for the admin Payouts tab and bulk payouts.
create or replace function public.dd_amb_payable_detail()
returns table (ambassador_id uuid, available_cents bigint, entry_count integer, oldest_at timestamptz,
               eligible boolean, meets_minimum boolean, requested_at timestamptz, blockers text[])
language plpgsql security definer set search_path = public as $$
declare v_min integer := public.dd_amb_setting_int('ambassador_min_payout_cents', 2500);
begin
  return query
    select p.ambassador_id, p.available_cents, p.entry_count, p.oldest_at,
           (a.status = 'approved' and u.w9_submitted_at is not null and u.w9_tax_id is not null and a.agreement_accepted_at is not null),
           p.available_cents >= v_min,
           a.payout_requested_at,
           array_remove(array[
             case when a.status <> 'approved' then 'status_' || a.status end,
             case when u.w9_submitted_at is null or u.w9_tax_id is null then 'no_w9' end,
             case when a.agreement_accepted_at is null then 'no_agreement' end,
             case when coalesce(btrim(a.payout_details), '') = '' then 'no_payout_details' end
           ], null)
      from public.dd_amb_payable() p
      join public.dd_ambassadors a on a.id = p.ambassador_id
      left join public.dd_users u on u.id = a.user_id;
end;
$$;

-- ─────────────────────────────────────────────────────────────────────────
-- Analytics
-- ─────────────────────────────────────────────────────────────────────────
-- Weekly series for one ambassador (weeks start Monday, America/Chicago).
create or replace function public.dd_amb_series(p_ambassador uuid, p_weeks integer default 12)
returns table (week_start date, clicks integer, new_customers integer, first_orders integer, earned_cents bigint)
language sql stable security definer set search_path = public as $$
  with w as (
    select generate_series(
      date_trunc('week', now() at time zone 'America/Chicago')::date - (greatest(1, least(coalesce(p_weeks, 12), 52)) - 1) * 7,
      date_trunc('week', now() at time zone 'America/Chicago')::date, interval '7 days')::date as ws
  )
  select w.ws,
    (select count(*)::int from public.dd_referral_events e
      where e.ambassador_id = p_ambassador and e.event_type = 'click'
        and (e.created_at at time zone 'America/Chicago')::date >= w.ws
        and (e.created_at at time zone 'America/Chicago')::date < w.ws + 7),
    (select count(*)::int from public.dd_referral_attributions t
      where t.ambassador_id = p_ambassador and t.subject_type = 'customer'
        and (t.attributed_at at time zone 'America/Chicago')::date >= w.ws
        and (t.attributed_at at time zone 'America/Chicago')::date < w.ws + 7),
    (select count(*)::int from public.dd_commission_ledger l
      where l.ambassador_id = p_ambassador and l.kind = 'first_order' and l.status <> 'reversed'
        and (l.created_at at time zone 'America/Chicago')::date >= w.ws
        and (l.created_at at time zone 'America/Chicago')::date < w.ws + 7),
    (select coalesce(sum(l.amount_cents), 0)::bigint from public.dd_commission_ledger l
      where l.ambassador_id = p_ambassador and l.status <> 'reversed' and l.amount_cents > 0 and l.kind <> 'adjustment'
        and (l.created_at at time zone 'America/Chicago')::date >= w.ws
        and (l.created_at at time zone 'America/Chicago')::date < w.ws + 7)
  from w order by w.ws;
$$;

-- Clicks, customers and first orders by share channel (null = untagged).
create or replace function public.dd_amb_channels(p_ambassador uuid)
returns table (channel text, clicks integer, new_customers integer, first_orders integer)
language sql stable security definer set search_path = public as $$
  with ch as (
    select coalesce(channel, 'direct') as channel from public.dd_referral_events
     where (p_ambassador is null or ambassador_id = p_ambassador) and event_type = 'click'
    union
    select coalesce(channel, 'direct') from public.dd_referral_attributions
     where (p_ambassador is null or ambassador_id = p_ambassador) and subject_type = 'customer'
  )
  select ch.channel,
    (select count(*)::int from public.dd_referral_events e
      where (p_ambassador is null or e.ambassador_id = p_ambassador) and e.event_type = 'click'
        and coalesce(e.channel, 'direct') = ch.channel),
    (select count(*)::int from public.dd_referral_attributions t
      where (p_ambassador is null or t.ambassador_id = p_ambassador) and t.subject_type = 'customer'
        and coalesce(t.channel, 'direct') = ch.channel),
    (select count(*)::int from public.dd_referral_attributions t
      where (p_ambassador is null or t.ambassador_id = p_ambassador) and t.subject_type = 'customer'
        and coalesce(t.channel, 'direct') = ch.channel and t.first_order_id is not null)
  from ch order by 2 desc, 1;
$$;

-- Whole-program numbers for /admin/ambassadors → Overview.
create or replace function public.dd_amb_program_overview(p_from timestamptz, p_to timestamptz)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_from timestamptz := coalesce(p_from, now() - interval '30 days');
  v_to   timestamptz := coalesce(p_to, now());
  v_new_customers integer;
  v_earned bigint;
  j jsonb;
begin
  select count(*) into v_new_customers from public.dd_commission_ledger
   where kind = 'first_order' and status <> 'reversed' and created_at >= v_from and created_at < v_to;
  select coalesce(sum(amount_cents), 0) into v_earned from public.dd_commission_ledger
   where status <> 'reversed' and amount_cents > 0 and created_at >= v_from and created_at < v_to;

  select jsonb_build_object(
    'from', v_from, 'to', v_to,
    'ambassadors_approved', (select count(*) from public.dd_ambassadors where status = 'approved'),
    'applications_pending', (select count(*) from public.dd_ambassadors where status = 'pending'),
    'ambassadors_active',   (select count(distinct ambassador_id) from public.dd_commission_ledger
                              where kind = 'first_order' and status <> 'reversed' and created_at >= v_from and created_at < v_to),
    'clicks',               (select count(*) from public.dd_referral_events where event_type = 'click' and created_at >= v_from and created_at < v_to),
    'attributed_customers', (select count(*) from public.dd_referral_attributions where subject_type = 'customer' and attributed_at >= v_from and attributed_at < v_to),
    'new_customers',        v_new_customers,
    'new_merchants',        (select count(*) from public.dd_commission_ledger
                              where kind = 'merchant_active' and status <> 'reversed' and created_at >= v_from and created_at < v_to),
    'referred_gmv_cents',   (select coalesce(sum(public.dd_amb_order_value_cents(o)), 0) from public.dd_orders o
                              join public.dd_referral_attributions t on t.subject_type = 'customer' and t.customer_id = o.customer_id
                             where o.created_at >= greatest(v_from, t.attributed_at) and o.created_at < v_to
                               and public.dd_amb_is_completed(o)),
    'earned_cents',         v_earned,
    'paid_cents',           (select coalesce(sum(amount_cents), 0) from public.dd_ambassador_payouts
                              where status = 'paid' and paid_at >= v_from and paid_at < v_to),
    'owed_cents',           (select coalesce(sum(amount_cents), 0) from public.dd_commission_ledger
                              where status in ('pending', 'available') and not held),
    'held_cents',           (select coalesce(sum(amount_cents), 0) from public.dd_commission_ledger where held),
    'held_count',           (select count(*) from public.dd_commission_ledger where held),
    'cost_per_new_customer_cents', case when v_new_customers > 0 then round(v_earned::numeric / v_new_customers) else null end,
    'top', coalesce((select jsonb_agg(t order by t.first_orders desc, t.earned_cents desc) from (
              select a.id, a.name, a.city,
                     count(*) filter (where l.kind = 'first_order')::int as first_orders,
                     coalesce(sum(l.amount_cents) filter (where l.amount_cents > 0), 0)::bigint as earned_cents
                from public.dd_commission_ledger l join public.dd_ambassadors a on a.id = l.ambassador_id
               where l.status <> 'reversed' and l.created_at >= v_from and l.created_at < v_to
               group by a.id, a.name, a.city
               order by 4 desc, 5 desc limit 10) t), '[]'::jsonb),
    'campaigns', coalesce((select jsonb_agg(c) from (
              select coalesce(cp.name, 'No campaign') as name,
                     count(*) filter (where l.kind = 'first_order')::int as first_orders,
                     coalesce(sum(l.amount_cents) filter (where l.amount_cents > 0), 0)::bigint as earned_cents
                from public.dd_commission_ledger l left join public.dd_ambassador_campaigns cp on cp.id = l.campaign_id
               where l.status <> 'reversed' and l.created_at >= v_from and l.created_at < v_to
               group by 1 order by 2 desc) c), '[]'::jsonb),
    'weekly', coalesce((select jsonb_agg(wk order by wk.week_start) from (
              select date_trunc('week', l.created_at at time zone 'America/Chicago')::date as week_start,
                     count(*) filter (where l.kind = 'first_order')::int as first_orders,
                     coalesce(sum(l.amount_cents) filter (where l.amount_cents > 0), 0)::bigint as earned_cents
                from public.dd_commission_ledger l
               where l.status <> 'reversed' and l.created_at >= v_from and l.created_at < v_to
               group by 1) wk), '[]'::jsonb)
  ) into j;
  return j;
end;
$$;

-- ─────────────────────────────────────────────────────────────────────────
-- RLS and grants
-- ─────────────────────────────────────────────────────────────────────────
alter table public.dd_ambassador_challenges    enable row level security;
alter table public.dd_ambassador_announcements enable row level security;
alter table public.dd_ambassador_notifications enable row level security;

drop policy if exists "amb challenges readable" on public.dd_ambassador_challenges;
create policy "amb challenges readable" on public.dd_ambassador_challenges
  for select to authenticated using (is_active and (select public.dd_amb_my_ambassador_id()) is not null);
drop policy if exists "amb announcements readable" on public.dd_ambassador_announcements;
create policy "amb announcements readable" on public.dd_ambassador_announcements
  for select to authenticated using (is_active and (select public.dd_amb_my_ambassador_id()) is not null);
drop policy if exists "amb own notifications" on public.dd_ambassador_notifications;
create policy "amb own notifications" on public.dd_ambassador_notifications
  for select to authenticated using (ambassador_id = (select public.dd_amb_my_ambassador_id()));

revoke all on public.dd_ambassador_challenges, public.dd_ambassador_announcements, public.dd_ambassador_notifications from anon;
revoke insert, update, delete, truncate on
  public.dd_ambassador_challenges, public.dd_ambassador_announcements, public.dd_ambassador_notifications
  from authenticated;
grant select on public.dd_ambassador_challenges, public.dd_ambassador_announcements, public.dd_ambassador_notifications to authenticated;

-- Ambassadors may read their own new preference columns (never territory/tags).
grant select (notify_email, notify_push, lang, leaderboard_opt_in, invite_message, payout_requested_at, code_changed_at)
  on public.dd_ambassadors to authenticated;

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
