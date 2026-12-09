// Server-only: keeps a shop's daily Surprise Boxes on sale.

import type { createServiceClient } from '@/lib/supabase/server'
import { shopLocalToISO, shopToday, shopTomorrow } from '@/lib/surprise-boxes'

type Svc = ReturnType<typeof createServiceClient>

export interface SurpriseSettings {
  shop_id: string
  enabled: boolean
  daily_quantity: number
  price: number
  worth: number | null
  start_time: string // 'HH:MM:SS'
  end_time: string
  note: string | null
}

/**
 * Post the shop's next daily drop if it has none: today's window while it is
 * still ahead, otherwise tomorrow's. A day that already has a drop — even one
 * the owner stopped or cancelled — is left alone, so "stop for today" sticks.
 * Returns true when a drop was posted.
 */
export async function ensureDailyDrop(svc: Svc, s: SurpriseSettings, timeZone: string | null): Promise<boolean> {
  if (!s.enabled) return false
  const now = Date.now()

  const { data: live } = await svc
    .from('dd_surprise_drops')
    .select('id')
    .eq('shop_id', s.shop_id)
    .eq('status', 'live')
    .gt('pickup_end', new Date(now).toISOString())
    .limit(1)
  if (live && live.length) return false

  for (const day of [shopToday(timeZone), shopTomorrow(timeZone)]) {
    const pickupStart = shopLocalToISO(day, s.start_time.slice(0, 5), timeZone)
    const pickupEnd = shopLocalToISO(day, s.end_time.slice(0, 5), timeZone)
    if (new Date(pickupEnd).getTime() <= now + 15 * 60 * 1000) continue

    const [y, m, d] = day.split('-').map(Number)
    const nextDay = new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10)
    const { data: existing } = await svc
      .from('dd_surprise_drops')
      .select('id')
      .eq('shop_id', s.shop_id)
      .gte('pickup_start', shopLocalToISO(day, '00:00', timeZone))
      .lt('pickup_start', shopLocalToISO(nextDay, '00:00', timeZone))
      .limit(1)
    if (existing && existing.length) return false

    const { error } = await svc.from('dd_surprise_drops').insert({
      shop_id: s.shop_id,
      price: s.price,
      worth: s.worth,
      quantity: s.daily_quantity,
      note: s.note,
      pickup_start: pickupStart,
      pickup_end: pickupEnd,
    })
    if (error) {
      console.error('[surprise-boxes] daily post failed', s.shop_id, error.message)
      return false
    }
    return true
  }
  return false
}
