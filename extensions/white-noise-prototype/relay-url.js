export function normalizeRelayUrl(value) {
  if (typeof value !== 'string') throw new Error('Relay addresses must be strings.')
  let url
  try { url = new URL(value) } catch { throw new Error(`Invalid relay URL: ${value}`) }
  if (url.protocol !== 'wss:' || !url.hostname || url.username || url.password || url.hash) {
    throw new Error('Relay addresses must be secure wss:// URLs without credentials or fragments.')
  }
  return url.toString().replace(/\/$/, '')
}
