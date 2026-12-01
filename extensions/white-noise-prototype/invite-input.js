export function parseInviteAddresses(value, decodeAddress, ownPubkey = null) {
  const addresses = String(value ?? '').split(/[\s,]+/).filter(Boolean)
  if (!addresses.length) throw new Error('Paste at least one profile address.')
  const own = typeof ownPubkey === 'string' ? ownPubkey.toLowerCase() : null
  const seen = new Set()
  const pubkeys = []
  for (const address of addresses) {
    const pubkey = decodeAddress(address)
    if (typeof pubkey !== 'string' || !/^[0-9a-f]{64}$/i.test(pubkey)) {
      throw new Error('A profile address did not resolve to a valid public key.')
    }
    const canonical = pubkey.toLowerCase()
    if (own && canonical === own) throw new Error('This account is already in the group.')
    if (seen.has(canonical)) continue
    seen.add(canonical)
    pubkeys.push(canonical)
  }
  return pubkeys
}
