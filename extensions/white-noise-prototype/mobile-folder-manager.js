import { chatMatchesFolder, folderRuleSummary } from './folder-projection.js'

/** Own the mobile folder editor's basic/advanced form projection. */
export function createMobileFolderEditor(root, { smartFolderTreeUi, normalizeRule } = {}) {
  if (!root || typeof root.querySelector !== 'function') throw new TypeError('A mobile folder editor root is required.')
  const field = id => {
    const element = root.querySelector(`#${id}`)
    if (!element) throw new Error(`The mobile folder editor is missing ${id}.`)
    return element
  }
  const folderManagerList = field('folderManagerList')
  const createButton = field('createFolderButton')
  const form = field('folderEditorForm')
  const title = field('folderManagerTitle')
  const subtitle = field('folderManagerSubtitle')
  const ruleEditor = field('folderRuleEditor')
  const advancedSection = field('smartFolderEditorSection')
  const modeButton = field('toggleFolderRuleMode')
  let advanced = false

  const setAdvanced = (value, { resetTree = false } = {}) => {
    advanced = Boolean(value)
    ruleEditor.classList.toggle('hidden', advanced)
    advancedSection.classList.toggle('hidden', !advanced)
    modeButton.textContent = advanced ? 'Use basic filters' : 'Use advanced filters'
    modeButton.setAttribute('aria-expanded', String(advanced))
    if (resetTree) smartFolderTreeUi?.setFilter(null)
  }

  return Object.freeze({
    get advanced() { return advanced },
    open(folder = null) {
      title.textContent = folder ? 'Edit folder' : 'New folder'
      subtitle.textContent = folder ? (folder.name || 'Chat folder') : 'Choose a name and how chats appear'
      folderManagerList.classList.add('hidden')
      createButton.classList.add('hidden')
      form.classList.remove('hidden')
      field('folderName').value = folder?.name || ''
      field('folderDescription').value = folder?.description || ''
      field('folderSort').value = ['recent', 'name', 'unread'].includes(folder?.sort) ? folder.sort : 'recent'
      field('folderShowWhenEmpty').checked = Boolean(folder?.showWhenEmpty)
      const rule = folder?.rule || {}
      const advancedFilter = normalizeRule?.(rule)?.smartFilter || null
      setAdvanced(Boolean(advancedFilter))
      smartFolderTreeUi?.setFilter(advancedFilter)
      field('folderKeyword').value = typeof rule.keyword === 'string' ? rule.keyword : ''
      field('folderIncludeAll').checked = Boolean(rule.includeAll)
      field('folderUnreadOnly').checked = Boolean(rule.unreadOnly)
      field('folderMentionsOnly').checked = Boolean(rule.mentionsOnly)
      field('folderDraftOnly').checked = Boolean(rule.draftOnly)
      field('folderPendingSendOnly').checked = Boolean(rule.pendingSendOnly)
      field('folderGroupsOnly').checked = Boolean(rule.groupsOnly)
      field('folderDirectChatsOnly').checked = Boolean(rule.directChatsOnly)
      field('folderPinnedOnly').checked = Boolean(rule.pinnedOnly)
      field('folderArchivedOnly').checked = Boolean(rule.archivedOnly)
      field('folderIncludeMuted').checked = Boolean(rule.includeMuted)
      field('folderParticipants').value = Array.isArray(rule.participantPubkeys) ? rule.participantPubkeys.join('\n') : ''
      field('folderParticipantMode').value = ['ANY_OF', 'ALL_OF', 'EXCLUDES'].includes(rule.participantMode) ? rule.participantMode : 'ANY_OF'
      field('folderParticipantNot').checked = Boolean(rule.participantNot)
      field('folderName').focus()
    },
    setAdvanced,
    close() {
      form.classList.add('hidden')
      folderManagerList.classList.remove('hidden')
      createButton.classList.remove('hidden')
      title.textContent = 'Chat folders'
      subtitle.textContent = 'Organize your chats'
    }
  })
}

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
      <fieldset id="folderRuleEditor" class="folder-rules"><legend>Automatically include chats</legend>
        <label><span>Title or description contains</span><input id="folderKeyword" maxlength="256" placeholder="Optional keyword"></label>
        <label><input id="folderIncludeAll" type="checkbox"><span>All chats</span></label>
        <label><input id="folderUnreadOnly" type="checkbox"><span>Unread chats</span></label>
        <label><input id="folderMentionsOnly" type="checkbox"><span>Unread mentions</span></label>
        <label><input id="folderDraftOnly" type="checkbox"><span>Chats with drafts</span></label>
        <label><input id="folderPendingSendOnly" type="checkbox"><span>Chats with pending sends</span></label>
        <label><input id="folderGroupsOnly" type="checkbox"><span>Group chats</span></label>
        <label><input id="folderDirectChatsOnly" type="checkbox"><span>Direct chats</span></label>
        <label><input id="folderPinnedOnly" type="checkbox"><span>Pinned chats</span></label>
        <label><input id="folderArchivedOnly" type="checkbox"><span>Archived chats</span></label>
        <label><input id="folderIncludeMuted" type="checkbox"><span>Include muted chats</span></label>
        <label for="folderParticipants">Group participants</label>
        <textarea id="folderParticipants" maxlength="4608" rows="3" placeholder="npub or 64-character key, separated by commas or spaces"></textarea>
        <label for="folderParticipantMode">Match people</label>
        <select id="folderParticipantMode"><option value="ANY_OF">Any selected person</option><option value="ALL_OF">All selected people</option><option value="EXCLUDES">Exclude selected people</option></select>
        <label><input id="folderParticipantNot" type="checkbox"><span>Invert this people condition</span></label>
        <p class="field-hint">Choose how the selected people match. Up to 64 keys.</p>
      </fieldset>
      <button id="toggleFolderRuleMode" class="secondary" type="button">Use advanced filters</button>
      <section id="smartFolderEditorSection" class="smart-folder-editor hidden" aria-label="Advanced automatic chat filters">
        <p class="field-hint">Build a nested rule. Groups combine with AND or OR; each condition can be inverted.</p>
        <div id="smartFolderTreeEditor"></div>
      </section>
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

/** Populate the folder-assignment select with the mobile folder choices. */
export function renderMobileFolderAssignmentOptions(select, folders, selectedFolderId = '', {
  documentRef = globalThis.document
} = {}) {
  select.replaceChildren()
  const addOption = (id, label) => {
    const option = documentRef.createElement('option')
    option.value = id
    option.textContent = label
    select.append(option)
  }
  addOption('', 'No folder')
  for (const folder of folders) addOption(folder.id, folder.name)
  select.value = selectedFolderId || ''
  return select
}

/** Render the folder list with browser-native mobile cards and injected actions. */
export function renderMobileFolderManagerList(parent, folders, chats, {
  onEdit = () => {},
  onDelete = () => {},
  onRestoreDefaults = () => {},
  missingDefaults = false,
  nativeSmartFolderMatchIds = new Map(),
  documentRef = globalThis.document
} = {}) {
  parent.replaceChildren()
  if (!folders.length) {
    const empty = documentRef.createElement('p')
    empty.className = 'field-hint'
    empty.textContent = 'Create folders to organize your chats.'
    parent.append(empty)
  }

  for (const folder of folders) {
    const row = documentRef.createElement('article')
    row.className = 'folder-manager-row'
    const copy = documentRef.createElement('div')
    copy.className = 'folder-manager-copy'
    const name = documentRef.createElement('strong')
    name.textContent = folder.name
    const localMatches = chats.filter(chat => chatMatchesFolder(folder, chat))
    const nativeIds = nativeSmartFolderMatchIds.get(folder.id)
    const count = nativeIds instanceof Set
      ? new Set([
        ...nativeIds,
        ...localMatches.map((chat, index) => String(chat.idStr || chat.id || chat.row?.group_id_hex || `row:${index}`).toLowerCase())
      ]).size
      : localMatches.length
    const summary = documentRef.createElement('small')
    const rules = folderRuleSummary(folder)
    summary.textContent = `${count} ${count === 1 ? 'chat' : 'chats'}${folder.description ? ` · ${folder.description}` : ''}${rules ? ` · Filters: ${rules}` : ''}`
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

  if (missingDefaults) {
    const restore = documentRef.createElement('button')
    restore.type = 'button'
    restore.className = 'secondary folder-restore-defaults'
    restore.textContent = 'Restore default folders'
    restore.setAttribute('aria-label', 'Restore missing default folders')
    restore.addEventListener('click', () => onRestoreDefaults(restore))
    parent.append(restore)
  }
}

/** Render the home-screen folder chips; folder visibility and selection stay in the shell. */
export function renderMobileFolderBar(bar, folders, selectedId, {
  hidden = false,
  onSelect = () => {},
  onManage = () => {},
  documentRef = globalThis.document,
} = {}) {
  bar.replaceChildren()
  bar.classList.toggle('hidden', hidden)
  if (hidden) return bar
  const addFilter = (id, label) => {
    const button = documentRef.createElement('button')
    button.type = 'button'
    button.className = 'folder-menu-item'
    button.setAttribute('role', 'menuitemradio')
    button.setAttribute('aria-checked', String(selectedId === id))
    button.textContent = label
    button.addEventListener('click', () => onSelect(id))
    bar.append(button)
  }
  addFilter('all', 'All')
  for (const folder of folders) addFilter(folder.id, folder.name)
  const manage = documentRef.createElement('button')
  manage.type = 'button'
  manage.className = 'folder-menu-item folder-menu-manage'
  manage.setAttribute('role', 'menuitem')
  manage.textContent = 'Manage folders'
  manage.addEventListener('click', onManage)
  bar.append(manage)
  return bar
}
