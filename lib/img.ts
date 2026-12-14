// Shop and menu photos are uploaded full-size (often 1–2 MB PNGs) and were
// served as-is, so a phone downloaded ~20 MB to show 140px thumbnails.
// optImg() routes a photo through Next's image optimizer, which resizes it to
// `width` and serves WebP/AVIF from Vercel's cache. Only the hosts below are
// allowed (next.config.ts reads this list), so the optimizer can't be used as
// an open proxy; anything else is returned unchanged.

export const IMAGE_HOSTS = [
  'hcufceeowohfzhndktne.supabase.co',
  'bvgrszupjnwqqgkufneg.supabase.co',
  'square-production.s3.amazonaws.com',
  'items-images-production.s3.us-west-2.amazonaws.com',
]

// Must be one of Next's default deviceSizes/imageSizes.
type Width = 64 | 96 | 128 | 256 | 384 | 640 | 828 | 1080 | 1200 | 1920

// Quality is fixed at 75: Next 16 only accepts the qualities listed in config.
export function optImg(src: string | null | undefined, width: Width): string {
  if (!src) return ''
  if (src.endsWith('.svg') || src.startsWith('data:') || src.startsWith('blob:')) return src
  if (!src.startsWith('/')) {
    let host = ''
    try { host = new URL(src).hostname } catch { return src }
    if (!IMAGE_HOSTS.includes(host)) return src
  }
  return `/_next/image?url=${encodeURIComponent(src)}&w=${width}&q=75`
}
