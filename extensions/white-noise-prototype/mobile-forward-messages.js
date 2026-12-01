/** Mount and render the mobile forward flow; account fencing and forwarding operations stay in the sidebar. */
export function mountMobileForwardMessagesView(parent, documentRef = globalThis.document) {
  parent.replaceChildren()
  const view = documentRef.createElement('section')
  view.id = 'forwardSelectedMessagesView'
  view.className = 'forward-message-view conversation-subview hidden'
  view.setAttribute('role', 'region')
  view.setAttribute('aria-labelledby', 'forwardSelectedMessagesTitle')
  view.tabIndex = -1
  parent.append(view)
  return view
}

export function mountMobileForwardMessages(parent, documentRef = globalThis.document) {
  const template = documentRef.createElement('template')
  template.innerHTML = `<header class="view-heading"><button id="cancelForwardSelectedMessages" type="button" class="icon-button" aria-label="Close forwarding">×</button><h1 id="forwardSelectedMessagesTitle">Forward messages</h1></header>
    <div class="forward-message-body"><p class="field-hint">Choose one or more chats. Messages and attachments are copied without the original sender or chat.</p>
      <label for="forwardTargetSearch">Search chats</label><input id="forwardTargetSearch" type="search" placeholder="Search chats" autocomplete="off">
      <div id="forwardTargetList" class="forward-target-list"></div><p id="forwardTargetEmpty" class="field-hint hidden"></p>
      <p id="forwardSelectedMessagesStatus" class="field-hint" role="status" aria-live="polite"></p>
      <div class="invite-actions"><button id="confirmForwardSelectedMessages" type="button" class="primary" disabled>Forward</button></div>
    </div>`
  parent.replaceChildren(template.content)
  return {
    parent,
    list: parent.querySelector('#forwardTargetList'),
    search: parent.querySelector('#forwardTargetSearch'),
    empty: parent.querySelector('#forwardTargetEmpty'),
    status: parent.querySelector('#forwardSelectedMessagesStatus'),
    submit: parent.querySelector('#confirmForwardSelectedMessages'),
    cancel: parent.querySelector('#cancelForwardSelectedMessages')
  }
}

export function renderMobileForwardTargets(elements, targets) {
  elements.list.replaceChildren()
  elements.search.value = ''
  elements.empty.classList.toggle('hidden', Boolean(targets.length))
  elements.empty.textContent = targets.length ? '' : 'No other chats are available.'
  elements.submit.disabled = !targets.length
  for (const target of targets) {
    const label = elements.list.ownerDocument.createElement('label')
    label.className = 'forward-target-choice'
    const checkbox = elements.list.ownerDocument.createElement('input')
    checkbox.type = 'checkbox'
    checkbox.value = target.idStr
    const name = elements.list.ownerDocument.createElement('span')
    name.textContent = target.name || 'Encrypted group'
    label.dataset.searchText = String(target.name || 'Encrypted group').toLocaleLowerCase()
    label.append(checkbox, name)
    elements.list.append(label)
  }
  elements.submit.textContent = 'Forward'
  elements.status.textContent = ''
}

export function filterMobileForwardTargets(elements, query = '') {
  const term = query.trim().toLocaleLowerCase()
  let visible = 0
  for (const row of elements.list.querySelectorAll('.forward-target-choice')) {
    const matches = !term || row.dataset.searchText.includes(term)
    row.classList.toggle('hidden', !matches)
    if (matches) visible += 1
  }
  const hasTargets = elements.list.querySelector('.forward-target-choice') !== null
  elements.empty.classList.toggle('hidden', visible > 0)
  if (!visible) elements.empty.textContent = hasTargets ? 'No chats match this search.' : 'No other chats are available.'
}
