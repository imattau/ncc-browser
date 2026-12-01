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

export function filterInvitePubkeys(pubkeys, existingMemberIds = [], ownPubkey = '') {
  const excluded = new Set([...existingMemberIds, ownPubkey].filter(Boolean).map(value => String(value).toLowerCase()))
  const eligible = []
  const skipped = []
  for (const pubkey of pubkeys || []) {
    const value = String(pubkey || '').toLowerCase()
    if (!value || excluded.has(value)) skipped.push(pubkey)
    else {
      eligible.push(value)
      excluded.add(value)
    }
  }
  return { eligible, skipped }
}
