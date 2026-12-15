-- ============================================================
-- Re-enable RLS on dd_discounts (Supabase advisor: rls_disabled_in_public,
-- 2026-12-12). With RLS off, anyone holding the public anon key could
-- read, edit or delete every shop's discount catalog.
--
-- The register reads/writes dd_discounts directly with the shop owner's
-- Supabase session (cashiers ride on the owner's session — see
-- pos-shop-staff.sql), so the policy scopes all access to the owner's
-- own shops, same as dd_menu_categories. The website never touches this
-- table; service-role routes bypass RLS anyway.
--
-- Run in Supabase SQL editor.
-- ============================================================

alter table dd_discounts enable row level security;

drop policy if exists "Shop owners can manage own discounts" on dd_discounts;
create policy "Shop owners can manage own discounts"
  on dd_discounts for all
  to authenticated
  using (
    shop_id in (
      select id from dd_shops where owner_id in (
        select id from dd_users where auth_id = auth.uid()
      )
    )
  )
  with check (
    shop_id in (
      select id from dd_shops where owner_id in (
        select id from dd_users where auth_id = auth.uid()
      )
    )
  );
