-- ============================================================
-- Supabase advisor: security_definer_view (2026-12-15).
--
-- These views ran as their owner, so they skipped RLS on the tables
-- underneath — anyone with the public anon key could read them
-- (dd_cash_platform_liability and dd_pos_unrecorded_charges returned
-- rows to anon). Every reader is a service-role admin API route
-- (app/api/admin/cash-settlement, app/api/admin/unrecorded-charges),
-- which bypasses both RLS and grants, so this changes nothing for them.
--
-- Run in Supabase SQL editor.
-- ============================================================

alter view public.dd_cash_platform_liability      set (security_invoker = true);
alter view public.dd_pos_unrecorded_charges       set (security_invoker = true);
alter view public.dd_cash_wallet_drift            set (security_invoker = true);
alter view public.dd_cash_cross_store_redemptions set (security_invoker = true);
alter view public.dd_cash_settlement_net          set (security_invoker = true);

revoke all on public.dd_cash_platform_liability      from anon, authenticated;
revoke all on public.dd_pos_unrecorded_charges       from anon, authenticated;
revoke all on public.dd_cash_wallet_drift            from anon, authenticated;
revoke all on public.dd_cash_cross_store_redemptions from anon, authenticated;
revoke all on public.dd_cash_settlement_net          from anon, authenticated;
