import { createMobileChatEmptyState } from './mobile-chat-row.js'

/** Mount the mobile chat-home list and task-page slots; data and navigation stay in the sidebar. */
export function mountMobileChatHomeScreens(parent, documentRef = globalThis.document) {
  const template = documentRef.createElement('template')
  template.innerHTML = `<section id="incomingInvites" class="incoming-invites hidden" aria-live="polite"></section>
    <section id="inviteReviewView" class="invite-review-view hidden" role="region" aria-labelledby="inviteReviewTitle" tabindex="-1"></section>
    <section id="createGroupView" class="create-group-view main-subview hidden" role="region" aria-labelledby="createGroupTitle" tabindex="-1"><header class="view-heading"><button id="cancelCreateGroup" class="icon-button" type="button" aria-label="Back to chats">←</button><h1 id="createGroupTitle">New group</h1></header></section>
    <div class="section-heading mobile-chat-tabs"><div class="mobile-chat-view-tabs" role="tablist" aria-label="Chat views"><button id="chatTabChats" class="mobile-chat-tab selected" role="tab" aria-selected="true">Chats</button><button id="toggleArchived" class="mobile-chat-tab" role="tab" aria-selected="false">Archived</button><button id="chatTabGroups" class="mobile-chat-tab" role="tab" aria-selected="false">Groups</button></div><button id="manageFolders" class="mobile-chat-tab mobile-folder-shortcut" aria-label="Choose chat folder" title="Choose chat folder" aria-haspopup="menu" aria-expanded="false"><svg aria-hidden="true" viewBox="0 0 24 24" focusable="false"><path d="M3.5 7.5h6l2 2H20a1.5 1.5 0 0 1 1.5 1.5v6A1.5 1.5 0 0 1 20 18.5H5A1.5 1.5 0 0 1 3.5 17z"/><path d="m13.5 15.5 5-5 2 2-5 5-2.5.5z"/></svg></button><span id="chatSectionTitle" class="visually-hidden" tabindex="-1">Chats</span><div id="folderBar" class="folder-bar hidden" aria-label="Chat folders" role="menu"></div></div>
    <button id="newChat" class="mobile-compose-button" type="button" aria-haspopup="menu" aria-expanded="false" aria-label="New chat"><svg aria-hidden="true" viewBox="0 0 24 24" focusable="false"><path d="m15 5 4 4"/><path d="M4 20l4.5-.9L20 7.6 16.4 4 4.9 15.5 4 20z"/></svg></button>
    <div id="newChatMenu" class="new-chat-menu hidden" role="menu"><button class="menu-item" data-new-action="chat" role="menuitem"><svg aria-hidden="true" viewBox="0 0 24 24" focusable="false"><path d="M21 11.5a8.5 8.5 0 0 1-8.5 8.5 9 9 0 0 1-4-.9L3 21l1.9-4.8a9 9 0 0 1-.9-4.2A8.5 8.5 0 0 1 12.5 3h.5a8.5 8.5 0 0 1 8 8z"/></svg><span><strong>New chat</strong><small>Start a private chat with a contact</small></span></button><button class="menu-item" data-new-action="group" role="menuitem"><svg aria-hidden="true" viewBox="0 0 24 24" focusable="false"><circle cx="9" cy="8" r="3"/><path d="M3 20v-1a6 6 0 0 1 12 0v1M16 5a3 3 0 0 1 0 6M18 14a5 5 0 0 1 3 5v1"/></svg><span><strong>New group</strong><small>Start an encrypted group chat</small></span></button><button class="menu-item" data-new-action="keypackage" role="menuitem"><svg aria-hidden="true" viewBox="0 0 24 24" focusable="false"><path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M5 21h14"/></svg><span><strong>Set up invitations</strong><small>Let others invite you to a group</small></span></button></div>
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
