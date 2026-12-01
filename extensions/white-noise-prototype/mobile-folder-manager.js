/** Mount the mobile-style chat-folder management destination. */
export function mountMobileFolderManagerView(parent, documentRef = globalThis.document) {
  const template = documentRef.createElement('template')
  template.innerHTML = `<section id="folderManagerView" class="main-subview folder-manager-view hidden" role="region" aria-labelledby="folderManagerTitle" tabindex="-1">
    <header class="view-heading"><button id="closeFolderManager" class="icon-button" type="button" aria-label="Back to chats">←</button><div><h1 id="folderManagerTitle">Chat folders</h1><p>Organize your chats</p></div><button id="createFolderButton" class="icon-button" type="button" aria-label="Create folder" aria-expanded="false">＋</button></header>
    <form id="createFolderForm" class="folder-create-form hidden"><input id="newFolderName" maxlength="40" placeholder="Folder name" aria-label="Folder name" required><button class="primary" type="submit">Create</button></form>
    <div id="folderManagerList" class="folder-manager-list" aria-live="polite"></div>
  </section>`
  parent.append(template.content)
  return parent.querySelector('#folderManagerView')
}
