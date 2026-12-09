-- Surprise Boxes: a shop's end-of-day leftovers sold as a discounted box.
--
-- A shop posts a "drop" (price, how many, pickup window). Customers buy a box
-- on donutdash.app; each purchase is an ordinary pickup dd_orders row tagged
-- with surprise_drop_id, so receipts, the Sales page and payouts keep working.
-- DonutDash's cut is the $1-per-box service fee — box orders carry
-- commission_pct = 0, so the shop keeps the whole box price.
--
-- Everything goes through the service role (API routes); RLS is on with no
-- policies so the table is never readable or writable from the browser.

create table if not exists dd_surprise_drops (
  id            uuid primary key default gen_random_uuid(),
  shop_id       uuid not null references dd_shops(id) on delete cascade,
  price         numeric(8,2) not null check (price >= 1 and price <= 200),
  -- Optional "worth about $X" shown next to the price. Display only.
  worth         numeric(8,2) check (worth is null or worth > 0),
  quantity      int not null check (quantity between 1 and 100),
  sold          int not null default 0 check (sold >= 0),
  pickup_start  timestamptz not null,
  pickup_end    timestamptz not null,
  note          text check (note is null or char_length(note) <= 200),
  status        text not null default 'live' check (status in ('live', 'closed', 'cancelled')),
  created_by    uuid references dd_users(id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint dd_surprise_drops_window check (pickup_end > pickup_start),
  constraint dd_surprise_drops_sold_cap check (sold <= quantity)
);

create index if not exists idx_dd_surprise_drops_live
  on dd_surprise_drops(pickup_end) where status = 'live';
create index if not exists idx_dd_surprise_drops_shop
  on dd_surprise_drops(shop_id, created_at desc);

alter table dd_surprise_drops enable row level security;

alter table dd_orders
  add column if not exists surprise_drop_id uuid references dd_surprise_drops(id) on delete set null;
create index if not exists idx_dd_orders_surprise_drop
  on dd_orders(surprise_drop_id) where surprise_drop_id is not null;

-- Reserve boxes atomically: two buyers can never both get the last one.
-- Returns true if the boxes were reserved.
create or replace function reserve_surprise_boxes(p_drop uuid, p_qty int)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  n int;
begin
  if p_qty is null or p_qty < 1 then
    return false;
  end if;
  update dd_surprise_drops
     set sold = sold + p_qty, updated_at = now()
   where id = p_drop
     and status = 'live'
     and pickup_end > now()
     and sold + p_qty <= quantity;
  get diagnostics n = row_count;
  return n = 1;
end;
$$;

-- Give boxes back after a declined card or a refunded order.
create or replace function release_surprise_boxes(p_drop uuid, p_qty int)
returns void
language sql
security definer
set search_path = public
as $$
  update dd_surprise_drops
     set sold = greatest(sold - greatest(p_qty, 0), 0), updated_at = now()
   where id = p_drop;
$$;

revoke all on function reserve_surprise_boxes(uuid, int) from public, anon, authenticated;
revoke all on function release_surprise_boxes(uuid, int) from public, anon, authenticated;
grant execute on function reserve_surprise_boxes(uuid, int) to service_role;
grant execute on function release_surprise_boxes(uuid, int) to service_role;
