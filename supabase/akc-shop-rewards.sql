-- ═════════════════════════════════════════════════════════════════════════
-- AKC shop rewards — shop owners earn AKC for every online order they fulfil
-- ═════════════════════════════════════════════════════════════════════════
-- Run AFTER akc-rewards.sql and akc-withdrawals.sql. Safe to re-run.
--
--   • 100 AKC (dd_akc_settings.shop_earn_per_order) per completed online
--     order (order_type delivery/pickup, status delivered/picked_up),
--     credited to the shop's owner (dd_shops.owner_id).
--   • Not for: register (POS) sales, unclaimed shops, orders the owner
--     placed at their own shop, $0 orders.
--   • Cancelled, or refunded in full → taken back.
--   • Spendable inside DonutDash like any AKC, but NEVER withdrawable:
--     dd_akc_withdrawable counts it with converted/bonus AKC.

begin;

alter table public.dd_akc_ledger drop constraint if exists dd_akc_ledger_transaction_type_check;
alter table public.dd_akc_ledger add constraint dd_akc_ledger_transaction_type_check
  check (transaction_type in (
    'EARN', 'REDEEM', 'REDEEM_RESTORE', 'REFUND_REVERSAL',
    'CONVERSION', 'ADMIN_ADJUSTMENT', 'WITHDRAW', 'WITHDRAW_REVERSAL',
    'SHOP_EARN', 'SHOP_REVERSAL'));

alter table public.dd_akc_settings
  add column if not exists shop_earn_per_order bigint not null default 100 check (shop_earn_per_order >= 0);

-- ─────────────────────────────────────────────────────────────────────────
-- SHOP_EARN — once per order, to the shop's owner
-- ─────────────────────────────────────────────────────────────────────────
create or replace function public.dd_akc_shop_earn(p_order_id uuid)
returns public.dd_akc_ledger
language plpgsql security definer set search_path = public as $$
declare
  o public.dd_orders;
  v_owner uuid;
  v_shop_name text;
  a public.dd_akc_accounts;
  v_key text := 'shop_earn:' || p_order_id::text;
  v_row public.dd_akc_ledger;
  v_gross bigint := (select shop_earn_per_order from public.dd_akc_settings where id);
  v_offset bigint;
  v_applied bigint;
begin
  select * into v_row from public.dd_akc_ledger where idempotency_key = v_key;
  if found then return v_row; end if;

  select * into o from public.dd_orders where id = p_order_id;
  if not found then return null; end if;
  if coalesce(o.status, '') not in ('delivered', 'picked_up') then return null; end if;
  if coalesce(o.order_type, '') not in ('delivery', 'pickup') then return null; end if;
  if coalesce(o.subtotal, 0) <= 0 or coalesce(v_gross, 0) <= 0 then return null; end if;

  select s.owner_id, s.name into v_owner, v_shop_name from public.dd_shops s where s.id = o.shop_id;
  if v_owner is null then return null; end if;                 -- unclaimed shop
  if v_owner = o.customer_id then return null; end if;         -- owner ordering from their own shop

  a := public.dd_akc_lock_account(v_owner);
  select * into v_row from public.dd_akc_ledger where idempotency_key = v_key;
  if found then return v_row; end if;

  v_offset  := least(v_gross, a.recoverable_offset);
  v_applied := v_gross - v_offset;

  insert into public.dd_akc_ledger (
    customer_id, transaction_type, amount, balance_after, order_id,
    idempotency_key, description, metadata
  ) values (
    v_owner, 'SHOP_EARN', v_applied, a.balance + v_applied, o.id,
    v_key, 'Shop reward: order ' || coalesce(o.short_code, left(o.id::text, 8)) || coalesce(' at ' || v_shop_name, ''),
    jsonb_build_object('gross', v_gross, 'offset_recovered', v_offset, 'shop_id', o.shop_id)
  ) returning * into v_row;

  update public.dd_akc_accounts
     set balance            = balance + v_applied,
         lifetime_earned    = lifetime_earned + v_applied,
         recoverable_offset = recoverable_offset - v_offset,
         updated_at         = now()
   where customer_id = v_owner;

  return v_row;
end;
$$;

-- ─────────────────────────────────────────────────────────────────────────
-- SHOP_REVERSAL — take the whole shop reward back, once
-- ─────────────────────────────────────────────────────────────────────────
-- If the owner already spent it, the part the balance cannot cover is
-- recovered from future earnings (recoverable_offset), never a negative balance.
create or replace function public.dd_akc_shop_claw(p_order_id uuid)
returns public.dd_akc_ledger
language plpgsql security definer set search_path = public as $$
declare
  e public.dd_akc_ledger;
  a public.dd_akc_accounts;
  v_key text := 'shop_reversal:' || p_order_id::text;
  v_row public.dd_akc_ledger;
  v_claw bigint;
  v_from_balance bigint;
  v_to_offset bigint;
begin
  select * into v_row from public.dd_akc_ledger where idempotency_key = v_key;
  if found then return v_row; end if;
  select * into e from public.dd_akc_ledger where idempotency_key = 'shop_earn:' || p_order_id::text;
  if not found then return null; end if;

  a := public.dd_akc_lock_account(e.customer_id);
  select * into v_row from public.dd_akc_ledger where idempotency_key = v_key;
  if found then return v_row; end if;

  v_claw         := coalesce((e.metadata->>'gross')::bigint, e.amount);
  v_from_balance := least(v_claw, a.balance);
  v_to_offset    := v_claw - v_from_balance;

  insert into public.dd_akc_ledger (
    customer_id, transaction_type, amount, balance_after, order_id,
    idempotency_key, description, metadata
  ) values (
    e.customer_id, 'SHOP_REVERSAL', -v_from_balance, a.balance - v_from_balance, p_order_id,
    v_key, 'Shop reward reversed: order cancelled or refunded',
    jsonb_build_object('clawback', v_claw, 'to_offset', v_to_offset)
  ) returning * into v_row;

  update public.dd_akc_accounts
     set balance            = balance - v_from_balance,
         recoverable_offset = recoverable_offset + v_to_offset,
         updated_at         = now()
   where customer_id = e.customer_id;

  return v_row;
end;
$$;

-- ─────────────────────────────────────────────────────────────────────────
-- The order trigger, now with the shop reward. The shop part runs in its own
-- block, so a problem there never undoes the customer's reward (and neither
-- ever blocks the order itself).
-- ─────────────────────────────────────────────────────────────────────────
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

  begin
    if new.status = 'cancelled' then
      perform public.dd_akc_shop_claw(new.id);
    elsif tg_op = 'UPDATE' and coalesce(new.refund_amount, 0) > coalesce(old.refund_amount, 0)
          and new.refund_amount >= coalesce(new.total, 0) then
      perform public.dd_akc_shop_claw(new.id);
    elsif new.status in ('delivered', 'picked_up') then
      perform public.dd_akc_shop_earn(new.id);
    end if;
  exception when others then
    raise warning 'AKC shop reward failed for order %: %', new.id, sqlerrm;
  end;
  return null;
end;
$$;

-- ─────────────────────────────────────────────────────────────────────────
-- Withdrawals: shop rewards count with converted/bonus AKC — never withdrawable
-- ─────────────────────────────────────────────────────────────────────────
create or replace function public.dd_akc_withdrawable(p_customer uuid)
returns bigint
language plpgsql stable security definer set search_path = public as $$
declare
  s public.dd_akc_settings;
  v_balance bigint;
  v_recent bigint;
  v_grants bigint;
  v_shop bigint;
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

  select greatest(0, coalesce(sum(amount), 0)) into v_shop
    from public.dd_akc_ledger
   where customer_id = p_customer and transaction_type in ('SHOP_EARN', 'SHOP_REVERSAL');

  select coalesce(-sum(amount), 0) into v_spent
    from public.dd_akc_ledger
   where customer_id = p_customer and transaction_type in ('REDEEM', 'REDEEM_RESTORE');

  return greatest(0, v_balance - v_recent - greatest(0, v_grants + v_shop - v_spent));
end;
$$;

revoke all on function public.dd_akc_shop_earn(uuid)  from public, anon, authenticated;
revoke all on function public.dd_akc_shop_claw(uuid)  from public, anon, authenticated;
revoke all on function public.dd_akc_withdrawable(uuid) from public, anon, authenticated;
grant execute on function public.dd_akc_shop_earn(uuid)  to service_role;
grant execute on function public.dd_akc_shop_claw(uuid)  to service_role;
grant execute on function public.dd_akc_withdrawable(uuid) to service_role;

commit;
