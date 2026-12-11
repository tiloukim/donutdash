-- Automated marketing: consent, opt-outs, per-shop campaign switches, and a
-- log of every marketing message sent.
--
-- Consent is kept apart from the order-notification consent on purpose: the
-- signup box that says "SMS notifications about my orders" does not cover
-- promotions (TCPA), so marketing texts need their own, separately recorded
-- opt-in — with when, where and the exact wording shown, as proof.
-- Service role only (RLS on, no policies).

create table if not exists dd_marketing_consents (
  user_id                 uuid primary key references dd_users(id) on delete cascade,
  sms_marketing           boolean not null default false,
  sms_marketing_at        timestamptz,
  sms_marketing_source    text,          -- 'signup' | 'checkout' | 'profile'
  sms_marketing_wording   text,          -- the exact checkbox text the customer agreed to
  email_marketing_opt_out boolean not null default false,
  email_opt_out_at        timestamptz,
  updated_at              timestamptz not null default now()
);
alter table dd_marketing_consents enable row level security;

-- A STOP reply, by phone number: it may not match any account, and it must
-- block every marketing text to that number regardless.
create table if not exists dd_sms_opt_outs (
  phone          text primary key,       -- E.164
  opted_out_at   timestamptz not null default now()
);
alter table dd_sms_opt_outs enable row level security;

create table if not exists dd_marketing_settings (
  shop_id           uuid primary key references dd_shops(id) on delete cascade,
  winback           boolean not null default true,
  thank_you         boolean not null default true,
  surprise_alerts   boolean not null default true,
  updated_at        timestamptz not null default now()
);
alter table dd_marketing_settings enable row level security;

create table if not exists dd_marketing_sends (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references dd_users(id) on delete cascade,
  shop_id     uuid not null references dd_shops(id) on delete cascade,
  campaign    text not null check (campaign in ('winback', 'thank_you', 'surprise_alert')),
  channel     text not null check (channel in ('email', 'sms')),
  ref_id      uuid,                      -- the order or Surprise Box drop it was about
  sent_at     timestamptz not null default now()
);
alter table dd_marketing_sends enable row level security;
create index if not exists idx_dd_marketing_sends_user on dd_marketing_sends(user_id, campaign, sent_at desc);
create index if not exists idx_dd_marketing_sends_shop on dd_marketing_sends(shop_id, sent_at desc);
-- One thank-you per customer per shop, one alert per customer per drop.
create unique index if not exists uq_dd_marketing_thank_you
  on dd_marketing_sends(user_id, shop_id, channel) where campaign = 'thank_you';
create unique index if not exists uq_dd_marketing_surprise
  on dd_marketing_sends(user_id, ref_id, channel) where campaign = 'surprise_alert';
