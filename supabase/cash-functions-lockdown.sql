-- ============================================================
-- Supabase advisor: anon_/authenticated_security_definer_function_executable
-- (2026-12-15).
--
-- The DonutDash Cash functions (earn, redeem, reverse_refund, wallet_for,
-- report, settlement_prepare, ...) are SECURITY DEFINER with no caller
-- check inside, and were executable by anon and authenticated — anyone
-- with the public key could mint or drain store credit via PostgREST.
--
-- Every caller is a service-role API route (app/api/pos/*,
-- app/api/admin/cash-settlement), so they become service_role only.
-- Trigger functions don't need EXECUTE, so triggers keep working.
--
-- Run in Supabase SQL editor.
-- ============================================================

do $$
declare
  f record;
begin
  for f in
    select p.oid::regprocedure as sig
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname like 'dd\_cash\_%'
  loop
    execute format('revoke execute on function %s from public, anon, authenticated', f.sig);
    execute format('grant execute on function %s to service_role', f.sig);
  end loop;
end $$;

-- Should return 0 rows.
select p.oid::regprocedure as still_public
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.proname like 'dd\_cash\_%'
  and (has_function_privilege('anon', p.oid, 'EXECUTE')
    or has_function_privilege('authenticated', p.oid, 'EXECUTE'));
