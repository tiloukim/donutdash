'use client'

import { useOpenStatus } from '@/lib/use-open-status'

/** "🟢 Open until 12:30 PM" / "🌙 Opens tomorrow at 4:30 AM" for a shop card.
 *  Renders nothing until the status is known. */
export default function ShopOpenLine({ shopId, fontSize = '12px' }: { shopId: string; fontSize?: string }) {
  const s = useOpenStatus(shopId)
  if (!s) return null
  return (
    <div style={{ fontSize, fontWeight: 600, marginTop: '4px', color: s.open ? '#16A34A' : '#B45309' }}>
      {s.open ? '🟢' : '🌙'} {s.short}
    </div>
  )
}
