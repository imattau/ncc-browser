/** Drop both a cached profile and any in-flight lookup for a deliberate refresh. */
export function invalidateProfileLookup(cache, requests, pubkey) {
  cache.delete(pubkey)
  requests.delete(pubkey)
}

/** Ignore late responses from a lookup superseded by a retry or newer request. */
export function isCurrentProfileLookup(requests, pubkey, request) {
  return requests.get(pubkey) === request
}

/** Retry Rust discovery, then query profile metadata again using a fresh request. */
export async function retryProfileDiscovery({ cache, requests, pubkey, retry, lookup }) {
  invalidateProfileLookup(cache, requests, pubkey)
  const onboarding = await retry()
  invalidateProfileLookup(cache, requests, pubkey)
  const profile = await lookup()
  return { onboarding, profile }
}
