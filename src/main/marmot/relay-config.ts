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
      !url.hostname || url.username || url.password || url.hash
    ) {
      throw new Error('Relay addresses must be secure wss:// URLs without credentials or fragments.')
    }
    normalized.add(url.toString().replace(/\/$/, ''))
  }
  return [...normalized]
}
