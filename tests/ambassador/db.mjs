// Test database: PGlite (Postgres compiled to WebAssembly, in-process) with
// a minimal stand-in for the DonutDash tables the ambassador migration
// touches, plus Supabase's roles and auth.uid(). The real migration file is
// loaded on top, so these tests exercise the SQL that ships.

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { PGlite } from '@electric-sql/pglite'

const here = dirname(fileURLToPath(import.meta.url))
const MIGRATIONS = ['0001_ambassador_platform.sql', '0002_ambassador_growth.sql']
  .map((f) => join(here, '../../supabase/ambassador', f))

const STUB = `
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create schema auth;
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;
grant usage on schema auth to anon, authenticated, service_role;
grant usage on schema public to anon, authenticated, service_role;
grant execute on function auth.uid() to anon, authenticated, service_role;

create table public.dd_users (
  id uuid primary key default gen_random_uuid(),
  auth_id uuid unique,
  email text not null,
  name text not null default 'User',
  phone text,
  role text not null default 'customer',
  merged_into uuid,
  referred_by uuid,
  referral_code text,
  w9_tax_id text,
  w9_submitted_at timestamptz
);
create table public.dd_referrals (
  id uuid primary key default gen_random_uuid(),
  referrer_id uuid not null,
  referee_id uuid not null
);
create table public.dd_shops (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid references public.dd_users(id),
  name text not null default 'Shop',
  is_active boolean not null default true,
  pos_enabled boolean not null default true,
  referral_code text
);
create table public.dd_platform_settings (
  key text primary key,
  value text
);
create table public.dd_shop_referrals (
  id uuid primary key default gen_random_uuid(),
  referrer_user_id uuid not null,
  referee_shop_id uuid,
  referee_user_id uuid not null
);
create table public.dd_orders (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid references public.dd_users(id),
  shop_id uuid not null references public.dd_shops(id),
  status text not null default 'pending',
  subtotal numeric(10,2) not null,
  total numeric(10,2) not null,
  promo_discount numeric(10,2) default 0,
  refund_amount numeric(10,2),
  order_type text not null default 'delivery',
  fulfillment_type text not null default 'delivery',
  short_code text,
  card_fingerprint text,
  delivery_address text,
  delivery_city text,
  created_at timestamptz not null default now()
);
grant select, insert, update, delete on all tables in schema public to service_role;
`

export async function freshDb() {
  const db = new PGlite()
  await db.exec(STUB)
  for (const m of MIGRATIONS) await db.exec(readFileSync(m, 'utf8'))
  return new TestDb(db)
}

class TestDb {
  constructor(db) { this.db = db }

  async q(sql, params = []) { return (await this.db.query(sql, params)).rows }
  async one(sql, params = []) { return (await this.q(sql, params))[0] }
  async val(sql, params = []) { const r = await this.one(sql, params); return r ? Object.values(r)[0] : undefined }

  async user({ email, phone = null, role = 'customer' } = {}) {
    const id = randomUUID()
    await this.q('insert into dd_users (id, auth_id, email, phone, role) values ($1, $2, $3, $4, $5)',
      [id, randomUUID(), email ?? `${id}@example.test`, phone, role])
    return id
  }

  async shop(ownerId, extra = {}) {
    const id = randomUUID()
    await this.q('insert into dd_shops (id, owner_id, name, is_active, pos_enabled) values ($1, $2, $3, $4, $5)',
      [id, ownerId ?? await this.user(), extra.name ?? 'Test Donuts', extra.is_active ?? true, extra.pos_enabled ?? true])
    return id
  }

  /**
   * An approved ambassador with one code, a W-9 on file and the agreement
   * accepted (turn those off with w9: false / agreement: false).
   * Returns { ambId, userId, code }.
   */
  async ambassador({ phone = null, email, status = 'approved', w9 = true, agreement = true } = {}) {
    const userId = await this.user({ phone, email })
    if (w9) await this.q(`update dd_users set w9_tax_id = '123456789', w9_submitted_at = now() where id = $1`, [userId])
    const a = await this.one(
      `insert into dd_ambassadors (user_id, name, email, phone, agreement_version, agreement_accepted_at)
       values ($1, 'Amb', $2, $3, $4, $5) returning id`,
      [userId, email ?? `${userId}@amb.test`, phone, agreement ? '2026-12-22' : null, agreement ? new Date().toISOString() : null])
    if (status !== 'pending') await this.q('select dd_amb_set_status($1, $2, null, null)', [a.id, 'approved'])
    if (status === 'suspended' || status === 'rejected') {
      await this.q(`update dd_ambassadors set status = $2 where id = $1`, [a.id, status])
    }
    const code = await this.val('select code from dd_referral_codes where ambassador_id = $1', [a.id])
    return { ambId: a.id, userId, code }
  }

  async order(customerId, shopId, { subtotal = 20, total, status = 'pending', type = 'delivery', promo = 0, card = null, address = null, city = null } = {}) {
    const r = await this.one(
      `insert into dd_orders (customer_id, shop_id, status, subtotal, total, promo_discount, order_type, fulfillment_type,
                              card_fingerprint, delivery_address, delivery_city)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) returning id`,
      [customerId, shopId, status, subtotal, total ?? subtotal + 5, promo, type, type === 'pos_walkin' ? 'pickup' : type,
       card, address, city])
    return r.id
  }

  async setStatus(orderId, status) { await this.q('update dd_orders set status = $2 where id = $1', [orderId, status]) }
  async refund(orderId, amount) { await this.q('update dd_orders set refund_amount = $2 where id = $1', [orderId, amount]) }

  async attribute(customerId, code, source = 'link') {
    return this.val('select dd_amb_attribute_customer($1, $2, $3)', [customerId, code, source])
  }

  async ledger(ambId) {
    return this.q(
      `select kind, amount_cents::int as amount, status, order_id, payout_id, reverses_id, id
         from dd_commission_ledger where ambassador_id = $1 order by created_at, kind`, [ambId])
  }

  async setting(key, value) {
    await this.q('insert into dd_platform_settings (key, value) values ($1, $2) on conflict (key) do update set value = excluded.value', [key, String(value)])
  }

  /** A completed qualifying first order from a fresh customer attributed to amb. */
  async referredOrder(amb, opts = {}) {
    const c = await this.user()
    await this.attribute(c, amb.code)
    const o = await this.order(c, opts.shop ?? await this.shop(), opts)
    await this.setStatus(o, 'delivered')
    return { customer: c, order: o }
  }

  async notifications(ambId) {
    return this.q('select kind, payload from dd_ambassador_notifications where ambassador_id = $1 order by id', [ambId])
  }

  async stats(ambId) { return this.val('select dd_amb_stats($1)', [ambId]) }

  /** Make every pending entry due now (skip the pending period). */
  async expirePending() {
    await this.q(`update dd_commission_ledger set available_at = now() - interval '1 second' where status = 'pending'`)
    await this.q('select dd_amb_release_due()')
  }

  /** Run a query as a signed-in client (role authenticated, auth.uid() = authId). */
  async asUser(authId, sql, params = []) {
    await this.db.exec('begin')
    try {
      await this.db.query(`select set_config('request.jwt.claim.sub', $1, true)`, [authId ?? ''])
      await this.db.exec(`set local role ${authId ? 'authenticated' : 'anon'}`)
      const r = await this.db.query(sql, params)
      await this.db.exec('commit')
      return { rows: r.rows }
    } catch (error) {
      await this.db.exec('rollback')
      return { error }
    }
  }

  async authIdOf(userId) { return this.val('select auth_id::text from dd_users where id = $1', [userId]) }
  async close() { await this.db.close() }
}
