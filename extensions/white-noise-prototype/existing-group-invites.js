function toHex(bytes) {
  return [...bytes].map(byte => byte.toString(16).padStart(2, '0')).join('')
}

function groupMarker(groupInfo) {
  const groupId = groupInfo?.groupContext?.groupId
  if (!groupId) return null
  const epoch = groupInfo.groupContext.epoch
  return `ignored-group:${toHex(groupId)}:${String(epoch ?? 'unknown')}`
}

async function suppressInvite(client, suppressionStore, rumor, groupInfo = null) {
  const marker = groupMarker(groupInfo) || `ignored-rumor:${rumor.id}`
  if (suppressionStore) {
    await suppressionStore.setItem(marker, {
      type: 'ignored-invite',
      rumorId: rumor.id,
      groupEpoch: groupMarker(groupInfo)?.slice('ignored-group:'.length) || null,
      dismissedAt: Date.now()
    })
  }
  await client.invites.markAsRead(rumor.id)
}

/** Remove joined, dismissed, and no-longer-joinable unread welcomes. */
export async function discardInvitesForExistingGroups(client, invites, suppressionStore = null) {
  const existingGroups = new Set((await client.groups.loadAll()).map(group => group.idStr))
  const pending = []

  for (const rumor of invites) {
    if (suppressionStore && await suppressionStore.getItem(`ignored-rumor:${rumor.id}`)) {
      await client.invites.markAsRead(rumor.id)
      continue
    }
    let groupInfo = null
    try { groupInfo = await client.readInviteGroupInfo(rumor) } catch { /* Keep malformed invites visible for normal handling. */ }
    const groupId = groupInfo?.groupContext?.groupId
    const marker = groupMarker(groupInfo)
    if (marker && suppressionStore && await suppressionStore.getItem(marker)) {
      await client.invites.markAsRead(rumor.id)
      continue
    }
    const canJoin = client.canJoinInvite ? await client.canJoinInvite(rumor) : true
    if ((groupId && existingGroups.has(toHex(groupId))) || !canJoin) {
      await suppressInvite(client, suppressionStore, rumor, groupInfo)
      continue
    }
    pending.push(rumor)
  }

  return pending
}

/** Persist a user's dismissal so another gift-wrap of the same Welcome stays hidden. */
export async function dismissInvite(client, suppressionStore, rumor) {
  let groupInfo = null
  try { groupInfo = await client.readInviteGroupInfo(rumor) } catch { /* Fall back to the Welcome rumor ID. */ }
  await suppressInvite(client, suppressionStore, rumor, groupInfo)
}
