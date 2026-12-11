'use client'

import { useEffect, useState } from 'react'

// "Open now" for shop cards. Every card on a page asks for its own shop; the
// asks made in the same tick go out as ONE request, and answers are kept for a
// minute so scrolling back doesn't refetch.

export interface OpenStatus { open: boolean; short: string }

const cache = new Map<string, { at: number; value: OpenStatus | null }>()
const waiting = new Map<string, Array<(v: OpenStatus | null) => void>>()
let timer: ReturnType<typeof setTimeout> | null = null
const TTL = 60_000

function flush() {
  timer = null
  const ids = [...waiting.keys()]
  const calls = new Map(waiting)
  waiting.clear()
  fetch(`/api/shops/open-status?ids=${ids.map(encodeURIComponent).join(',')}`)
    .then((r) => (r.ok ? r.json() : { status: {} }))
    .catch(() => ({ status: {} }))
    .then((d: { status?: Record<string, OpenStatus> }) => {
      for (const id of ids) {
        const value = d.status?.[id] ?? null
        cache.set(id, { at: Date.now(), value })
        calls.get(id)?.forEach((cb) => cb(value))
      }
    })
}

export function useOpenStatus(shopId: string | null | undefined): OpenStatus | null {
  const [status, setStatus] = useState<OpenStatus | null>(() => {
    const c = shopId ? cache.get(shopId) : undefined
    return c && Date.now() - c.at < TTL ? c.value : null
  })
  useEffect(() => {
    if (!shopId) return
    const c = cache.get(shopId)
    if (c && Date.now() - c.at < TTL) return
    let live = true
    const cb = (v: OpenStatus | null) => { if (live) setStatus(v) }
    waiting.set(shopId, [...(waiting.get(shopId) ?? []), cb])
    if (!timer) timer = setTimeout(flush, 0)
    return () => { live = false }
  }, [shopId])
  return status
}
