export interface HomeSite {
  id: string
  url: string
  title: string
  icon?: string
}

export function normalizeHomeSite(value: unknown): HomeSite | null {
  if (!value || typeof value !== 'object') return null
  const input = value as Partial<HomeSite>
  if (typeof input.url !== 'string' || input.url.length > 4096) return null
  let url: URL
  try { url = new URL(input.url) } catch { return null }
  if (!['http:', 'https:', 'ncc:', 'nsite:'].includes(url.protocol)) return null
  const title = typeof input.title === 'string' ? input.title.trim().replace(/\s+/g, ' ').slice(0, 120) : ''
  const icon = typeof input.icon === 'string' && /^data:image\/(png|jpeg|webp);base64,/i.test(input.icon) && input.icon.length <= 90_000
    ? input.icon
    : undefined
  const id = homeSiteId(url.toString())
  return { id, url: url.toString(), title: title || url.hostname || url.toString(), ...(icon ? { icon } : {}) }
}

export function homeSiteId(url: string): string {
  // URL-safe deterministic identity so one saved site updates its launcher entry.
  let hash = 2166136261
  for (let i = 0; i < url.length; i++) hash = Math.imul(hash ^ url.charCodeAt(i), 16777619)
  return `site-${(hash >>> 0).toString(16)}`
}
