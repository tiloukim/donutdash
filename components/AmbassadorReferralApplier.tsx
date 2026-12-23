'use client'

import { useEffect, useRef } from 'react'
import { useAuth } from '@/lib/auth-context'

// After someone arrives through an ambassador link (/r/<code>) and then signs
// up or signs in — even days later, or after confirming their email — attach
// the referral to their account. The code itself sits in an httpOnly cookie;
// this only sees the readable "pending" flag. The server clears both once
// the answer is final (applied, already referred, own code, …).
export default function AmbassadorReferralApplier() {
  const { user } = useAuth()
  const tried = useRef<string | null>(null)

  useEffect(() => {
    if (!user?.id || tried.current === user.id) return
    if (!document.cookie.split('; ').some((c) => c === 'dd_amb_pending=1')) return
    tried.current = user.id
    fetch('/api/ambassador/attribute', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
      .catch(() => { tried.current = null })
  }, [user?.id])

  return null
}
