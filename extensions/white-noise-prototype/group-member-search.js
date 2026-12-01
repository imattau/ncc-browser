export function memberMatchesSearch(member, profile, query) {
  const normalizedQuery = String(query || '').trim().toLocaleLowerCase()
  if (!normalizedQuery) return true
  const name = String(member?.display_name || profile?.name || '').toLocaleLowerCase()
  const publicKey = String(member?.member_id_hex || '').toLocaleLowerCase()
  return name.includes(normalizedQuery) || publicKey.includes(normalizedQuery)
}
