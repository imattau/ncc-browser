/** Consume downloaded plaintext only while its account/chat still owns the view. */
export async function consumeMediaDownloadResults(results, {
  isCurrent = () => true,
  onReady = () => true
} = {}) {
  if (typeof isCurrent !== 'function' || typeof onReady !== 'function') {
    throw new TypeError('Media-download lifecycle callbacks must be functions.')
  }
  const rows = Array.isArray(results) ? results : []
  let failed = 0
  let stale = false
  try {
    for (const [index, result] of rows.entries()) {
      if (!isCurrent()) { stale = true; break }
      if (result?.status !== 'ready') { failed += 1; continue }
      if (await onReady(result, index) === false) failed += 1
    }
    return { failed, stale }
  } finally {
    for (const result of rows) result?.data?.fill?.(0)
  }
}

/** Give each photo target a latest-request-wins token. */
export function createPhotoRequestGate() {
  const latestByTarget = new WeakMap()
  return {
    begin(target) {
      if ((typeof target !== 'object' && typeof target !== 'function') || target === null) {
        throw new TypeError('Photo request targets must be objects.')
      }
      const token = Symbol('photo-request')
      latestByTarget.set(target, token)
      return () => latestByTarget.get(target) === token
    },
    invalidate(target) {
      if (target && (typeof target === 'object' || typeof target === 'function')) latestByTarget.delete(target)
    }
  }
}

/** Replace cached photo URLs without retaining revoked entries. */
export function replacePhotoCacheEntry(cache, key, entry, revoke = URL.revokeObjectURL) {
  if (!(cache instanceof Map) || typeof revoke !== 'function') {
    throw new TypeError('Photo cache replacement requires a Map and revoke callback.')
  }
  const previous = cache.get(key)
  if (previous?.url && previous.url !== entry?.url) revoke(previous.url)
  if (entry) cache.set(key, entry)
  else cache.delete(key)
}

/** Assign a cached photo URL to an image-like target and release its old URL. */
export function assignPhotoUrl(target, url, revoke = URL.revokeObjectURL, isOwned = () => false) {
  if (!target?.dataset || typeof url !== 'string' || typeof revoke !== 'function') {
    throw new TypeError('Photo assignment requires a dataset target, URL, and revoke callback.')
  }
  const previous = target.dataset.imageUrl
  if (previous && previous !== url && !isOwned(previous)) revoke(previous)
  target.dataset.imageUrl = url
  return previous
}

/** Detach a photo target, revoking its URL only when no cache owns it. */
export function releasePhotoTarget(target, revoke = URL.revokeObjectURL, isOwned = () => false) {
  if (!target?.dataset || typeof revoke !== 'function' || typeof isOwned !== 'function') {
    throw new TypeError('Photo release requires a dataset target and lifecycle callbacks.')
  }
  const previous = target.dataset.imageUrl
  if (previous && !isOwned(previous)) revoke(previous)
  delete target.dataset.imageUrl
  target.style?.removeProperty?.('background-image')
  if ('src' in target) target.removeAttribute?.('src')
  return previous
}

/** Evict least-recently-used URLs only when no rendered media element still references them. */
export function pruneMediaUrlCache(cache, maxBytes, isUrlInUse, revoke = URL.revokeObjectURL) {
  if (!(cache instanceof Map) || !Number.isSafeInteger(maxBytes) || maxBytes < 0 ||
    typeof isUrlInUse !== 'function' || typeof revoke !== 'function') {
    throw new TypeError('Media cache pruning requires a Map, byte limit, usage check, and revoke callback.')
  }
  let bytes = [...cache.values()].reduce((sum, entry) => sum + (Number.isSafeInteger(entry?.size) && entry.size > 0 ? entry.size : 0), 0)
  for (const [key, entry] of cache) {
    if (bytes <= maxBytes) break
    if (isUrlInUse(entry.url)) continue
    cache.delete(key)
    bytes -= Number.isSafeInteger(entry?.size) && entry.size > 0 ? entry.size : 0
    revoke(entry.url)
  }
  return bytes
}

/** Check every rendered preview and download link that owns a cached URL. */
export function isMediaUrlInUse(documentRef, url) {
  if (!documentRef || typeof documentRef.querySelectorAll !== 'function' || typeof url !== 'string' || !url) return false
  return [...documentRef.querySelectorAll('img, video, audio, source, a[href], [style]')].some(element =>
    element.src === url || element.currentSrc === url || element.href === url || element.style?.backgroundImage?.includes(url))
}
