-- AngkorCoin (AKC) rewards — Phase 2: withdraw to a Solana wallet.
--
-- Plan: "AKC Phase 2: Withdraw to Wallet — Technical Plan" (Claude Docs).
-- Run AFTER supabase/akc-rewards.sql. Safe to re-run.
--
-- SHIPS SWITCHED OFF. dd_akc_settings.withdrawals_enabled defaults to false
-- and invite_only to true. Nothing here moves a token: it only queues
-- withdrawals. The sender worker (services/akc-sender) does the on-chain
-- part, from a capped hot wallet, and talks to the database only through the
-- sender functions at the bottom, as the akc_sender role.
--
-- Rules carried over from Phase 1:
--   * Whole AKC as bigint in the ledger. On chain the mint has 9 decimals, so
--     the sender sends amount × 10^9 base units.
--   * The ledger is the truth. A withdrawal debits the balance the moment it
--     is requested (WITHDRAW); a rejection or final failure credits it back
--     (WITHDRAW_REVERSAL), exactly once.
--   * Withdrawals only. Nothing in this file ever credits AKC for tokens sent
--     TO DonutDash: on-chain AKC trades far below its in-app value, and
--     accepting deposits would let anyone buy cheap AKC and redeem it.

begin;

-- ─────────────────────────────────────────────────────────────────────────
-- Ledger + account changes
-- ─────────────────────────────────────────────────────────────────────────
alter table public.dd_akc_ledger drop constraint if exists dd_akc_ledger_transaction_type_check;
alter table public.dd_akc_ledger add constraint dd_akc_ledger_transaction_type_check
  check (transaction_type in (
    'EARN', 'REDEEM', 'REDEEM_RESTORE', 'REFUND_REVERSAL',
    'CONVERSION', 'ADMIN_ADJUSTMENT', 'WITHDRAW', 'WITHDRAW_REVERSAL'));

alter table public.dd_akc_accounts
  add column if not exists lifetime_withdrawn bigint not null default 0;

-- ─────────────────────────────────────────────────────────────────────────
-- Settings (one row) and the invite list
-- ─────────────────────────────────────────────────────────────────────────
create table if not exists public.dd_akc_settings (
  id                            boolean primary key default true check (id),
  withdrawals_enabled           boolean not null default false,  -- the kill switch
  invite_only                   boolean not null default true,
  min_amount                    bigint  not null default 10000,
  daily_cap_per_user            bigint  not null default 50000,
  daily_cap_global              bigint  not null default 1000000,
  hold_days                     integer not null default 14,
  min_account_age_days          integer not null default 30,
  min_completed_orders          integer not null default 3,
  -- 0 = every withdrawal waits for an admin. Otherwise amounts BELOW this
  -- are approved automatically (never while invite_only).
  auto_approve_below            bigint  not null default 0,
  wallet_change_cooldown_hours  integer not null default 48,
  max_attempts                  integer not null default 3,
  updated_at                    timestamptz not null default now(),
  updated_by                    uuid references public.dd_users(id) on delete set null
);
insert into public.dd_akc_settings (id) values (true) on conflict (id) do nothing;

create table if not exists public.dd_akc_withdraw_invites (
  customer_id uuid primary key references public.dd_users(id) on delete cascade,
  added_by    uuid references public.dd_users(id) on delete set null,
  added_at    timestamptz not null default now()
);

-- ─────────────────────────────────────────────────────────────────────────
-- Wallets
-- ─────────────────────────────────────────────────────────────────────────
create table if not exists public.dd_akc_wallets (
  customer_id      uuid primary key references public.dd_users(id) on delete cascade,
  -- Solana addresses are base58 public keys, 32–44 characters.
  address          text not null check (address ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'),
  verified_at      timestamptz not null,
  linked_at        timestamptz not null default now(),
  previous_address text,
  -- A changed wallet cannot be withdrawn to until this passes, so a stolen
  -- login cannot quietly redirect payouts.
  cooldown_until   timestamptz
);

create table if not exists public.dd_akc_wallet_nonces (
  nonce       text primary key,
  customer_id uuid not null references public.dd_users(id) on delete cascade,
  address     text not null,
  message     text not null,
  expires_at  timestamptz not null,
  used_at     timestamptz,
  created_at  timestamptz not null default now()
);
create index if not exists dd_akc_wallet_nonces_customer_idx on public.dd_akc_wallet_nonces (customer_id, created_at desc);

-- ─────────────────────────────────────────────────────────────────────────
-- The withdrawal queue
-- ─────────────────────────────────────────────────────────────────────────
create table if not exists public.dd_akc_withdrawals (
  id                     uuid primary key default gen_random_uuid(),
  customer_id            uuid not null references public.dd_users(id) on delete restrict,
  address                text not null,
  amount                 bigint not null check (amount > 0),
  status                 text not null default 'requested' check (status in (
                           'requested', 'approved', 'signing', 'sent',
                           'confirmed', 'rejected', 'failed')),
  idempotency_key        text unique,
  -- Saved BEFORE broadcast (see dd_akc_mark_sent). Older attempts' signatures
  -- are kept in previous_signatures so reconciliation can account for them.
  signature              text unique,
  blockhash              text,
  last_valid_block_height bigint,
  previous_signatures    text[] not null default '{}',
  attempts               integer not null default 0,
  error                  text,
  approved_by            uuid references public.dd_users(id) on delete set null,
  approved_at            timestamptz,
  rejected_by            uuid references public.dd_users(id) on delete set null,
  claimed_at             timestamptz,
  sent_at                timestamptz,
  confirmed_at           timestamptz,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now()
);
create index if not exists dd_akc_withdrawals_status_idx   on public.dd_akc_withdrawals (status, created_at);
create index if not exists dd_akc_withdrawals_customer_idx on public.dd_akc_withdrawals (customer_id, created_at desc);

-- Every admin action and settings change.
create table if not exists public.dd_akc_admin_audit (
  id         uuid primary key default gen_random_uuid(),
  actor_id   uuid references public.dd_users(id) on delete set null,
  action     text not null,
  target_id  uuid,
  detail     jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

alter table public.dd_akc_settings        enable row level security;
alter table public.dd_akc_withdraw_invites enable row level security;
alter table public.dd_akc_wallets          enable row level security;
alter table public.dd_akc_wallet_nonces    enable row level security;
alter table public.dd_akc_withdrawals      enable row level security;
alter table public.dd_akc_admin_audit      enable row level security;

-- ─────────────────────────────────────────────────────────────────────────
-- How much a customer may withdraw
-- ─────────────────────────────────────────────────────────────────────────
-- balance − AKC earned inside the hold window − granted AKC not yet spent.
--
-- Converted points and admin/test grants are never withdrawable. Spending at
-- checkout is counted against grants FIRST, so a customer who spent granted
-- AKC is not penalised twice, and earned AKC stays theirs to withdraw.
create or replace function public.dd_akc_withdrawable(p_customer uuid)
returns bigint
language plpgsql stable security definer set search_path = public as $$
declare
  s public.dd_akc_settings;
  v_balance bigint;
  v_recent bigint;
  v_grants bigint;
  v_spent bigint;
begin
  select * into s from public.dd_akc_settings where id;
  select coalesce(balance, 0) into v_balance from public.dd_akc_accounts where customer_id = p_customer;
  if v_balance is null or v_balance <= 0 then return 0; end if;

  select coalesce(sum(amount), 0) into v_recent
    from public.dd_akc_ledger
   where customer_id = p_customer and transaction_type = 'EARN'
     and created_at > now() - make_interval(days => s.hold_days);

  select coalesce(sum(amount), 0) into v_grants
    from public.dd_akc_ledger
   where customer_id = p_customer
     and transaction_type in ('CONVERSION', 'ADMIN_ADJUSTMENT') and amount > 0;

  select coalesce(-sum(amount), 0) into v_spent
    from public.dd_akc_ledger
   where customer_id = p_customer and transaction_type in ('REDEEM', 'REDEEM_RESTORE');

  return greatest(0, v_balance - v_recent - greatest(0, v_grants - v_spent));
end;
$$;

-- ─────────────────────────────────────────────────────────────────────────
-- Link a wallet (called by the API after it has checked the signature)
-- ─────────────────────────────────────────────────────────────────────────
create or replace function public.dd_akc_link_wallet(p_customer uuid, p_address text, p_nonce text)
returns public.dd_akc_wallets
language plpgsql security definer set search_path = public as $$
declare
  s public.dd_akc_settings;
  n public.dd_akc_wallet_nonces;
  w public.dd_akc_wallets;
begin
  select * into s from public.dd_akc_settings where id;

  select * into n from public.dd_akc_wallet_nonces where nonce = p_nonce for update;
  if not found or n.customer_id <> p_customer or n.address <> p_address then
    raise exception 'AKC_NONCE_INVALID';
  end if;
  if n.used_at is not null or n.expires_at < now() then
    raise exception 'AKC_NONCE_EXPIRED';
  end if;
  update public.dd_akc_wallet_nonces set used_at = now() where nonce = p_nonce;

  select * into w from public.dd_akc_wallets where customer_id = p_customer for update;
  if not found then
    insert into public.dd_akc_wallets (customer_id, address, verified_at)
    values (p_customer, p_address, now()) returning * into w;
  elsif w.address <> p_address then
    update public.dd_akc_wallets
       set previous_address = w.address,
           address          = p_address,
           verified_at      = now(),
           linked_at        = now(),
           cooldown_until   = now() + make_interval(hours => s.wallet_change_cooldown_hours)
     where customer_id = p_customer
     returning * into w;
  else
    update public.dd_akc_wallets set verified_at = now()
     where customer_id = p_customer returning * into w;
  end if;
  return w;
end;
$$;

-- ─────────────────────────────────────────────────────────────────────────
-- Request a withdrawal: every check, then debit + queue, in one transaction
-- ─────────────────────────────────────────────────────────────────────────
-- Errors are raised with a stable AKC_* code at the start of the message; the
-- API maps each to a plain sentence for the customer.
create or replace function public.dd_akc_request_withdrawal(
  p_customer uuid, p_amount bigint, p_idempotency_key text
) returns public.dd_akc_withdrawals
language plpgsql security definer set search_path = public as $$
declare
  s public.dd_akc_settings;
  u public.dd_users;
  w public.dd_akc_wallets;
  a public.dd_akc_accounts;
  r public.dd_akc_withdrawals;
  v_orders integer;
  v_user_day bigint;
  v_global_day bigint;
  v_status text;
begin
  if p_idempotency_key is not null then
    select * into r from public.dd_akc_withdrawals where idempotency_key = p_idempotency_key;
    if found then
      if r.customer_id <> p_customer then raise exception 'AKC_IDEMPOTENCY_CONFLICT'; end if;
      return r;
    end if;
  end if;

  select * into s from public.dd_akc_settings where id;
  if not s.withdrawals_enabled then raise exception 'AKC_WITHDRAWALS_OFF'; end if;
  if s.invite_only and not exists (
       select 1 from public.dd_akc_withdraw_invites where customer_id = p_customer) then
    raise exception 'AKC_NOT_INVITED';
  end if;

  select * into u from public.dd_users where id = p_customer;
  if not found or u.merged_into is not null then raise exception 'AKC_NOT_ELIGIBLE: account'; end if;
  if u.phone_normalized is null then raise exception 'AKC_NOT_ELIGIBLE: phone'; end if;
  if u.created_at > now() - make_interval(days => s.min_account_age_days) then
    raise exception 'AKC_NOT_ELIGIBLE: age';
  end if;
  select count(*) into v_orders from public.dd_orders
   where customer_id = p_customer and status in ('delivered', 'picked_up');
  if v_orders < s.min_completed_orders then raise exception 'AKC_NOT_ELIGIBLE: orders'; end if;

  select * into w from public.dd_akc_wallets where customer_id = p_customer;
  if not found then raise exception 'AKC_NO_WALLET'; end if;
  if w.cooldown_until is not null and w.cooldown_until > now() then
    raise exception 'AKC_WALLET_COOLDOWN: %', w.cooldown_until;
  end if;

  if p_amount is null or p_amount < s.min_amount then
    raise exception 'AKC_BELOW_MIN: %', s.min_amount;
  end if;

  -- Customer lock (the same one every balance change takes), then the global
  -- withdrawal lock so two customers cannot both squeeze under the daily cap.
  a := public.dd_akc_lock_account(p_customer);
  perform pg_advisory_xact_lock(hashtextextended('akc:global-withdrawals', 0));

  if public.dd_akc_withdrawable(p_customer) < p_amount then
    raise exception 'AKC_INSUFFICIENT';
  end if;

  select coalesce(sum(amount), 0) into v_user_day from public.dd_akc_withdrawals
   where customer_id = p_customer and created_at > now() - interval '24 hours'
     and status not in ('rejected', 'failed');
  if v_user_day + p_amount > s.daily_cap_per_user then
    raise exception 'AKC_DAILY_CAP: %', greatest(0, s.daily_cap_per_user - v_user_day);
  end if;

  select coalesce(sum(amount), 0) into v_global_day from public.dd_akc_withdrawals
   where created_at > now() - interval '24 hours' and status not in ('rejected', 'failed');
  if v_global_day + p_amount > s.daily_cap_global then
    raise exception 'AKC_GLOBAL_CAP';
  end if;

  v_status := case
    when not s.invite_only and s.auto_approve_below > 0 and p_amount < s.auto_approve_below
    then 'approved' else 'requested' end;

  insert into public.dd_akc_withdrawals (customer_id, address, amount, status, idempotency_key, approved_at)
  values (p_customer, w.address, p_amount, v_status, p_idempotency_key,
          case when v_status = 'approved' then now() end)
  returning * into r;

  insert into public.dd_akc_ledger (
    customer_id, transaction_type, amount, balance_after,
    idempotency_key, description, metadata
  ) values (
    p_customer, 'WITHDRAW', -p_amount, a.balance - p_amount,
    'withdraw:' || r.id::text, 'Withdrawn to ' || left(w.address, 4) || '…' || right(w.address, 4),
    jsonb_build_object('withdrawal_id', r.id, 'address', w.address)
  );

  update public.dd_akc_accounts
     set balance            = balance - p_amount,
         lifetime_withdrawn = lifetime_withdrawn + p_amount,
         updated_at         = now()
   where customer_id = p_customer;

  return r;
end;
$$;

-- Credit a withdrawal's AKC back, exactly once. Internal.
create or replace function public.dd_akc_reverse_withdrawal(p_id uuid, p_reason text)
returns void
language plpgsql security definer set search_path = public as $$
declare
  r public.dd_akc_withdrawals;
  a public.dd_akc_accounts;
  v_key text := 'withdraw_reversal:' || p_id::text;
begin
  if exists (select 1 from public.dd_akc_ledger where idempotency_key = v_key) then return; end if;
  select * into r from public.dd_akc_withdrawals where id = p_id;
  if not found then return; end if;
  -- Only a withdrawal that actually debited the ledger can be reversed.
  if not exists (select 1 from public.dd_akc_ledger where idempotency_key = 'withdraw:' || p_id::text) then
    return;
  end if;

  a := public.dd_akc_lock_account(r.customer_id);
  if exists (select 1 from public.dd_akc_ledger where idempotency_key = v_key) then return; end if;

  insert into public.dd_akc_ledger (
    customer_id, transaction_type, amount, balance_after,
    idempotency_key, description, metadata
  ) values (
    r.customer_id, 'WITHDRAW_REVERSAL', r.amount, a.balance + r.amount,
    v_key, 'Withdrawal returned: ' || p_reason,
    jsonb_build_object('withdrawal_id', r.id)
  );
  update public.dd_akc_accounts
     set balance            = balance + r.amount,
         lifetime_withdrawn = lifetime_withdrawn - r.amount,
         updated_at         = now()
   where customer_id = r.customer_id;
end;
$$;

-- ─────────────────────────────────────────────────────────────────────────
-- Admin actions (called by /api/admin/akc with the admin's user id)
-- ─────────────────────────────────────────────────────────────────────────
create or replace function public.dd_akc_approve_withdrawal(p_id uuid, p_admin uuid)
returns public.dd_akc_withdrawals
language plpgsql security definer set search_path = public as $$
declare r public.dd_akc_withdrawals;
begin
  update public.dd_akc_withdrawals
     set status = 'approved', approved_by = p_admin, approved_at = now(), updated_at = now()
   where id = p_id and status = 'requested'
   returning * into r;
  if not found then raise exception 'AKC_BAD_STATE'; end if;
  insert into public.dd_akc_admin_audit (actor_id, action, target_id) values (p_admin, 'approve', p_id);
  return r;
end;
$$;

create or replace function public.dd_akc_reject_withdrawal(p_id uuid, p_admin uuid, p_reason text)
returns public.dd_akc_withdrawals
language plpgsql security definer set search_path = public as $$
declare r public.dd_akc_withdrawals;
begin
  -- Not once it is signing or sent: by then a transaction may be on its way,
  -- and only the sender can tell whether it landed.
  update public.dd_akc_withdrawals
     set status = 'rejected', rejected_by = p_admin, error = p_reason, updated_at = now()
   where id = p_id and status in ('requested', 'approved')
   returning * into r;
  if not found then raise exception 'AKC_BAD_STATE'; end if;
  perform public.dd_akc_reverse_withdrawal(p_id, coalesce(p_reason, 'rejected'));
  insert into public.dd_akc_admin_audit (actor_id, action, target_id, detail)
  values (p_admin, 'reject', p_id, jsonb_build_object('reason', p_reason));
  return r;
end;
$$;

-- ─────────────────────────────────────────────────────────────────────────
-- Sender functions — the ONLY things the akc_sender role can call
-- ─────────────────────────────────────────────────────────────────────────

-- Take the oldest approved withdrawal. Respects the kill switch, so turning
-- withdrawals off also stops payouts already approved.
create or replace function public.dd_akc_claim_withdrawal()
returns public.dd_akc_withdrawals
language plpgsql security definer set search_path = public as $$
declare r public.dd_akc_withdrawals;
begin
  if not (select withdrawals_enabled from public.dd_akc_settings where id) then return null; end if;
  select * into r from public.dd_akc_withdrawals
   where status = 'approved'
   order by approved_at nulls last, created_at
   for update skip locked
   limit 1;
  if not found then return null; end if;
  update public.dd_akc_withdrawals
     set status = 'signing', attempts = attempts + 1, claimed_at = now(), updated_at = now()
   where id = r.id
   returning * into r;
  return r;
end;
$$;

-- THE RULE: the signature is stored before the transaction is broadcast. A
-- signature names a transaction before it exists on chain, so after any crash
-- the sender can ask the chain about it instead of guessing.
create or replace function public.dd_akc_mark_sent(
  p_id uuid, p_signature text, p_blockhash text, p_last_valid_block_height bigint
) returns public.dd_akc_withdrawals
language plpgsql security definer set search_path = public as $$
declare r public.dd_akc_withdrawals;
begin
  update public.dd_akc_withdrawals
     set status = 'sent', signature = p_signature, blockhash = p_blockhash,
         last_valid_block_height = p_last_valid_block_height,
         sent_at = now(), updated_at = now()
   where id = p_id and status = 'signing'
   returning * into r;
  if not found then raise exception 'AKC_BAD_STATE'; end if;
  return r;
end;
$$;

create or replace function public.dd_akc_mark_confirmed(p_id uuid, p_signature text)
returns public.dd_akc_withdrawals
language plpgsql security definer set search_path = public as $$
declare r public.dd_akc_withdrawals;
begin
  update public.dd_akc_withdrawals
     set status = 'confirmed', confirmed_at = now(), error = null, updated_at = now()
   where id = p_id and status = 'sent' and signature = p_signature
   returning * into r;
  if not found then
    select * into r from public.dd_akc_withdrawals where id = p_id;
    if found and r.status = 'confirmed' then return r; end if;
    raise exception 'AKC_BAD_STATE';
  end if;
  return r;
end;
$$;

-- Call ONLY after the chain has been checked: the stored signature's
-- blockhash has expired and the chain never saw it, so it can never land.
-- Retries with a fresh transaction, or fails and returns the AKC once
-- max_attempts is used up.
create or replace function public.dd_akc_expire_attempt(p_id uuid, p_error text)
returns public.dd_akc_withdrawals
language plpgsql security definer set search_path = public as $$
declare
  r public.dd_akc_withdrawals;
  v_max integer := (select max_attempts from public.dd_akc_settings where id);
begin
  select * into r from public.dd_akc_withdrawals where id = p_id for update;
  if not found or r.status <> 'sent' then raise exception 'AKC_BAD_STATE'; end if;

  if r.attempts >= v_max then
    update public.dd_akc_withdrawals
       set status = 'failed', error = p_error, updated_at = now(),
           previous_signatures = previous_signatures || r.signature, signature = null
     where id = p_id returning * into r;
    perform public.dd_akc_reverse_withdrawal(p_id, 'transfer failed');
  else
    update public.dd_akc_withdrawals
       set status = 'approved', error = p_error, updated_at = now(),
           previous_signatures = previous_signatures || r.signature, signature = null,
           blockhash = null, last_valid_block_height = null
     where id = p_id returning * into r;
  end if;
  return r;
end;
$$;

-- A row stuck in 'signing' has no stored signature, which (by THE RULE above)
-- means nothing was broadcast. Safe to put back in the queue.
create or replace function public.dd_akc_reset_stale_signing(p_older_than_seconds integer default 300)
returns integer
language plpgsql security definer set search_path = public as $$
declare v_count integer;
begin
  update public.dd_akc_withdrawals
     set status = 'approved', updated_at = now()
   where status = 'signing' and signature is null
     and claimed_at < now() - make_interval(secs => p_older_than_seconds);
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- A withdrawal the sender could not even build (an address that cannot hold
-- tokens, say). Still 'signing' with no signature, so nothing was broadcast:
-- fail it and return the AKC.
create or replace function public.dd_akc_fail_unsent(p_id uuid, p_error text)
returns public.dd_akc_withdrawals
language plpgsql security definer set search_path = public as $$
declare r public.dd_akc_withdrawals;
begin
  update public.dd_akc_withdrawals
     set status = 'failed', error = p_error, updated_at = now()
   where id = p_id and status = 'signing' and signature is null
   returning * into r;
  if not found then raise exception 'AKC_BAD_STATE'; end if;
  perform public.dd_akc_reverse_withdrawal(p_id, 'could not be sent');
  return r;
end;
$$;

-- Every signature DonutDash has issued since a time, current or retired, for
-- the sender's daily reconciliation: an outgoing hot-wallet transfer whose
-- signature is not in this list is money that left without a withdrawal.
create or replace function public.dd_akc_known_signatures(p_since timestamptz)
returns setof text
language sql stable security definer set search_path = public as $$
  select signature from public.dd_akc_withdrawals
   where signature is not null and updated_at >= p_since - interval '1 day'
  union
  select unnest(previous_signatures) from public.dd_akc_withdrawals
   where updated_at >= p_since - interval '1 day';
$$;

-- The sender's view of what is in flight, for its recovery pass on start-up.
create or replace function public.dd_akc_sent_withdrawals()
returns setof public.dd_akc_withdrawals
language sql stable security definer set search_path = public as $$
  select * from public.dd_akc_withdrawals where status = 'sent' order by sent_at;
$$;

-- ─────────────────────────────────────────────────────────────────────────
-- Access
-- ─────────────────────────────────────────────────────────────────────────
-- The VPS sender logs in as akc_sender. The role is created WITHOUT login
-- here; give it a password once, by hand, in the SQL editor:
--   alter role akc_sender with login password '<long random password>';
-- It has no table access at all, only EXECUTE on the eight sender functions.
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'akc_sender') then
    create role akc_sender nologin;
  end if;
end $$;
grant usage on schema public to akc_sender;

do $$
declare f text;
begin
  foreach f in array array[
    'dd_akc_withdrawable(uuid)',
    'dd_akc_link_wallet(uuid, text, text)',
    'dd_akc_request_withdrawal(uuid, bigint, text)',
    'dd_akc_reverse_withdrawal(uuid, text)',
    'dd_akc_approve_withdrawal(uuid, uuid)',
    'dd_akc_reject_withdrawal(uuid, uuid, text)',
    'dd_akc_claim_withdrawal()',
    'dd_akc_mark_sent(uuid, text, text, bigint)',
    'dd_akc_mark_confirmed(uuid, text)',
    'dd_akc_expire_attempt(uuid, text)',
    'dd_akc_reset_stale_signing(integer)',
    'dd_akc_sent_withdrawals()',
    'dd_akc_fail_unsent(uuid, text)',
    'dd_akc_known_signatures(timestamptz)'
  ] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
  end loop;
end $$;

grant execute on function public.dd_akc_withdrawable(uuid)                     to service_role;
grant execute on function public.dd_akc_link_wallet(uuid, text, text)          to service_role;
grant execute on function public.dd_akc_request_withdrawal(uuid, bigint, text) to service_role;
grant execute on function public.dd_akc_approve_withdrawal(uuid, uuid)         to service_role;
grant execute on function public.dd_akc_reject_withdrawal(uuid, uuid, text)    to service_role;

grant execute on function public.dd_akc_claim_withdrawal()                     to akc_sender;
grant execute on function public.dd_akc_mark_sent(uuid, text, text, bigint)    to akc_sender;
grant execute on function public.dd_akc_mark_confirmed(uuid, text)             to akc_sender;
grant execute on function public.dd_akc_expire_attempt(uuid, text)             to akc_sender;
grant execute on function public.dd_akc_reset_stale_signing(integer)           to akc_sender;
grant execute on function public.dd_akc_sent_withdrawals()                     to akc_sender;
grant execute on function public.dd_akc_fail_unsent(uuid, text)                to akc_sender;
grant execute on function public.dd_akc_known_signatures(timestamptz)          to akc_sender;

commit;
