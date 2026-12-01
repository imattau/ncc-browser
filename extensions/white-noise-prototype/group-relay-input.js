export function sameRelaySet(left, right) {
  if (!Array.isArray(left) || !Array.isArray(right)) return false
  const normalize = relay => {
    try {
      const url = new URL(relay)
      return url.pathname === '/' && !url.search ? url.toString().replace(/\/$/, '') : url.toString()
    } catch {
      return relay
    }
  }
  const leftSet = new Set(left.map(normalize))
  const rightSet = new Set(right.map(normalize))
  return leftSet.size === rightSet.size && [...leftSet].every(relay => rightSet.has(relay))
}

export function groupRelayListFromInput(value) {
  const entries = String(value || '').split(/\r?\n/).map(relay => relay.trim()).filter(Boolean)
  const relays = [...new Set(entries.map(value => {
    let url
    try { url = new URL(value) } catch { throw new Error(`Invalid relay URL: ${value}`) }
    if (url.protocol !== 'wss:' || !url.hostname || url.username || url.password || url.hash) {
      throw new Error(`Relay must be a wss:// URL without credentials or a fragment: ${value}`)
    }
    const normalized = url.toString()
    return url.pathname === '/' && !url.search ? normalized.replace(/\/$/, '') : normalized
  }))]
  if (!relays.length || relays.length > 16) throw new Error('Choose between 1 and 16 group relays.')
  if (relays.some(relay => new TextEncoder().encode(relay).byteLength > 512)) {
    throw new Error('A group relay URL exceeds the 512-byte limit.')
  }
  return relays
}
