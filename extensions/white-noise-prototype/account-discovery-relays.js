import { withRelayLookupTimeout, ACCOUNT_RELAY_LOOKUP_TIMEOUT_MS } from './relay-request-timeout.js'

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

/** Use the account's selected relays and reachable NCC read relays for discovery. */
export async function resolveAccountDiscoveryRelays(nostr, pubkey, fallbackRelays, timeoutMs = ACCOUNT_RELAY_LOOKUP_TIMEOUT_MS) {
  const fallback = [...new Set((fallbackRelays || []).map(normalizeRelay).filter(Boolean))]
  let configured
  try { configured = await withRelayLookupTimeout(() => nostr.getRelays(), timeoutMs) } catch { return fallback }

  const candidates = [...new Set([...fallback, ...Object.entries(configured || {})
    .filter(([, access]) => access?.read === true)
    .map(([relay]) => normalizeRelay(relay))]
    .filter(Boolean))]
    .slice(0, MAX_ACCOUNT_DISCOVERY_RELAYS)
  if (!candidates.length) return fallback
  // requestEvents() intentionally returns matching events only; its empty result
  // cannot distinguish an answered relay with no profile from a relay that never
  // answered. Use NCC's per-relay EOSE report for this reachability check.
  if (typeof nostr.requestEventsReport !== 'function') return fallback

  const checks = await Promise.allSettled(candidates.map(relay =>
    withRelayLookupTimeout(() => nostr.requestEventsReport([relay], { kinds: [0, 3], authors: [pubkey], limit: 10 }), timeoutMs)
  ))
  const reachable = candidates.filter((_, index) =>
    checks[index].status === 'fulfilled' && checks[index].value.answered > 0
  )
  return reachable.length ? reachable : (fallback.length ? fallback : candidates)
}
