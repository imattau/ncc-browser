import { createMobileChatEmptyState } from './mobile-chat-row.js'

/** Mount the mobile chat-home list and task-page slots; data and navigation stay in the sidebar. */
export function mountMobileChatHomeScreens(parent, documentRef = globalThis.document) {
  const template = documentRef.createElement('template')
  template.innerHTML = `<section id="incomingInvites" class="incoming-invites hidden" aria-live="polite"></section>
    <section id="inviteReviewView" class="invite-review-view hidden" role="region" aria-labelledby="inviteReviewTitle" tabindex="-1"></section>
    <section id="createGroupView" class="create-group-view main-subview hidden" role="region" aria-labelledby="createGroupTitle" tabindex="-1"><header class="view-heading"><button id="cancelCreateGroup" class="icon-button" type="button" aria-label="Back to chats">←</button><h1 id="createGroupTitle">New group</h1></header></section>
    <div class="section-heading"><span id="chatSectionTitle" tabindex="-1">Chats</span><button id="toggleArchived" class="text-button">Archived</button><button id="newChat" class="text-button" aria-haspopup="menu" aria-expanded="false">＋ New</button></div>
    <div id="folderBar" class="folder-bar" aria-label="Chat folders"></div>
    <div id="newChatMenu" class="new-chat-menu hidden" role="menu"><button class="menu-item" data-new-action="chat" role="menuitem"><span aria-hidden="true">◉</span><span><strong>New chat</strong><small>Start a private chat with a contact</small></span></button><button class="menu-item" data-new-action="group" role="menuitem"><span aria-hidden="true">＋</span><span><strong>New group</strong><small>Start an encrypted group chat</small></span></button><button class="menu-item" data-new-action="keypackage" role="menuitem"><span aria-hidden="true">↗</span><span><strong>Set up invitations</strong><small>Let others invite you to a group</small></span></button></div>
    <div id="chatList" class="chat-list"><div class="empty"><div class="empty-icon">◌</div><strong>Connect to get started</strong><p>Connect your browser account to load your chats.</p><button id="setupButton" class="primary">Open settings</button></div></div>
    <footer><span class="lock">▣</span> End-to-end encrypted chats</footer>`
  parent.append(template.content)
  return parent
}

/** Compose the mobile chat list after the shell has projected its matching chats. */
export function renderMobileChatList(list, chats, {
  emptyState,
  renderRow = () => null,
  documentRef = globalThis.document,
} = {}) {
  list.replaceChildren()
  if (!chats.length) {
    if (emptyState) list.append(createMobileChatEmptyState({ ...emptyState, documentRef }))
    return list
  }
  for (const chat of chats) {
    const row = renderRow(chat)
    if (row) list.append(row)
  }
  return list
}
