// Google Search Console, read-only, through a service account.
//
// Setup (once): a Google Cloud service account with the Search Console API
// enabled, added as a user on the donutdash.app property in Search Console.
// Its JSON key goes in GSC_SERVICE_ACCOUNT_JSON; GSC_SITE_URL is the property
// exactly as Search Console names it ("sc-domain:donutdash.app" for a domain
// property, "https://donutdash.app/" for a URL-prefix one).
//
// Signs its own JWT with Node crypto rather than pulling in googleapis.

import crypto from 'crypto'

const SCOPE = 'https://www.googleapis.com/auth/webmasters.readonly'

interface ServiceAccount { client_email: string; private_key: string }

export function searchConsoleConfigured(): boolean {
  return !!process.env.GSC_SERVICE_ACCOUNT_JSON && !!process.env.GSC_SITE_URL
}

// The property the report reads. GSC_SITE_URL, unless the service account
// can't see it but can see the URL-prefix property it verified itself (see
// confirmSiteVerification) — set per run by weeklySeoReport.
let activeSite: string | null = null
function siteUrl(): string {
  return activeSite ?? process.env.GSC_SITE_URL!
}

async function accessToken(scope = SCOPE): Promise<string> {
  const sa = JSON.parse(process.env.GSC_SERVICE_ACCOUNT_JSON!) as ServiceAccount
  const now = Math.floor(Date.now() / 1000)
  const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url')
  const unsigned = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({
    iss: sa.client_email, scope, aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600,
  })}`
  const sig = crypto.createSign('RSA-SHA256').update(unsigned).sign(sa.private_key.replace(/\\n/g, '\n'), 'base64url')
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${sig}` }),
  })
  const data = await res.json()
  if (!res.ok || !data.access_token) throw new Error(`Google sign-in failed: ${data.error_description || data.error || res.status}`)
  return data.access_token
}

/** Setup check: does the key sign in, and which properties can it read?
 *  An empty list means the service account hasn't been added as a user in
 *  Search Console yet. */
export async function searchConsoleAccess(): Promise<{ signedIn: boolean; sites: string[]; error?: string }> {
  try {
    const token = await accessToken()
    const res = await fetch('https://www.googleapis.com/webmasters/v3/sites', { headers: { Authorization: `Bearer ${token}` } })
    const data = await res.json()
    if (!res.ok) return { signedIn: true, sites: [], error: data.error?.message || String(res.status) }
    return { signedIn: true, sites: (data.siteEntry ?? []).map((s: { siteUrl: string; permissionLevel: string }) => `${s.siteUrl} (${s.permissionLevel})`) }
  } catch (e) {
    return { signedIn: false, sites: [], error: e instanceof Error ? e.message : String(e) }
  }
}

// ---------- self-verification ----------
//
// Search Console refused to add the service account as a user ("email not
// found"), so it verifies the URL-prefix property itself through the Site
// Verification API with a META tag — the same way a person proves they own a
// site — and becomes a verified owner. Needs the Site Verification API enabled
// in the service account's Google Cloud project.

export const SELF_VERIFY_SITE = 'https://donutdash.app/'
const VERIFY_SCOPE = 'https://www.googleapis.com/auth/siteverification'

/** Step 1: the meta-tag code Google wants on the home page. */
export async function siteVerificationToken(): Promise<string> {
  const token = await accessToken(VERIFY_SCOPE)
  const res = await fetch('https://www.googleapis.com/siteVerification/v1/token', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ site: { type: 'SITE', identifier: SELF_VERIFY_SITE }, verificationMethod: 'META' }),
  })
  const data = await res.json()
  if (!res.ok) throw new Error(`Site Verification: ${data.error?.message || res.status}`)
  // '<meta name="google-site-verification" content="XYZ" />' → 'XYZ'
  return String(data.token).match(/content="([^"]+)"/)?.[1] ?? String(data.token)
}

/** Step 2 (after the tag is live): verify, then add the property to the
 *  service account's Search Console list. */
export async function confirmSiteVerification(): Promise<{ verified: boolean; added: boolean; detail?: string }> {
  const vToken = await accessToken(VERIFY_SCOPE)
  const v = await fetch('https://www.googleapis.com/siteVerification/v1/webResource?verificationMethod=META', {
    method: 'POST',
    headers: { Authorization: `Bearer ${vToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ site: { type: 'SITE', identifier: SELF_VERIFY_SITE } }),
  })
  const vData = await v.json()
  if (!v.ok) return { verified: false, added: false, detail: vData.error?.message || String(v.status) }
  const wToken = await accessToken('https://www.googleapis.com/auth/webmasters')
  const a = await fetch(`https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(SELF_VERIFY_SITE)}`, {
    method: 'PUT', headers: { Authorization: `Bearer ${wToken}` },
  })
  return { verified: true, added: a.ok, detail: a.ok ? undefined : `sites.add ${a.status}` }
}

export interface SearchRow { keys: string[]; clicks: number; impressions: number; ctr: number; position: number }

async function gsc<T>(token: string, path: string, body?: object): Promise<T> {
  const res = await fetch(`https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(siteUrl())}${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  const data = await res.json()
  if (!res.ok) throw new Error(`Search Console: ${data.error?.message || res.status}`)
  return data as T
}

async function analytics(token: string, start: string, end: string, dimensions: string[], rowLimit = 10): Promise<SearchRow[]> {
  const d = await gsc<{ rows?: SearchRow[] }>(token, '/searchAnalytics/query', { startDate: start, endDate: end, dimensions, rowLimit })
  return d.rows ?? []
}

async function inspect(token: string, url: string): Promise<string> {
  const res = await fetch('https://searchconsole.googleapis.com/v1/urlInspection/index:inspect', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ inspectionUrl: url, siteUrl: siteUrl() }),
  })
  const data = await res.json()
  if (!res.ok) return `Couldn't check (${data.error?.message || res.status})`
  return data.inspectionResult?.indexStatusResult?.coverageState ?? 'Unknown'
}

export interface WeeklySeo {
  range: { start: string; end: string }
  totals: { clicks: number; impressions: number; ctr: number; position: number }
  prev: { clicks: number; impressions: number; ctr: number; position: number }
  queries: SearchRow[]
  pages: SearchRow[]
  sitemaps: { path: string; lastDownloaded?: string; errors: number; warnings: number; submitted: number }[]
  indexing: { url: string; state: string }[]
}

const ymd = (d: Date) => d.toISOString().slice(0, 10)

function sum(rows: SearchRow[]) {
  const clicks = rows.reduce((n, r) => n + r.clicks, 0)
  const impressions = rows.reduce((n, r) => n + r.impressions, 0)
  const position = impressions ? rows.reduce((n, r) => n + r.position * r.impressions, 0) / impressions : 0
  return { clicks, impressions, ctr: impressions ? clicks / impressions : 0, position }
}

/** Last full 7 days Search Console has (it lags ~3 days), vs the 7 before,
 *  plus sitemap health and the index status of `urls`. */
export async function weeklySeoReport(urls: string[]): Promise<WeeklySeo> {
  const token = await accessToken()
  // Read GSC_SITE_URL if the account can see it, otherwise the property it
  // verified itself.
  const list = await fetch('https://www.googleapis.com/webmasters/v3/sites', { headers: { Authorization: `Bearer ${token}` } })
    .then((r) => r.json()).catch(() => ({})) as { siteEntry?: { siteUrl: string }[] }
  const visible = (list.siteEntry ?? []).map((s) => s.siteUrl)
  activeSite = visible.includes(process.env.GSC_SITE_URL!) ? process.env.GSC_SITE_URL!
    : visible.includes(SELF_VERIFY_SITE) ? SELF_VERIFY_SITE : null
  const end = new Date(Date.now() - 3 * 86400000)
  const start = new Date(end.getTime() - 6 * 86400000)
  const pEnd = new Date(start.getTime() - 86400000)
  const pStart = new Date(pEnd.getTime() - 6 * 86400000)

  const [byDate, prevByDate, queries, pages, sm] = await Promise.all([
    analytics(token, ymd(start), ymd(end), ['date'], 31),
    analytics(token, ymd(pStart), ymd(pEnd), ['date'], 31),
    analytics(token, ymd(start), ymd(end), ['query'], 10),
    analytics(token, ymd(start), ymd(end), ['page'], 10),
    gsc<{ sitemap?: { path: string; lastDownloaded?: string; errors?: string; warnings?: string; contents?: { submitted?: string }[] }[] }>(token, '/sitemaps'),
  ])

  // URL inspection is rate-limited per minute — check a handful, in order.
  const indexing: { url: string; state: string }[] = []
  for (const url of urls.slice(0, 20)) indexing.push({ url, state: await inspect(token, url) })

  return {
    range: { start: ymd(start), end: ymd(end) },
    totals: sum(byDate),
    prev: sum(prevByDate),
    queries,
    pages,
    sitemaps: (sm.sitemap ?? []).map((s) => ({
      path: s.path, lastDownloaded: s.lastDownloaded,
      errors: Number(s.errors ?? 0), warnings: Number(s.warnings ?? 0),
      submitted: (s.contents ?? []).reduce((n, c) => n + Number(c.submitted ?? 0), 0),
    })),
    indexing,
  }
}
