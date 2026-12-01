/** Mount the mobile-style chat-folder management destination. */
export function mountMobileFolderManagerView(parent, documentRef = globalThis.document) {
  const template = documentRef.createElement('template')
  template.innerHTML = `<section id="folderManagerView" class="main-subview folder-manager-view hidden" role="region" aria-labelledby="folderManagerTitle" tabindex="-1">
    <header class="view-heading"><button id="closeFolderManager" class="icon-button" type="button" aria-label="Back to chats">←</button><div><h1 id="folderManagerTitle">Chat folders</h1><p id="folderManagerSubtitle">Organize your chats</p></div><button id="createFolderButton" class="icon-button" type="button" aria-label="Create folder">＋</button></header>
    <form id="folderEditorForm" class="folder-editor hidden">
      <label for="folderName">Name</label><input id="folderName" maxlength="40" placeholder="Folder name" required>
      <label for="folderDescription">Description</label><textarea id="folderDescription" maxlength="180" rows="3" placeholder="Optional description"></textarea>
      <label for="folderSort">Sort chats</label><select id="folderSort"><option value="recent">Most recent</option><option value="name">Name</option><option value="unread">Unread first</option></select>
      <label class="folder-show-empty"><input id="folderShowWhenEmpty" type="checkbox"><span>Show this folder when it is empty</span></label>
      <div class="invite-actions"><button id="cancelFolderEdit" class="secondary" type="button">Cancel</button><button id="saveFolderEdit" class="primary" type="submit">Save folder</button></div>
    </form>
    <div id="folderManagerList" class="folder-manager-list" aria-live="polite"></div>
  </section>`
  parent.append(template.content)
  return parent.querySelector('#folderManagerView')
}
