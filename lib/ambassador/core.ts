// Pure helpers for the ambassador platform: no I/O, no framework imports,
// so they run in the browser, in route handlers, and under `node --test`.

// ── Referral codes ─────────────────────────────────────────────────────────

/** Mirrors dd_amb_normalize_code in SQL: uppercase letters and digits only. */
export function normalizeCode(raw: unknown): string {
  return String(raw ?? '').replace(/[^A-Za-z0-9]/g, '').toUpperCase()
}

/** Shape of any ambassador code the database accepts (4–20 A–Z/0–9). */
export function isValidCodeFormat(code: string): boolean {
  return /^[A-Z0-9]{4,20}$/.test(code)
}

/** Existing driver (DRV…) and shop (SHOP…) codes belong to older programs. */
export function isLegacyReferralCode(code: string): boolean {
  return code.startsWith('DRV') || code.startsWith('SHOP')
}

// ── Redirect safety ────────────────────────────────────────────────────────

/**
 * A same-site path to redirect to, or the fallback. Refuses absolute URLs,
 * protocol-relative `//host`, backslash tricks and control characters, so a
 * referral link can never bounce visitors to another site.
 */
export function safeNextPath(raw: unknown, fallback = '/'): string {
  if (typeof raw !== 'string') return fallback
  const p = raw.trim()
  if (!p.startsWith('/') || p.startsWith('//') || p.includes('\\')) return fallback
  if (/[\u0000-\u001f\u007f]/.test(p)) return fallback
  if (p.length > 300) return fallback
  return p
}

/** A post-login destination, honoured only for the ambassador pages. */
export function ambassadorNextPath(raw: unknown): string | null {
  const p = safeNextPath(raw, '')
  return p === '/ambassador' || /^\/ambassador[/?#]/.test(p) ? p : null
}

// ── Money (integer cents) ──────────────────────────────────────────────────

export function formatCents(cents: number | string | null | undefined): string {
  const n = Math.round(Number(cents ?? 0))
  const sign = n < 0 ? '-' : ''
  const abs = Math.abs(n)
  const dollars = Math.floor(abs / 100).toLocaleString('en-US')
  return `${sign}$${dollars}.${String(abs % 100).padStart(2, '0')}`
}

/**
 * Parse an admin-typed dollar amount ("3", "3.5", "$1,250.00") into cents
 * without floating-point drift. Returns null for anything else.
 */
export function parseDollarsToCents(raw: unknown): number | null {
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw < 0) return null
    return Math.round(raw * 100)
  }
  const s = String(raw ?? '').trim().replace(/^\$/, '').replace(/,/g, '')
  const m = /^(\d{1,7})(?:\.(\d{1,2}))?$/.exec(s)
  if (!m) return null
  return Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0'))
}

// ── CSV ────────────────────────────────────────────────────────────────────

/**
 * RFC 4180 CSV with spreadsheet formula-injection protection: a cell that
 * starts with = + - @ tab or CR is prefixed with ' so Excel/Sheets show it as
 * text. Numbers pass through untouched (negative amounts stay numeric).
 */
export function toCsv(header: string[], rows: (string | number | null | undefined)[][]): string {
  const cell = (v: string | number | null | undefined): string => {
    if (v === null || v === undefined) return ''
    if (typeof v === 'number') return Number.isFinite(v) ? String(v) : ''
    let s = String(v)
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  return [header, ...rows].map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n'
}

// ── Application form ───────────────────────────────────────────────────────

export interface ApplicationInput {
  name: string
  email: string
  phone: string | null
  city: string | null
  social_links: string[]
  motivation: string | null
}

export type ValidationResult =
  | { ok: true; value: ApplicationInput }
  | { ok: false; field: keyof ApplicationInput; error: string }

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/

function clean(v: unknown, max: number): string {
  return String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max)
}

/** Accept "instagram.com/x", "@x" is refused (no platform), only http(s). */
export function normalizeSocialLink(raw: string): string | null {
  let s = raw.trim()
  if (!s) return null
  if (!/^https?:\/\//i.test(s)) s = `https://${s}`
  try {
    const u = new URL(s)
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null
    if (!u.hostname.includes('.') || u.username || u.password) return null
    return u.toString().slice(0, 300)
  } catch {
    return null
  }
}

export function validateApplication(body: Record<string, unknown>): ValidationResult {
  const name = clean(body.name, 120)
  if (name.length < 2) return { ok: false, field: 'name', error: 'Please enter your name.' }
  const email = clean(body.email, 254).toLowerCase()
  if (!EMAIL_RE.test(email)) return { ok: false, field: 'email', error: 'Please enter a valid email address.' }
  const phoneRaw = clean(body.phone, 32)
  const digits = phoneRaw.replace(/\D/g, '')
  if (phoneRaw && (digits.length < 10 || digits.length > 15)) {
    return { ok: false, field: 'phone', error: 'Please enter a valid phone number.' }
  }
  const city = clean(body.city, 120) || null
  const rawLinks = Array.isArray(body.social_links) ? body.social_links : String(body.social_links ?? '').split(/[\s,]+/)
  const social_links: string[] = []
  for (const l of rawLinks.slice(0, 10)) {
    const s = clean(l, 300)
    if (!s) continue
    const n = normalizeSocialLink(s)
    if (!n) return { ok: false, field: 'social_links', error: `"${s.slice(0, 40)}" is not a valid link.` }
    if (!social_links.includes(n)) social_links.push(n)
  }
  if (social_links.length > 5) return { ok: false, field: 'social_links', error: 'Please share at most 5 links.' }
  const motivation = clean(body.motivation, 2000) || null
  return { ok: true, value: { name, email, phone: phoneRaw || null, city, social_links, motivation } }
}

// ── Display ────────────────────────────────────────────────────────────────

export const LEDGER_KIND_LABEL: Record<string, string> = {
  first_order: 'New customer',
  repeat_order: 'Repeat order',
  merchant_active: 'New merchant',
  merchant_pos_paid: 'POS merchant',
  level_bonus: 'Level bonus',
  challenge_bonus: 'Challenge bonus',
  clawback: 'Reversal',
  adjustment: 'Adjustment',
}

export const ATTRIBUTION_REASON_MESSAGE: Record<string, string> = {
  attributed: 'Referral code applied.',
  already_attributed: 'Referral code applied.',
  attributed_elsewhere: 'You were already referred by someone else.',
  referred_elsewhere: 'You already used a referral code.',
  invalid_code: 'That referral code is not valid.',
  inactive_campaign: 'That referral code has expired.',
  ambassador_inactive: 'That referral code is not active.',
  self_referral: 'You cannot use your own referral code.',
  existing_customer: 'Referral codes are for new customers.',
  unknown_customer: 'Please sign in again.',
}

/** Outcomes that will not change on retry, so a stored code can be dropped. */
export function isFinalAttributionReason(reason: string): boolean {
  return reason !== 'unknown_customer'
}

/**
 * Share channel from a link's ?s= parameter ("instagram", "whatsapp", …):
 * lowercase letters, digits, - and _, up to 32 characters. Anything else is
 * ignored rather than stored.
 */
export function normalizeChannel(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const c = raw.trim().toLowerCase()
  return /^[a-z0-9_-]{1,32}$/.test(c) ? c : null
}

/** "Maria de la Cruz" → "Maria C." — how other people's names are shown to an ambassador. */
export function maskName(name: string | null | undefined): string {
  const w = (name ?? '').trim().split(/\s+/).filter(Boolean)
  if (w.length === 0) return 'Customer'
  if (w.length === 1) return w[0]
  return `${w[0]} ${w[w.length - 1][0].toUpperCase()}.`
}
