// Keeps decoded history in memory. Each load lists the stored keys, which is cheap, and
// reads only the messages it has not seen, so changes made by another window are still
// picked up. A message ID always refers to the same content.

// Above this share of unseen messages, one read of everything is quicker.
const BULK_SHARE = 0.5

export function createHistoryCache(store, decode = value => value) {
  const cache = new Map()
  let loading = null

  async function read() {
    const keys = await store.keys()
    const missing = keys.filter(key => !cache.has(key))
    if (missing.length) {
      const found = missing.length > keys.length * BULK_SHARE
        ? await store.entries()
        : await store.rawEntries(missing)
      for (const [key, value] of found) {
        if (value !== undefined && !cache.has(key)) cache.set(key, decode(value))
      }
    }
    const present = new Set(keys)
    for (const key of [...cache.keys()]) if (!present.has(key)) cache.delete(key)
    return new Map(cache)
  }

  return {
    // Loads that overlap share one read.
    load() {
      loading ||= read().finally(() => { loading = null })
      return loading
    },
    forget(key) { cache.delete(key) }
  }
}
