export function mergeInviteSelections(currentValue, selectedPubkeys) {
  const addresses = String(currentValue || '').split(/[\s,;]+/).filter(Boolean)
  const seen = new Set(addresses.map(value => value.toLowerCase()))
  for (const pubkey of selectedPubkeys || []) {
    const key = String(pubkey || '').trim()
    if (!key || seen.has(key.toLowerCase())) continue
    addresses.push(key)
    seen.add(key.toLowerCase())
  }
  return addresses.join('\n')
}
