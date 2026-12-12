import { NextRequest, NextResponse } from 'next/server'
import sitemap from '@/app/sitemap'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { sendEmail } from '@/lib/sms'
import {
  confirmSiteVerification, searchConsoleAccess, searchConsoleConfigured, siteVerificationToken, weeklySeoReport, type SearchRow,
} from '@/lib/search-console'

// Weekly SEO report (vercel.json, Mondays). Google Search Console's last full
// week vs the week before: clicks, impressions, average position, top search
// phrases and pages, sitemap health, and whether each sitemap page is in
// Google's index. Emailed to SEO_REPORT_EMAILS (falls back to ADMIN_EMAILS).
// Auth: Bearer CRON_SECRET.

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const pct = (n: number) => `${(n * 100).toFixed(1)}%`

function change(now: number, before: number, lowerIsBetter = false): string {
  if (!before) return now ? '<span style="color:#16A34A;">new</span>' : '—'
  const d = (now - before) / before
  const good = lowerIsBetter ? d < 0 : d > 0
  if (Math.abs(d) < 0.005) return '<span style="color:#6B7280;">no change</span>'
  return `<span style="color:${good ? '#16A34A' : '#DC2626'};">${d > 0 ? '▲' : '▼'} ${Math.abs(d * 100).toFixed(0)}%</span>`
}

function table(title: string, rows: SearchRow[], label: (k: string) => string): string {
  if (!rows.length) return `<h3 style="margin:22px 0 6px;">${title}</h3><p style="color:#6B7280;font-size:13px;">No data yet.</p>`
  return `<h3 style="margin:22px 0 6px;">${title}</h3>
  <table style="width:100%;border-collapse:collapse;font-size:13px;">
    <tr style="color:#6B7280;text-align:left;"><th style="padding:4px 0;">${title.includes('phrase') ? 'Search' : 'Page'}</th><th>Clicks</th><th>Shown</th><th>Pos.</th></tr>
    ${rows.map((r) => `<tr style="border-top:1px solid #F3F4F6;">
      <td style="padding:5px 8px 5px 0;">${esc(label(r.keys[0]))}</td><td>${r.clicks}</td><td>${r.impressions}</td><td>${r.position.toFixed(1)}</td></tr>`).join('')}
  </table>`
}

async function isAdmin(): Promise<boolean> {
  const auth = await createClient()
  const { data: { user } } = await auth.auth.getUser()
  if (!user) return false
  const { data } = await createServiceClient().from('dd_users').select('role').eq('auth_id', user.id).maybeSingle()
  return data?.role === 'admin'
}

export async function GET(req: NextRequest) {
  const isCron = req.headers.get('authorization') === `Bearer ${process.env.CRON_SECRET}`
  // The setup check (?check=1, no email), verification and ?send=1 can also
  // be opened in a browser by a signed-in admin.
  // ?verify=token / ?verify=confirm — the service account verifying the site
  // itself (see lib/search-console.ts). Admin-only, like ?check.
  const verify = req.nextUrl.searchParams.get('verify')
  // ?send=1 — a signed-in admin sending the report now rather than Monday.
  const checkOnly = !!req.nextUrl.searchParams.get('check') || !!verify || !!req.nextUrl.searchParams.get('send')
  if (!isCron && !(checkOnly && (await isAdmin()))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  if (!searchConsoleConfigured()) {
    return NextResponse.json({ skipped: 'GSC_SERVICE_ACCOUNT_JSON / GSC_SITE_URL not set' })
  }
  // ?check=1 — setup check only, no email: does the key sign in and which
  // Search Console properties can it see?
  if (verify === 'token') {
    try { return NextResponse.json({ metaContent: await siteVerificationToken() }) }
    catch (e) { return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 }) }
  }
  if (verify === 'confirm') {
    return NextResponse.json(await confirmSiteVerification())
  }
  if (req.nextUrl.searchParams.get('check')) {
    return NextResponse.json({ site: process.env.GSC_SITE_URL, ...(await searchConsoleAccess()) })
  }
  const to = (process.env.SEO_REPORT_EMAILS || process.env.ADMIN_EMAILS || '').split(',').map((e) => e.trim()).filter(Boolean)
  if (to.length === 0) return NextResponse.json({ skipped: 'no recipients' })

  const urls = (await sitemap())
    .filter((e) => !/\/(login|signup|terms|privacy|contractor-agreement)$/.test(e.url))
    .map((e) => e.url)

  let html: string
  let subject: string
  try {
    const r = await weeklySeoReport(urls)
    const notIndexed = r.indexing.filter((i) => !/indexed/i.test(i.state) || /not indexed/i.test(i.state))
    const smProblems = r.sitemaps.filter((s) => s.errors || s.warnings)
    subject = `DonutDash SEO: ${r.totals.clicks} clicks, ${r.totals.impressions} views in Google (${r.range.start} – ${r.range.end})`
    html = `
    <div style="font-family:sans-serif;max-width:620px;margin:0 auto;padding:20px;color:#1A1A2E;">
      <h2 style="color:#FF1493;margin:0;">Weekly SEO report</h2>
      <p style="color:#6B7280;font-size:13px;margin:4px 0 16px;">Google Search, ${r.range.start} – ${r.range.end}, vs the week before</p>
      <table style="width:100%;border-collapse:collapse;font-size:14px;">
        <tr><td style="padding:6px 0;">Clicks from Google</td><td style="font-weight:800;">${r.totals.clicks}</td><td>${change(r.totals.clicks, r.prev.clicks)}</td></tr>
        <tr><td style="padding:6px 0;">Times shown in results</td><td style="font-weight:800;">${r.totals.impressions}</td><td>${change(r.totals.impressions, r.prev.impressions)}</td></tr>
        <tr><td style="padding:6px 0;">Click rate</td><td style="font-weight:800;">${pct(r.totals.ctr)}</td><td>${change(r.totals.ctr, r.prev.ctr)}</td></tr>
        <tr><td style="padding:6px 0;">Average position</td><td style="font-weight:800;">${r.totals.position ? r.totals.position.toFixed(1) : '—'}</td><td>${change(r.totals.position, r.prev.position, true)}</td></tr>
      </table>
      ${table('Top search phrases', r.queries, (k) => k)}
      ${table('Top pages', r.pages, (k) => k.replace('https://donutdash.app', '') || '/')}
      <h3 style="margin:22px 0 6px;">Pages in Google's index</h3>
      <p style="font-size:13px;margin:0 0 6px;">${r.indexing.length - notIndexed.length} of ${r.indexing.length} sitemap pages are indexed.</p>
      ${notIndexed.length ? `<ul style="font-size:13px;margin:0;padding-left:18px;">${notIndexed.map((i) => `<li>${esc(i.url.replace('https://donutdash.app', '') || '/')} — <span style="color:#B45309;">${esc(i.state)}</span></li>`).join('')}</ul>` : ''}
      <h3 style="margin:22px 0 6px;">Sitemap</h3>
      ${r.sitemaps.length
        ? r.sitemaps.map((s) => `<p style="font-size:13px;margin:2px 0;">${esc(s.path)} — ${s.submitted} pages, last read ${s.lastDownloaded ? s.lastDownloaded.slice(0, 10) : 'never'}${s.errors || s.warnings ? ` · <span style="color:#DC2626;">${s.errors} errors, ${s.warnings} warnings</span>` : ''}</p>`).join('')
        : '<p style="font-size:13px;color:#DC2626;margin:0;">No sitemap submitted — add https://donutdash.app/sitemap.xml in Search Console → Sitemaps.</p>'}
      ${smProblems.length ? '<p style="font-size:13px;color:#DC2626;">Open Search Console → Sitemaps to see the errors.</p>' : ''}
      <p style="font-size:11px;color:#9CA3AF;margin-top:26px;">Search Console data runs about 3 days behind. Sent every Monday by donutdash.app.</p>
    </div>`
  } catch (e) {
    // Tell someone rather than going quiet — a revoked key or a renamed
    // property otherwise just looks like "no report this week".
    subject = 'DonutDash SEO report could not be built'
    html = `<p>The weekly SEO report failed: ${esc(e instanceof Error ? e.message : String(e))}</p>
      <p>Check the GSC_SERVICE_ACCOUNT_JSON / GSC_SITE_URL settings and that the service account is still a user on the property in Search Console.</p>`
  }

  const results = await Promise.all(to.map((addr) => sendEmail(addr, subject, html)))
  return NextResponse.json({ sent: results.filter(Boolean).length, subject })
}
