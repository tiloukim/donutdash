import { NextRequest, NextResponse } from 'next/server'
import crypto from 'crypto'
import { createServiceClient } from '@/lib/supabase/server'
import { notifyAdmins, sendSMS } from '@/lib/sms'
import { solscanTx } from '@/lib/akc-chain'

export const dynamic = 'force-dynamic'

/**
 * Events from the AKC sender on the VPS: a withdrawal confirmed or failed, or
 * an alert (hot wallet low, broadcast refused, reconciliation mismatch).
 *
 * Authenticated by an HMAC of the raw body with AKC_SENDER_WEBHOOK_SECRET. The
 * event only names a withdrawal; everything the text says is read from the
 * database here, so a forged body could at most re-send a true message.
 */
export async function POST(req: NextRequest) {
  const secret = process.env.AKC_SENDER_WEBHOOK_SECRET
  if (!secret) return NextResponse.json({ error: 'Not configured' }, { status: 503 })

  const raw = await req.text()
  const given = req.headers.get('x-akc-signature') ?? ''
  const want = crypto.createHmac('sha256', secret).update(raw).digest('hex')
  if (given.length !== want.length || !crypto.timingSafeEqual(Buffer.from(given), Buffer.from(want))) {
    return NextResponse.json({ error: 'Bad signature' }, { status: 401 })
  }

  let body: { event?: string; withdrawal_id?: string; reason?: string; signatures?: string[] }
  try { body = JSON.parse(raw) } catch { return NextResponse.json({ error: 'Bad body' }, { status: 400 }) }

  const svc = createServiceClient()
  const w = body.withdrawal_id
    ? (await svc.from('dd_akc_withdrawals')
        .select('id, amount, address, status, signature, customer:dd_users!customer_id(name, phone)')
        .eq('id', body.withdrawal_id).maybeSingle()).data
    : null
  const customer = (w?.customer ?? null) as { name: string | null; phone: string | null } | null
  const amount = w ? `${Number(w.amount).toLocaleString('en-US')} AKC` : ''
  const short = w ? `${w.address.slice(0, 4)}…${w.address.slice(-4)}` : ''

  if (body.event === 'confirmed' && w?.status === 'confirmed') {
    if (customer?.phone) {
      await sendSMS(customer.phone, `DonutDash: ${amount} has arrived in your wallet ${short}. ${w.signature ? solscanTx(w.signature) : ''}`).catch(() => {})
    }
  } else if (body.event === 'failed' && w?.status === 'failed') {
    if (customer?.phone) {
      await sendSMS(customer.phone, `DonutDash: your ${amount} withdrawal could not be sent, so the AKC is back in your DonutDash balance.`).catch(() => {})
    }
    await notifyAdmins(`AKC withdrawal FAILED: ${amount} to ${short} (${body.reason ?? 'unknown'}). AKC returned to the customer. donutdash.app/admin/akc`, 'AKC withdrawal failed').catch(() => {})
  } else if (body.event === 'alert') {
    const sigs = body.signatures?.length ? `\n${body.signatures.slice(0, 5).map(solscanTx).join('\n')}` : ''
    await notifyAdmins(`AKC sender alert: ${body.reason ?? 'unknown'}${sigs}`, 'AKC sender alert').catch(() => {})
  }
  return NextResponse.json({ ok: true })
}
