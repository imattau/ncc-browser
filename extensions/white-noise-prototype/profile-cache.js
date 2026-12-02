/** Drop both a cached profile and any in-flight lookup for a deliberate refresh. */
export function invalidateProfileLookup(cache, requests, pubkey) {
  cache.delete(pubkey)
  requests.delete(pubkey)
}

/** Ignore late responses from a lookup superseded by a retry or newer request. */
export function isCurrentProfileLookup(requests, pubkey, request) {
  return requests.get(pubkey) === request
}

/** Cache profile reads while fencing late results from retries or account changes. */
export function createProfileLookupCache({ getConnection, requestProfile, onProfile, onError }) {
  const cache = new Map()
  const requests = new Map()

  async function get(pubkey) {
    const connection = getConnection()
    if (!connection || !pubkey) return null
    if (cache.has(pubkey)) return cache.get(pubkey)
    const pending = requests.get(pubkey)
    if (pending) return pending

    let request
    request = Promise.resolve().then(async () => {
      try {
        const profile = await requestProfile(pubkey, connection)
        if (getConnection() !== connection || !isCurrentProfileLookup(requests, pubkey, request)) return null
        cache.set(pubkey, profile)
        onProfile?.(pubkey, profile, connection)
        return profile
      } catch (error) {
        if (getConnection() === connection && isCurrentProfileLookup(requests, pubkey, request)) {
          cache.set(pubkey, null)
          onError?.(error, pubkey, connection)
        }
        return null
      } finally {
        if (isCurrentProfileLookup(requests, pubkey, request)) requests.delete(pubkey)
      }
    })
    requests.set(pubkey, request)
    return request
  }

  return Object.freeze({
    get,
    getCached: pubkey => cache.get(pubkey),
    has: pubkey => cache.has(pubkey),
    hasPending: pubkey => requests.has(pubkey),
    invalidate: pubkey => invalidateProfileLookup(cache, requests, pubkey),
    clear() {
      cache.clear()
      requests.clear()
    }
  })
}

/** Retry Rust discovery, then query profile metadata again using a fresh request. */
export async function retryProfileDiscovery({ lookupCache, pubkey, retry }) {
  lookupCache.invalidate(pubkey)
  const onboarding = await retry()
  lookupCache.invalidate(pubkey)
  const profile = await lookupCache.get(pubkey)
  // A missing kind-0 event must not become a sticky null cache entry after
  // Rust onboarding has been retried; a later UI refresh can query again.
  if (!profile) lookupCache.invalidate(pubkey)
  return { onboarding, profile }
}
