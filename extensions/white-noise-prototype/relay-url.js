/** Normalize a user-selected Nostr relay URL without restricting its hostname. */
export function normalizeRelayUrl(value) {
  let url
  try {
    url = new URL(value)
  } catch {
    throw new Error('Enter a valid secure relay address.')
  }
  if (url.protocol !== 'wss:' || !url.hostname || url.username || url.password || url.hash) {
    throw new Error('Relay addresses must use wss:// and cannot include credentials or fragments.')
  }
  return url.toString().replace(/\/$/, '')
}
