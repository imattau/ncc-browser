export function parseFolderParticipantInput(value, decodeAddress = defaultDecode) {
  const addresses = String(value || '').split(/[\s,]+/).filter(Boolean)
  if (addresses.length > 64) throw new Error('Add at most 64 participant public keys.')

  const keys = new Set()
  for (const address of addresses) {
    let key = null
    try { key = decodeAddress(address) } catch {}
    if (typeof key !== 'string' || !/^[0-9a-f]{64}$/i.test(key)) {
      throw new Error('Enter a valid npub or 64-character public key for each participant.')
    }
    keys.add(key.toLowerCase())
  }
  return [...keys]
}

function defaultDecode(value) {
  return /^[0-9a-f]{64}$/i.test(value) ? value : null
}
