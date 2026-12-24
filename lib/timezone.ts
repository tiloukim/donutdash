// Map a US state abbreviation to its IANA timezone. Order timestamps are stored
// in UTC; receipts/emails must render in the SHOP's local time or they look
// hours off (e.g. an 8:04pm CT order shows as 1:04am UTC). The platform is
// Texas-based, so a missing/unknown state defaults to Central. States that span
// two zones use their majority zone — fine at shop-receipt granularity.
const STATE_TZ: Record<string, string> = {
  // Eastern
  CT: 'America/New_York', DE: 'America/New_York', FL: 'America/New_York', GA: 'America/New_York',
  IN: 'America/New_York', KY: 'America/New_York', ME: 'America/New_York', MD: 'America/New_York',
  MA: 'America/New_York', MI: 'America/New_York', NH: 'America/New_York', NJ: 'America/New_York',
  NY: 'America/New_York', NC: 'America/New_York', OH: 'America/New_York', PA: 'America/New_York',
  RI: 'America/New_York', SC: 'America/New_York', VT: 'America/New_York', VA: 'America/New_York',
  WV: 'America/New_York', DC: 'America/New_York',
  // Central
  AL: 'America/Chicago', AR: 'America/Chicago', IL: 'America/Chicago', IA: 'America/Chicago',
  KS: 'America/Chicago', LA: 'America/Chicago', MN: 'America/Chicago', MS: 'America/Chicago',
  MO: 'America/Chicago', NE: 'America/Chicago', ND: 'America/Chicago', OK: 'America/Chicago',
  SD: 'America/Chicago', TN: 'America/Chicago', TX: 'America/Chicago', WI: 'America/Chicago',
  // Mountain
  AZ: 'America/Phoenix', CO: 'America/Denver', ID: 'America/Denver', MT: 'America/Denver',
  NM: 'America/Denver', UT: 'America/Denver', WY: 'America/Denver',
  // Pacific
  CA: 'America/Los_Angeles', NV: 'America/Los_Angeles', OR: 'America/Los_Angeles', WA: 'America/Los_Angeles',
  // Other
  AK: 'America/Anchorage', HI: 'Pacific/Honolulu',
}

export const DEFAULT_TIMEZONE = 'America/Chicago'

export function timeZoneForState(state?: string | null): string {
  if (!state) return DEFAULT_TIMEZONE
  return STATE_TZ[state.trim().toUpperCase()] || DEFAULT_TIMEZONE
}

// ---- Calendar math in a shop's own timezone ----------------------------
// Servers run in UTC. `new Date().setHours(0)` / `getMonth()` / a bare
// `'2026-12-31T23:59:59'` there mean UTC, which for a Central shop puts
// every sale after ~6pm on the NEXT day (and New Year's Eve evening into
// next year). Reports must bucket by the shop's local calendar instead.

/** Local calendar fields of an instant in `tz`. weekday: 0 = Sunday. */
const FORMATTERS = new Map<string, Intl.DateTimeFormat>()
function formatterFor(tz: string) {
  let f = FORMATTERS.get(tz)
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hourCycle: 'h23', weekday: 'short',
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
    })
    FORMATTERS.set(tz, f)
  }
  return f
}

export function zonedParts(at: Date | string, tz: string = DEFAULT_TIMEZONE) {
  const d = typeof at === 'string' ? new Date(at) : at
  const p = formatterFor(tz).formatToParts(d)
  const get = (t: string) => p.find(x => x.type === t)?.value ?? ''
  const year = Number(get('year')), month = Number(get('month')), day = Number(get('day'))
  return {
    year, month, day, // month is 1-12
    hour: Number(get('hour')), minute: Number(get('minute')), second: Number(get('second')),
    weekday: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(get('weekday')),
    ymd: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
  }
}

/** The UTC instant of local midnight starting y-m-d (month 1-12; overflow
 *  such as month 13 or day 0 rolls over like Date.UTC) in `tz`. DST-safe. */
export function zonedMidnightUtc(y: number, m: number, d: number, tz: string = DEFAULT_TIMEZONE): Date {
  const guess = Date.UTC(y, m - 1, d)
  // Offset of tz at an instant = (its wall clock read as UTC) - instant.
  const offsetAt = (ms: number) => {
    const z = zonedParts(new Date(ms), tz)
    return Date.UTC(z.year, z.month - 1, z.day, z.hour, z.minute, z.second) - ms
  }
  let t = guess - offsetAt(guess)
  t = guess - offsetAt(t) // second pass settles DST-change days
  return new Date(t)
}

/** [start, end) of a local calendar year, as ISO strings for .gte/.lt. */
export function zonedYearRange(year: number, tz: string = DEFAULT_TIMEZONE) {
  return { start: zonedMidnightUtc(year, 1, 1, tz).toISOString(), end: zonedMidnightUtc(year + 1, 1, 1, tz).toISOString() }
}
