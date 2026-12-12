import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'

// POST /api/pos/heartbeat            → a POS device reports it's alive
// GET  /api/pos/heartbeat?shop_id=…  → list a shop's devices + online state
//
// Lightweight presence tracking for the POS fleet. Each install (Elo /
// tablet) POSTs every ~45s while open; we stamp last_seen_at. A device is
// "online" if seen within ONLINE_THRESHOLD. Rows are keyed on
// (shop_id, device_id) to match dd_shop_terminal_credentials — one row per
// physical register. Same shop-scoped auth model as terminal-credentials.

// A device seen within this window counts as online. Two missed 45s
// heartbeats (plus slack) — long enough to ride out a brief WiFi blip,
// short enough that a powered-off Elo drops offline within ~2 min.
const ONLINE_THRESHOLD_MS = 2 * 60 * 1000

async function authorizeForShop(shopId: string) {
  const auth = await createClient()
  const { data: { user }, error } = await auth.auth.getUser()
  if (error || !user) return { error: 'Unauthorized', status: 401 as const }
  const svc = createServiceClient()

  const { data: caller } = await svc
    .from('dd_users')
    .select('id, role')
    .eq('auth_id', user.id)
    .single()
  if (!caller) return { error: 'No DonutDash profile', status: 403 as const }

  if (caller.role !== 'admin' && caller.role !== 'general_manager' && caller.role !== 'field_manager') {
    // Shop owner — verify they own this specific shop. Any other role
    // (driver, customer) is rejected.
    const { data: shop } = await svc
      .from('dd_shops')
      .select('id')
      .eq('id', shopId)
      .eq('owner_id', caller.id)
      .maybeSingle()
    if (!shop) return { error: 'You do not own this shop', status: 403 as const }
  }
  return { svc, caller }
}

interface HeartbeatBody {
  shop_id: string
  device_id: string
  register_label?: string | null
  platform?: string | null
  app_version?: string | null
  device_model?: string | null
  /** Hardware inventory, read from the OS on the device. Every field
   *  optional — the register drops any it could not read. */
  specs?: Record<string, unknown> | null
  card_terminal_tpn?: string | null
  /** Diagnostic: last SPIn response with all digits masked. Never card data.
   *  Here to work out where brand/last-4 live in the envelope. */
  last_spin_shape?: string | null
  auto_update_status?: string | null
  card_terminal_model?: string | null
  card_terminal_connected?: boolean | null
  card_terminal_checked_at?: string | null
  /** EAS Update bundle the register is running; null = embedded (no OTA yet). */
  ota_update_id?: string | null
  /** Why that id is null, which it is for three unrelated reasons. See
   *  supabase/pos-update-telemetry.sql. */
  updates_enabled?: boolean | null
  updates_embedded_launch?: boolean | null
  updates_channel?: string | null
  updates_runtime_version?: string | null
  updates_last_check?: string | null
  updates_last_check_at?: string | null
}

/**
 * Pick the inventory fields out of whatever the register sent.
 *
 * An allowlist, not a spread: this body is posted by a device every ~45
 * seconds, and copying arbitrary keys from it into a table row is how a
 * client ends up able to write columns nobody intended. Each value is also
 * coerced, so a malformed number lands as null rather than failing the whole
 * beat — presence telemetry must never be the thing that breaks.
 */
function deviceSpecColumns(specs: Record<string, unknown> | null | undefined) {
  if (!specs || typeof specs !== 'object') return {}
  const int = (v: unknown) => {
    const n = Math.round(Number(v))
    return Number.isFinite(n) ? n : null
  }
  const real = (v: unknown) => {
    const n = Number(v)
    return Number.isFinite(n) ? n : null
  }
  const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 40) : null)
  return {
    android_release: str(specs.android_release),
    android_sdk: int(specs.android_sdk),
    ram_total_mb: int(specs.ram_total_mb),
    ram_available_mb: int(specs.ram_available_mb),
    storage_total_mb: int(specs.storage_total_mb),
    storage_free_mb: int(specs.storage_free_mb),
    screen_px: str(specs.screen_px),
    screen_density: real(specs.screen_density),
    screen_inches: real(specs.screen_inches),
    specs_updated_at: new Date().toISOString(),
  }
}

export async function POST(req: NextRequest) {
  let body: HeartbeatBody
  try {
    body = (await req.json()) as HeartbeatBody
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }
  if (!body.shop_id || !body.device_id) {
    return NextResponse.json({ error: 'shop_id and device_id required' }, { status: 400 })
  }

  const a = await authorizeForShop(body.shop_id)
  if ('error' in a) return NextResponse.json({ error: a.error }, { status: a.status })

  // Public IP the beat came from — the first entry of x-forwarded-for is the
  // originating client (Vercel appends its own proxy hops after it). Shows
  // which network a register is reporting from. Best-effort; null if absent.
  const lastIp =
    req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    req.headers.get('x-real-ip') ||
    null

  // Upsert bumps last_seen_at to now on every beat; created_at only sticks
  // on the first insert (it's a column default, left out of the update set).
  const { error } = await a.svc
    .from('dd_pos_devices')
    .upsert(
      {
        shop_id: body.shop_id,
        device_id: body.device_id,
        register_label: body.register_label?.trim() || null,
        platform: body.platform?.trim() || null,
        app_version: body.app_version?.trim() || null,
        device_model: body.device_model?.trim() || null,
        // Hardware inventory. Spread in only when the register sent some, so
        // an older APK that knows nothing about specs does not blank what a
        // newer one already reported — an upsert writes every key it is
        // given, including the nulls.
        ...deviceSpecColumns(body.specs),
        card_terminal_tpn: body.card_terminal_tpn?.trim() || null,
        // Capped — this is a diagnostic, not a log store, and an oversized
        // body shouldn't be able to bloat the devices table.
        last_spin_shape: body.last_spin_shape?.slice(0, 2000) || null,
        // Only overwrite when the register sent one: an older build without
        // update reporting must not wipe the last known outcome.
        ...(body.auto_update_status ? { auto_update_status: body.auto_update_status.slice(0, 500) } : {}),
        card_terminal_model: body.card_terminal_model?.trim() || null,
        card_terminal_connected: body.card_terminal_connected ?? null,
        card_terminal_checked_at: body.card_terminal_checked_at || null,
        // app_version is the NATIVE version and is identical across OTAs, so
        // it can't distinguish a register on a stale JS bundle. This can.
        ota_update_id: body.ota_update_id?.trim() || null,
        // A null ota_update_id means "not running an OTA bundle" and nothing
        // more. These say which of the three reasons it is, so an admin can
        // tell "rebuild the APK" from "restart the register".
        updates_enabled: body.updates_enabled ?? null,
        updates_embedded_launch: body.updates_embedded_launch ?? null,
        updates_channel: body.updates_channel?.trim() || null,
        updates_runtime_version: body.updates_runtime_version?.trim() || null,
        updates_last_check: body.updates_last_check?.trim()?.slice(0, 40) || null,
        updates_last_check_at: body.updates_last_check_at || null,
        last_ip: lastIp,
        last_seen_at: new Date().toISOString(),
        // NOTE: pending_command is intentionally NOT in this set, so the
        // beat's upsert never clobbers a command an admin just queued.
      },
      { onConflict: 'shop_id,device_id' },
    )
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  // Hand back any queued one-shot command, then clear it so it fires once.
  // Read-then-clear is racy only against another admin queuing in the same
  // ~45s window (rare + harmless — worst case the command waits one beat).
  const { data: row } = await a.svc
    .from('dd_pos_devices')
    .select('pending_command')
    .eq('shop_id', body.shop_id)
    .eq('device_id', body.device_id)
    .maybeSingle()
  const command = row?.pending_command ?? null
  if (command) {
    await a.svc
      .from('dd_pos_devices')
      .update({ pending_command: null })
      .eq('shop_id', body.shop_id)
      .eq('device_id', body.device_id)
  }
  return NextResponse.json({ ok: true, command })
}

// Stamp each row with an `online` flag from its last_seen_at.
function withOnline<T extends { last_seen_at: string }>(rows: T[] | null) {
  const now = Date.now()
  return (rows ?? []).map((d) => ({
    ...d,
    online: now - new Date(d.last_seen_at).getTime() < ONLINE_THRESHOLD_MS,
  }))
}

export async function GET(req: NextRequest) {
  const shopId = req.nextUrl.searchParams.get('shop_id')

  // With shop_id → that shop's devices (owner or admin/manager).
  if (shopId) {
    const a = await authorizeForShop(shopId)
    if ('error' in a) return NextResponse.json({ error: a.error }, { status: a.status })
    const { data, error } = await a.svc
      .from('dd_pos_devices')
      .select('*')
      .eq('shop_id', shopId)
      .order('last_seen_at', { ascending: false })
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    return NextResponse.json({ devices: withOnline(data) })
  }

  // No shop_id → admin/manager fleet overview across every shop, with the
  // shop name embedded for grouping. Not available to shop owners (they must
  // scope to their own shop_id).
  const auth = await createClient()
  const { data: { user }, error: uErr } = await auth.auth.getUser()
  if (uErr || !user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const svc = createServiceClient()
  const { data: caller } = await svc
    .from('dd_users')
    .select('id, role')
    .eq('auth_id', user.id)
    .single()
  if (!caller || !['admin', 'general_manager', 'field_manager'].includes(caller.role)) {
    return NextResponse.json({ error: 'Admin only' }, { status: 403 })
  }
  const { data, error } = await svc
    .from('dd_pos_devices')
    .select('*, shop:dd_shops(name, address, city, state, zip)')
    .order('last_seen_at', { ascending: false })
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ devices: withOnline(data) })
}
