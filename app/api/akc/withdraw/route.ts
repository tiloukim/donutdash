import { NextRequest, NextResponse } from 'next/server'
import { akcCustomer } from '@/lib/akc-auth'
import { withdrawalErrorMessage } from '@/lib/akc-wallet'
import { checkRateLimit } from '@/lib/rate-limit'
import { notifyAdmins } from '@/lib/sms'

export const dynamic = 'force-dynamic'

/**
 * Request a withdrawal. Every rule (kill switch, invite list, eligibility,
 * wallet cooldown, minimum, withdrawable balance, daily caps) is enforced
 * inside dd_akc_request_withdrawal, under the account lock, together with the
 * debit. This route only maps its errors to plain sentences.
 *
 * `idempotencyKey` comes from the page, one per attempt, so a retried request
 * returns the same withdrawal instead of debiting twice.
 */
export async function POST(req: NextRequest) {
  const ctx = await akcCustomer()
  if (!ctx) return NextResponse.json({ error: 'Sign in to withdraw.' }, { status: 401 })

  const { allowed } = await checkRateLimit(`akc-withdraw:${ctx.user.id}`, 10, 60 * 60_000)
  if (!allowed) return NextResponse.json({ error: 'Too many tries. Try again in an hour.' }, { status: 429 })

  const body = await req.json().catch(() => ({}))
  const amount = Math.floor(Number(body?.amount) || 0)
  const key = String(body?.idempotencyKey ?? '').slice(0, 100)
  if (amount <= 0 || !key) return NextResponse.json({ error: 'Enter an amount.' }, { status: 400 })

  const { data, error } = await ctx.svc.rpc('dd_akc_request_withdrawal', {
    p_customer: ctx.user.id, p_amount: amount, p_idempotency_key: `${ctx.user.id}:${key}`,
  })
  if (error) {
    const m = withdrawalErrorMessage(error.message)
    return NextResponse.json({ error: m.error }, { status: m.status })
  }

  if (data?.status === 'requested') {
    notifyAdmins(
      `AKC withdrawal waiting for approval: ${amount.toLocaleString('en-US')} AKC from ${ctx.user.name ?? 'a customer'}. donutdash.app/admin/akc`,
      'AKC withdrawal waiting for approval',
    ).catch(() => {})
  }
  return NextResponse.json({ withdrawal: data })
}
