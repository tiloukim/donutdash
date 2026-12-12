// IndexNow: tells Bing (and Yandex, Seznam, Naver — and the AI search tools
// that read Bing's index) about new or changed pages within hours instead of
// waiting for a crawl. Google doesn't take part; it reads the sitemap.
//
// Ownership is proved by public/<key>.txt, which holds the key itself.

export const INDEXNOW_KEY = '0ca61a7912caf7101b364425aa7ed390'
const HOST = 'donutdash.app'

export async function submitToIndexNow(urls: string[]): Promise<{ ok: boolean; status: number }> {
  const list = [...new Set(urls)].filter((u) => u.startsWith(`https://${HOST}`)).slice(0, 10000)
  if (list.length === 0) return { ok: true, status: 204 }
  const res = await fetch('https://api.indexnow.org/indexnow', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify({
      host: HOST,
      key: INDEXNOW_KEY,
      keyLocation: `https://${HOST}/${INDEXNOW_KEY}.txt`,
      urlList: list,
    }),
  })
  // 200 = accepted, 202 = accepted, key check pending.
  return { ok: res.status === 200 || res.status === 202, status: res.status }
}
