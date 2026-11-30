const MAX_ACCOUNT_DISCOVERY_RELAYS = 12

function normalizeRelay(value) {
  if (typeof value !== 'string') return null
  try {
    const url = new URL(value)
    if (url.protocol !== 'wss:' || url.username || url.password || url.search || url.hash) return null
    return url.toString().replace(/\/$/, '')
  } catch {
    return null
  }
}

/** Use responsive NCC read relays to discover the connected account's Nostr records. */
export async function resolveAccountDiscoveryRelays(nostr, pubkey, fallbackRelays) {
  const fallback = [...new Set((fallbackRelays || []).map(normalizeRelay).filter(Boolean))]
  let configured
  try { configured = await nostr.getRelays() } catch { return fallback }

  const candidates = [...new Set(Object.entries(configured || {})
    .filter(([, access]) => access?.read === true)
    .map(([relay]) => normalizeRelay(relay))
    .filter(Boolean))]
    .slice(0, MAX_ACCOUNT_DISCOVERY_RELAYS)
  if (!candidates.length) return fallback

  const checks = await Promise.allSettled(candidates.map(relay =>
    nostr.requestEvents([relay], [{ kinds: [0, 3], authors: [pubkey], limit: 10 }])
  ))
  const responsive = candidates.filter((_, index) => checks[index].status === 'fulfilled')
  // Keep the configured candidate set if the probe could not reach any relay, so
  // MarmotApp can present its normal retryable discovery state and diagnostics.
  return responsive.length ? responsive : candidates
}
