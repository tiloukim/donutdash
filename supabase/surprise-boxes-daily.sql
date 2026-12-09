-- Surprise Boxes, posted automatically every day.
--
-- One row per shop holding its standing drop: how many boxes, price, pickup
-- window (shop-local wall-clock times). While enabled, /api/cron/surprise-boxes
-- keeps the shop's next pickup window on sale: today's until it ends, then
-- tomorrow's. The owner can still change the number of boxes or stop selling
-- on any single day; that day is never re-posted. Service role only.

create table if not exists dd_surprise_settings (
  shop_id         uuid primary key references dd_shops(id) on delete cascade,
  enabled         boolean not null default true,
  daily_quantity  int not null default 2 check (daily_quantity between 1 and 100),
  price           numeric(8,2) not null check (price >= 1 and price <= 200),
  worth           numeric(8,2) check (worth is null or worth > 0),
  start_time      time not null,
  end_time        time not null,
  note            text check (note is null or char_length(note) <= 200),
  updated_at      timestamptz not null default now(),
  constraint dd_surprise_settings_window check (end_time > start_time)
);

alter table dd_surprise_settings enable row level security;
