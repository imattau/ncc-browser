const ALLOWED_RELAY_HOSTS = new Set([
  'relay.eu.whitenoise.chat',
  'relay.us.whitenoise.chat',
  'relay.damus.io',
  'relay.primal.net',
  'relay.ditto.pub',
  'nos.lol'
])

/** Canonicalizes extension-selected relays before they reach the native sidecar. */
export function normalizeMarmotRelays(value: unknown): string[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > 8) {
    throw new Error('Choose between one and eight chat relays.')
  }
  const normalized = new Set<string>()
  for (const item of value) {
    if (typeof item !== 'string') throw new Error('Relay addresses must be strings.')
    let url: URL
    try { url = new URL(item) } catch { throw new Error(`Invalid relay URL: ${item}`) }
    if (
      url.protocol !== 'wss:' ||
      !ALLOWED_RELAY_HOSTS.has(url.hostname.toLowerCase()) ||
      url.port || url.username || url.password || url.pathname !== '/' || url.search || url.hash
    ) {
      throw new Error(`Relay host is not permitted by this prototype: ${url.hostname}`)
    }
    normalized.add(url.toString().replace(/\/$/, ''))
  }
  return [...normalized]
}
