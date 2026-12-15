-- ============================================================
-- Surprise-Box-only shops (2026-12-15).
--
-- A shop that joins DonutDash just to sell Surprise Boxes (from the
-- "For Donut Shops" pitch on /surprise-boxes) gets a trimmed portal menu,
-- skips the menu-building step at setup, and is left out of the customer
-- shop listings (it has no menu to order from). Flip it to false to turn
-- the shop into a full DonutDash shop.
--
-- Run in Supabase SQL editor.
-- ============================================================

alter table dd_shops add column if not exists surprise_only boolean not null default false;
