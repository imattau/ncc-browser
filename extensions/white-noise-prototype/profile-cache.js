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
export function createProfileLookupCache({
  getConnection,
  requestProfile,
  onProfile,
  onError,
  now = Date.now,
  negativeTtlMs = 60_000,
  profileTtlMs = 300_000
}) {
  if (typeof now !== 'function') throw new TypeError('A profile-cache clock is required.')
  if (!Number.isFinite(negativeTtlMs) || negativeTtlMs < 0) {
    throw new RangeError('The missing-profile cache lifetime must be a non-negative number.')
  }
  if (!Number.isFinite(profileTtlMs) || profileTtlMs < 0) {
    throw new RangeError('The profile-cache lifetime must be a non-negative number.')
  }
  const cache = new Map()
  const requests = new Map()

  function readCached(pubkey) {
    const entry = cache.get(pubkey)
    if (!entry) return { found: false }
    if (entry.expiresAt !== null && entry.expiresAt <= now()) {
      cache.delete(pubkey)
      return { found: false }
    }
    return { found: true, profile: entry.profile }
  }

  async function get(pubkey) {
    const connection = getConnection()
    if (!connection || !pubkey) return null
    const cached = readCached(pubkey)
    if (cached.found) return cached.profile
    const pending = requests.get(pubkey)
    if (pending) return pending

    let request
    request = Promise.resolve().then(async () => {
      try {
        const profile = await requestProfile(pubkey, connection)
        if (getConnection() !== connection || !isCurrentProfileLookup(requests, pubkey, request)) return null
        cache.set(pubkey, {
          profile,
          expiresAt: profile ? (profile.pictureDataUrl ? null : now() + profileTtlMs) : now() + negativeTtlMs
        })
        onProfile?.(pubkey, profile, connection)
        return profile
      } catch (error) {
        if (getConnection() === connection && isCurrentProfileLookup(requests, pubkey, request)) {
          cache.set(pubkey, { profile: null, expiresAt: now() + negativeTtlMs })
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
    getCached: pubkey => readCached(pubkey).profile ?? null,
    has: pubkey => readCached(pubkey).found,
    hasPending: pubkey => requests.has(pubkey),
    invalidate: pubkey => invalidateProfileLookup(cache, requests, pubkey),
    clear() {
      cache.clear()
      requests.clear()
    }
  })
}

/** Retry Rust discovery, then query profile metadata again using a fresh request. */
export async function retryProfileDiscovery({ lookupCache, pubkey, retry, isCurrent = () => true }) {
  lookupCache.invalidate(pubkey)
  const onboarding = await retry()
  if (!isCurrent()) {
    lookupCache.invalidate(pubkey)
    return { onboarding: null, profile: null, stale: true }
  }
  lookupCache.invalidate(pubkey)
  const profile = await lookupCache.get(pubkey)
  if (!isCurrent()) {
    lookupCache.invalidate(pubkey)
    return { onboarding: null, profile: null, stale: true }
  }
  // A missing kind-0 event must not become a sticky null cache entry after
  // Rust onboarding has been retried; a later UI refresh can query again.
  if (!profile) lookupCache.invalidate(pubkey)
  return { onboarding, profile }
}
