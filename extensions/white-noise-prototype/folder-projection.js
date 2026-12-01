/** Keep empty folders out of the quick filter unless their owner chose to show them. */
export function visibleChatFolders(folders, chats) {
  return folders.filter(folder => folder.showWhenEmpty || chats.some(chat => chat.folderId === folder.id))
}

/** Clear a deleted folder from the already-loaded sidebar chat projection. */
export function removeDeletedFolderAssignment(chats, folderId) {
  return chats.map(chat => chat.folderId === folderId ? { ...chat, folderId: null } : chat)
}

/** Apply the mobile folder's sort while retaining the chat-list's stable order as its tie-breaker. */
export function sortChatsForFolder(chats, folder) {
  return [...chats].sort((left, right) => {
    if (folder?.sort === 'name') return (left.name || '').localeCompare(right.name || '')
    if (folder?.sort === 'unread' && left.unread !== right.unread) return Number(right.unread) - Number(left.unread)
    return Number(right.pinned) - Number(left.pinned) || left.order - right.order
  })
}
