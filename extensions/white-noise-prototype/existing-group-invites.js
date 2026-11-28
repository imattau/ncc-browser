function toHex(bytes) {
  return [...bytes].map(byte => byte.toString(16).padStart(2, '0')).join('')
}

/** Remove unread welcomes for groups that are already present in this account. */
export async function discardInvitesForExistingGroups(client, invites) {
  const existingGroups = new Set((await client.groups.loadAll()).map(group => group.idStr))
  const pending = []

  for (const rumor of invites) {
    let groupInfo = null
    try { groupInfo = await client.readInviteGroupInfo(rumor) } catch { /* Keep malformed invites visible for normal handling. */ }
    const groupId = groupInfo?.groupContext?.groupId
    if (groupId && existingGroups.has(toHex(groupId))) {
      await client.invites.markAsRead(rumor.id)
      continue
    }
    pending.push(rumor)
  }

  return pending
}
