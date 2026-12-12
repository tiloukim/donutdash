'use client'

import { useCallback, useEffect, useRef, useState, useMemo } from 'react'

// POS fleet presence. Each register (Elo / tablet) heartbeats
// /api/pos/heartbeat every ~45s; a device is "online" if seen within 2 min
// (the server stamps the flag). This view groups devices by shop so you can
// see, at a glance, which registers are up and which card terminal each is
// bound to — e.g. "is the main Elo online / holding the P8?".

interface Device {
  shop_id: string
  device_id: string
  register_label: string | null
  platform: string | null
  app_version: string | null
  ota_update_id: string | null
  updates_enabled: boolean | null
  updates_embedded_launch: boolean | null
  updates_channel: string | null
  updates_runtime_version: string | null
  updates_last_check: string | null
  /** JSON from the register: last automatic APK update attempt. */
  auto_update_status?: string | null
  updates_last_check_at: string | null
  device_model: string | null
  android_release: string | null
  android_sdk: number | null
  ram_total_mb: number | null
  ram_available_mb: number | null
  storage_total_mb: number | null
  storage_free_mb: number | null
  screen_px: string | null
  screen_inches: number | null
  card_terminal_tpn: string | null
  card_terminal_model: string | null
  card_terminal_connected: boolean | null
  card_terminal_checked_at: string | null
  last_ip: string | null
  last_seen_at: string
  online: boolean
  shop: { name: string | null; address: string | null; city: string | null; state: string | null; zip: string | null } | null
}

// 'p8' → 'Dejavoo P8', 'p18' → 'Dejavoo P18', etc. Falls back to the raw key.
function terminalModelLabel(key: string | null): string | null {
  if (!key) return null
  return /^[pz]\d/i.test(key) ? `Dejavoo ${key.toUpperCase()}` : key
}

// "7205 South Broadway Ave, Tyler, TX 75703" from the parts that exist.
function shopAddress(s: Device['shop']): string | null {
  if (!s) return null
  const line = [s.address, [s.city, s.state].filter(Boolean).join(', '), s.zip].filter(Boolean).join(', ')
  return line || null
}

const REFRESH_MS = 20_000

// "updated to 175 overnight" / "waiting for someone to tap Install (175)" —
// why a register is or isn't on the newest build.
function autoUpdateLine(raw: string | null | undefined): { text: string; tone: 'ok' | 'warn' | 'bad' } | null {
  if (!raw) return null
  try {
    const a = JSON.parse(raw) as { at: string; trigger: string; to: number | null; result: string; detail?: string }
    const when = new Date(a.at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
    const how = a.trigger === 'push' ? 'pushed' : 'nightly'
    switch (a.result) {
      case 'installed': return { text: `auto-update: installed ${a.to} (${how}, ${when})`, tone: 'ok' }
      case 'up_to_date': return { text: `auto-update: up to date (${how} check ${when})`, tone: 'ok' }
      case 'installing': return { text: `auto-update: installing ${a.to} (${how}, ${when})`, tone: 'warn' }
      case 'waiting_for_tap': return { text: `auto-update: waiting for someone to tap Install on the register (${a.to}, ${when})`, tone: 'warn' }
      case 'blocked': return { text: `auto-update BLOCKED: ${a.detail ?? 'install permission off'} — Settings → Apps → DonutDash POS → Install unknown apps (${when})`, tone: 'bad' }
      case 'check_failed': return { text: `auto-update: couldn't reach the release server (${when})`, tone: 'warn' }
      default: return { text: `auto-update FAILED: ${a.detail ?? a.result} (${when})`, tone: 'bad' }
    }
  } catch {
    return null
  }
}

function timeAgo(iso: string): string {
  const s = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000))
  if (s < 60) return `${s}s ago`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m ago`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h}h ago`
  return `${Math.floor(h / 24)}d ago`
}

function shortId(id: string): string {
  return id.replace(/-/g, '').slice(0, 8)
}

const pill: React.CSSProperties = { padding: '1px 7px', borderRadius: 999, fontSize: 11, fontWeight: 700 }

// Live reachability of the card terminal this register is bound to. The app
// probes SPIn every few minutes; null means it hasn't reported one yet.
function TerminalBadge({ device }: { device: Device }) {
  const connected = device.card_terminal_connected
  const age = device.card_terminal_checked_at ? ` · ${timeAgo(device.card_terminal_checked_at)}` : ''
  if (connected === null || connected === undefined) {
    return <span style={{ ...pill, background: '#F3F4F6', color: '#6B7280' }}>not checked</span>
  }
  return connected ? (
    <span style={{ ...pill, background: '#D1FAE5', color: '#065F46' }}>terminal online{age}</span>
  ) : (
    <span style={{ ...pill, background: '#FEE2E2', color: '#991B1B' }}>terminal unreachable{age}</span>
  )
}

export default function AdminDevices() {
  const [devices, setDevices] = useState<Device[]>([])

  // Newest bundle any register has reported, by last_seen_at. Registers on a
  // different one are running stale JS — the state that let a fixed-and-shipped
  // bug keep firing from the shop floor with nothing to show for it.
  const newestBundle = useMemo(() => {
    const seen = devices
      .filter((d) => d.ota_update_id)
      .sort((a, b) => (b.last_seen_at || '').localeCompare(a.last_seen_at || ''))
    return seen[0]?.ota_update_id ?? null
  }, [devices])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState('')
  // Default to online-only — a stale/retired register offline for hours is
  // just noise. Owners can flip this on to check "is a register down?".
  const [showOffline, setShowOffline] = useState(false)
  const timer = useRef<ReturnType<typeof setInterval> | null>(null)

  const load = useCallback(async () => {
    setRefreshing(true)
    try {
      const res = await fetch('/api/pos/heartbeat')
      if (!res.ok) throw new Error((await res.text()) || `Failed (${res.status})`)
      const data = (await res.json()) as { devices: Device[] }
      setDevices(data.devices ?? [])
      setError('')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load devices')
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }, [])

  useEffect(() => {
    void load()
    timer.current = setInterval(() => void load(), REFRESH_MS)
    return () => {
      if (timer.current) clearInterval(timer.current)
    }
  }, [load])

  // Online-only by default; the toggle reveals offline registers too.
  const visible = showOffline ? devices : devices.filter((d) => d.online)

  // Group by shop, shops with any online device first.
  const byShop = new Map<string, Device[]>()
  for (const d of visible) {
    const name = d.shop?.name ?? 'Unknown shop'
    if (!byShop.has(name)) byShop.set(name, [])
    byShop.get(name)!.push(d)
  }
  const shops = [...byShop.entries()].sort((a, b) => {
    const aOnline = a[1].some((d) => d.online) ? 0 : 1
    const bOnline = b[1].some((d) => d.online) ? 0 : 1
    return aOnline - bOnline || a[0].localeCompare(b[0])
  })

  const onlineCount = devices.filter((d) => d.online).length

  // Queue a reboot for a device. It picks the command up on its next
  // heartbeat (~45s) and reboots — Device Owner (kiosk) devices only.
  async function reboot(d: Device) {
    const who = d.register_label || `Register ${shortId(d.device_id)}`
    if (!confirm(`Reboot ${who}? It will go down for ~30–60s and pick this up within a minute.`)) return
    try {
      const res = await fetch('/api/pos/device-command', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ shop_id: d.shop_id, device_id: d.device_id, command: 'reboot' }),
      })
      if (!res.ok) throw new Error((await res.text()) || `Failed (${res.status})`)
      alert(`Reboot queued for ${who} — it'll restart within ~1 min.`)
    } catch (e) {
      alert(`Couldn't queue reboot: ${e instanceof Error ? e.message : 'error'}`)
    }
  }

  // Push the newest released build. The register picks the command up on its
  // next heartbeat (~45s) and installs as soon as its cart is empty; it then
  // restarts, signing the cashier out. Registers also update nightly by
  // themselves (00:00–04:00), so this is for "now", not "eventually".
  async function queueUpdate(targets: Device[]): Promise<number> {
    let ok = 0
    for (const d of targets) {
      try {
        const res = await fetch('/api/pos/device-command', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ shop_id: d.shop_id, device_id: d.device_id, command: 'update' }),
        })
        if (res.ok) ok += 1
      } catch { /* counted as a failure below */ }
    }
    return ok
  }

  async function update(d: Device) {
    const who = d.register_label || `Register ${shortId(d.device_id)}`
    if (!confirm(`Update ${who} to the newest released build? It installs within ~1 min (after any sale in progress) and restarts, signing the cashier out.`)) return
    const ok = await queueUpdate([d])
    alert(ok ? `Update queued for ${who}.` : `Couldn't queue the update for ${who}.`)
  }

  async function updateAll() {
    const targets = devices.filter((d) => d.online)
    if (targets.length === 0) { alert('No registers are online right now.'); return }
    if (!confirm(`Update all ${targets.length} online register(s) to the newest released build? Each installs within ~1 min (after any sale in progress) and restarts, signing its cashier out.`)) return
    const ok = await queueUpdate(targets)
    alert(`Update queued for ${ok} of ${targets.length} register(s).` + (ok < targets.length ? ' Some failed — try those individually.' : ''))
  }

  return (
    <div style={{ maxWidth: 900, margin: '0 auto', padding: '8px 0 48px' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 20 }}>
        <div>
          <h1 style={{ fontSize: 24, fontWeight: 800, margin: 0, color: '#111827' }}>POS Devices</h1>
          <div style={{ fontSize: 13, color: '#6B7280', marginTop: 4 }}>
            {loading ? 'Loading…' : `${onlineCount} online · ${devices.length} total`}
            {refreshing && !loading ? ' · refreshing…' : ''}
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <button
            onClick={() => void updateAll()}
            title="Install the newest released build on every online register"
            style={{
              background: '#FF1493', color: '#fff', border: 'none', borderRadius: 8,
              padding: '7px 14px', fontSize: 13, fontWeight: 700, cursor: 'pointer',
            }}
          >
            Update all
          </button>
          <button
            onClick={() => setShowOffline((v) => !v)}
            style={{
              background: showOffline ? '#111827' : '#fff',
              color: showOffline ? '#fff' : '#374151',
              border: '1px solid #D1D5DB', borderRadius: 8,
              padding: '8px 16px', fontSize: 13, fontWeight: 600, cursor: 'pointer',
            }}
          >
            {showOffline ? 'Showing all' : 'Online only'}
          </button>
          <button
            onClick={() => void load()}
            style={{
              background: '#111827', color: '#fff', border: 'none', borderRadius: 8,
              padding: '8px 16px', fontSize: 13, fontWeight: 600, cursor: 'pointer',
            }}
          >
            Refresh
          </button>
        </div>
      </div>

      {error ? (
        <div style={{ background: '#FEE2E2', color: '#991B1B', borderRadius: 10, padding: 14, fontSize: 14, marginBottom: 16 }}>
          {error}
        </div>
      ) : null}

      {!loading && visible.length === 0 && !error ? (
        <div style={{ background: '#fff', borderRadius: 12, border: '1px solid #E5E7EB', padding: 32, textAlign: 'center', color: '#6B7280' }}>
          {devices.length === 0
            ? 'No POS devices have checked in yet. A register appears here after it signs in and sends its first heartbeat.'
            : `No registers are online right now. ${devices.length} offline — tap “Showing all” to see them.`}
        </div>
      ) : null}

      {shops.map(([shopName, list]) => (
        <div key={shopName} style={{ marginBottom: 24 }}>
          <div style={{ marginBottom: 8 }}>
            <div style={{ fontSize: 12, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.5, color: '#6B7280' }}>
              {shopName}
            </div>
            {shopAddress(list[0]?.shop) ? (
              <div style={{ fontSize: 12, color: '#9CA3AF', marginTop: 2 }}>{shopAddress(list[0].shop)}</div>
            ) : null}
          </div>
          <div style={{ background: '#fff', borderRadius: 12, border: '1px solid #E5E7EB', overflow: 'hidden' }}>
            {list.map((d, i) => (
              <div
                key={d.device_id}
                style={{
                  display: 'flex', alignItems: 'center', gap: 14, padding: '14px 16px',
                  borderTop: i === 0 ? 'none' : '1px solid #F3F4F6',
                }}
              >
                <span
                  title={d.online ? 'Online' : 'Offline'}
                  style={{
                    width: 10, height: 10, borderRadius: 999, flexShrink: 0,
                    background: d.online ? '#10B981' : '#D1D5DB',
                    boxShadow: d.online ? '0 0 0 3px rgba(16,185,129,0.15)' : 'none',
                  }}
                />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 15, fontWeight: 700, color: '#111827' }}>
                    {d.register_label || `Register ${shortId(d.device_id)}`}
                  </div>
                  <div style={{ fontSize: 12, color: '#6B7280', marginTop: 2, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    {d.device_model ? (
                      <>
                        <span style={{ fontWeight: 600, color: '#374151' }}>{d.device_model}</span>
                        <span style={{ color: '#D1D5DB' }}>·</span>
                      </>
                    ) : null}
                    {/* Hardware inventory, when the register has reported it.
                        An older APK sends nothing and this stays absent
                        rather than showing a row of dashes. */}
                    {d.android_release || d.ram_total_mb || d.storage_total_mb ? (
                      <>
                        <span>
                          {[
                            d.android_release ? `Android ${d.android_release}` : null,
                            d.ram_total_mb ? `${(d.ram_total_mb / 1024).toFixed(1)} GB RAM` : null,
                            // Free space leads, because it is the number that
                            // predicts a register failing; capacity is context.
                            d.storage_free_mb && d.storage_total_mb
                              ? `${(d.storage_free_mb / 1024).toFixed(1)} of ${(d.storage_total_mb / 1024).toFixed(0)} GB free`
                              : null,
                            d.screen_px
                              ? `${d.screen_px}${d.screen_inches ? ` (${d.screen_inches}")` : ''}`
                              : null,
                          ].filter(Boolean).join(' · ')}
                        </span>
                        <span style={{ color: '#D1D5DB' }}>·</span>
                      </>
                    ) : null}
                    {d.card_terminal_tpn ? (
                      <>
                        <span>
                          {terminalModelLabel(d.card_terminal_model) ? `${terminalModelLabel(d.card_terminal_model)} · ` : ''}
                          Terminal {d.card_terminal_tpn}
                        </span>
                        <TerminalBadge device={d} />
                      </>
                    ) : (
                      <span>No card terminal</span>
                    )}
                    <span style={{ color: '#D1D5DB' }}>·</span>
                    {d.app_version ? <span>v{d.app_version}</span> : null}
                    {d.platform ? <span>{d.platform}</span> : null}
                    {/* app_version is the native version and is the same on every
                        OTA, so it can't reveal a register stuck on old JS. The
                        bundle id can — and a register disagreeing with the newest
                        bundle any device has reported is the thing worth seeing. */}
                    <span style={{ color: '#D1D5DB' }}>·</span>
                    {d.ota_update_id ? (
                      <span
                        style={{
                          fontVariantNumeric: 'tabular-nums',
                          fontWeight: d.ota_update_id === newestBundle ? 400 : 700,
                          color: d.ota_update_id === newestBundle ? undefined : '#B45309',
                        }}
                        title={d.ota_update_id}
                      >
                        bundle {d.ota_update_id.slice(0, 8)}
                        {newestBundle && d.ota_update_id !== newestBundle ? ' — stale' : ''}
                      </span>
                    ) : (
                      /* "no OTA applied" is true for three unrelated reasons
                         and each needs a different fix. Say which one. */
                      <span style={{ color: '#B45309', fontWeight: 700 }}>
                        {d.updates_enabled === false
                          ? 'built-in — updates disabled in this build'
                          : d.updates_last_check === 'downloaded'
                            ? 'built-in — update downloaded, restart to apply'
                            : d.updates_embedded_launch
                              ? 'built-in — rolled back to embedded'
                              : 'built-in — no OTA applied'}
                      </span>
                    )}
                    {d.updates_channel || d.updates_runtime_version ? (
                      <>
                        <span style={{ color: '#D1D5DB' }}>·</span>
                        <span title="Channel and runtime the device asks EAS for — a mismatch with the published update is why nothing is ever offered">
                          {d.updates_channel ?? '?'}/{d.updates_runtime_version ?? '?'}
                        </span>
                      </>
                    ) : null}
                    {d.updates_last_check ? (
                      <>
                        <span style={{ color: '#D1D5DB' }}>·</span>
                        <span style={{ color: d.updates_last_check === 'error' ? '#DC2626' : undefined }}>
                          check: {d.updates_last_check}
                        </span>
                      </>
                    ) : null}
                    {d.last_ip ? (
                      <>
                        <span style={{ color: '#D1D5DB' }}>·</span>
                        <span style={{ fontVariantNumeric: 'tabular-nums' }}>IP {d.last_ip}</span>
                      </>
                    ) : null}
                  </div>
                  {(() => {
                    const u = autoUpdateLine(d.auto_update_status)
                    return u ? (
                      <div style={{
                        fontSize: 12, marginTop: 4, fontWeight: u.tone === 'ok' ? 400 : 700,
                        color: u.tone === 'ok' ? '#059669' : u.tone === 'warn' ? '#B45309' : '#DC2626',
                      }}>
                        {u.text}
                      </div>
                    ) : null
                  })()}
                </div>
                <div style={{ textAlign: 'right', flexShrink: 0 }}>
                  <div style={{ fontSize: 13, fontWeight: 700, color: d.online ? '#059669' : '#9CA3AF' }}>
                    {d.online ? 'Online' : 'Offline'}
                  </div>
                  <div style={{ fontSize: 11, color: '#9CA3AF', marginTop: 2 }}>
                    seen {timeAgo(d.last_seen_at)}
                  </div>
                  <button
                    onClick={() => void update(d)}
                    title="Install the newest released build within ~1 min"
                    style={{
                      marginTop: 8, marginRight: 6, background: '#fff', color: '#BE185D', border: '1px solid #F9A8D4',
                      borderRadius: 8, padding: '4px 12px', fontSize: 12, fontWeight: 600, cursor: 'pointer',
                    }}
                  >
                    Update
                  </button>
                  <button
                    onClick={() => void reboot(d)}
                    title="Queue a reboot — Device Owner (kiosk) devices only"
                    style={{
                      marginTop: 8, background: '#fff', color: '#B91C1C', border: '1px solid #FCA5A5',
                      borderRadius: 8, padding: '4px 12px', fontSize: 12, fontWeight: 600, cursor: 'pointer',
                    }}
                  >
                    Reboot
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  )
}
