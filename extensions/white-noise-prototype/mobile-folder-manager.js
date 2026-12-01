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

/** Mount the mobile-style folder-assignment dialog beside the folder destination. */
export function mountMobileFolderAssignmentDialog(parent, documentRef = globalThis.document) {
  const backdrop = documentRef.createElement('div')
  backdrop.id = 'folderAssignmentDialog'
  backdrop.className = 'modal-backdrop hidden'

  const form = documentRef.createElement('form')
  form.id = 'folderAssignmentForm'
  form.className = 'modal-card'
  form.setAttribute('role', 'dialog')
  form.setAttribute('aria-modal', 'true')
  form.setAttribute('aria-labelledby', 'folderAssignmentTitle')
  form.tabIndex = -1

  const title = documentRef.createElement('h2')
  title.id = 'folderAssignmentTitle'
  title.textContent = 'Move chat to folder'

  const label = documentRef.createElement('label')
  label.setAttribute('for', 'folderAssignmentSelect')
  label.textContent = 'Folder'

  const select = documentRef.createElement('select')
  select.id = 'folderAssignmentSelect'

  const actions = documentRef.createElement('div')
  actions.className = 'invite-actions'
  const cancel = documentRef.createElement('button')
  cancel.id = 'cancelFolderAssignment'
  cancel.type = 'button'
  cancel.className = 'secondary'
  cancel.textContent = 'Cancel'
  const save = documentRef.createElement('button')
  save.type = 'submit'
  save.className = 'primary'
  save.textContent = 'Save'
  actions.append(cancel, save)

  form.append(title, label, select, actions)
  backdrop.append(form)
  parent.append(backdrop)
  return backdrop
}

/** Render the folder list with browser-native mobile cards and injected actions. */
export function renderMobileFolderManagerList(parent, folders, chats, {
  onEdit = () => {},
  onDelete = () => {},
  documentRef = globalThis.document
} = {}) {
  parent.replaceChildren()
  if (!folders.length) {
    const empty = documentRef.createElement('p')
    empty.className = 'field-hint'
    empty.textContent = 'Create folders to organize your chats.'
    parent.append(empty)
    return
  }

  for (const folder of folders) {
    const row = documentRef.createElement('article')
    row.className = 'folder-manager-row'
    const copy = documentRef.createElement('div')
    copy.className = 'folder-manager-copy'
    const name = documentRef.createElement('strong')
    name.textContent = folder.name
    const count = chats.filter(chat => chat.folderId === folder.id).length
    const summary = documentRef.createElement('small')
    summary.textContent = `${count} ${count === 1 ? 'chat' : 'chats'}${folder.description ? ` · ${folder.description}` : ''}`
    copy.append(name, summary)

    const edit = documentRef.createElement('button')
    edit.type = 'button'
    edit.className = 'secondary'
    edit.textContent = 'Edit'
    edit.setAttribute('aria-label', `Edit ${folder.name}`)
    edit.dataset.folderEdit = folder.id
    edit.addEventListener('click', () => onEdit(folder.id))

    const remove = documentRef.createElement('button')
    remove.type = 'button'
    remove.className = 'secondary'
    remove.textContent = 'Delete'
    remove.setAttribute('aria-label', `Delete ${folder.name}`)
    remove.addEventListener('click', () => onDelete(folder.id, remove))

    row.append(copy, edit, remove)
    parent.append(row)
  }
}
