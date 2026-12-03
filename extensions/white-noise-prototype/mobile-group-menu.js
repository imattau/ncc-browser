/** Mount and project the mobile group action menu; capability reads and action dispatch stay in the sidebar. */
export function mountMobileGroupMenu(parent, documentRef = globalThis.document) {
  const template = documentRef.createElement('template')
  template.innerHTML = `<button data-group-action="details" role="menuitem">Group details</button>
    <button data-group-action="shared-media" role="menuitem">Shared media</button>
    <button data-group-action="rename" role="menuitem">Rename group</button>
    <button data-group-action="pin" role="menuitem">Pin chat</button>
    <button data-group-action="mute" role="menuitem">Mute notifications</button>
    <button data-group-action="unread" role="menuitem">Mark as unread</button>
    <button data-group-action="folder" role="menuitem">Move to folder</button>
    <button data-group-action="move-up" role="menuitem">Move up</button>
    <button data-group-action="move-down" role="menuitem">Move down</button>
    <button data-group-action="archive" role="menuitem">Archive chat</button>
    <button data-group-action="clear" role="menuitem">Clear local history</button>
    <button data-group-action="delete" role="menuitem">Delete local chat</button>
    <button data-group-action="leave" role="menuitem">Leave group</button>`
  parent.replaceChildren(template.content)
  return parent
}

export function renderMobileGroupMenu(menu, group, { isMarmotApp = false, canRename = !isMarmotApp } = {}) {
  const labels = {
    pin: group.pinned ? 'Unpin chat' : 'Pin chat',
    mute: group.muted ? 'Unmute notifications' : 'Mute notifications',
    unread: group.unread ? 'Mark as read' : 'Mark as unread',
    archive: group.archived ? 'Restore chat' : 'Archive chat'
  }
  for (const [action, label] of Object.entries(labels)) {
    const button = menu.querySelector(`[data-group-action="${action}"]`)
    if (button) button.textContent = label
  }
  menu.querySelector('[data-group-action="shared-media"]')?.classList.remove('hidden')
  menu.querySelector('[data-group-action="clear"]')?.classList.toggle('hidden', isMarmotApp)
  menu.querySelector('[data-group-action="delete"]')?.classList.toggle('hidden', !isMarmotApp)
  menu.querySelector('[data-group-action="rename"]')?.classList.toggle('hidden', !canRename)
}
