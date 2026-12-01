const HEX_PUBKEY = /^[0-9a-f]{64}$/i

export function projectProfileSearchResults(events, excludedPubkeys = []) {
  const excluded = new Set((excludedPubkeys || []).filter(value => typeof value === 'string').map(value => value.toLowerCase()))
  const latestByPubkey = new Map()
  for (const event of events || []) {
    if (event?.kind !== 0 || typeof event.pubkey !== 'string' || !HEX_PUBKEY.test(event.pubkey)) continue
    const pubkey = event.pubkey.toLowerCase()
    if (excluded.has(pubkey)) continue
    const createdAt = Number.isSafeInteger(event.created_at) ? event.created_at : 0
    let profile
    try { profile = JSON.parse(event.content || '{}') }
    catch { continue }
    if (!profile || typeof profile !== 'object' || Array.isArray(profile)) continue
    const previous = latestByPubkey.get(pubkey)
    if (previous && previous.createdAt >= createdAt) continue
    const displayName = typeof profile.display_name === 'string' ? profile.display_name.trim() : ''
    const name = typeof profile.name === 'string' ? profile.name.trim() : ''
    const nip05 = typeof profile.nip05 === 'string' ? profile.nip05.trim() : ''
    latestByPubkey.set(pubkey, {
      createdAt,
      contact: { pubkey, displayName, name, nip05 }
    })
  }
  return [...latestByPubkey.values()]
    .sort((left, right) => right.createdAt - left.createdAt)
    .map(item => item.contact)
}
