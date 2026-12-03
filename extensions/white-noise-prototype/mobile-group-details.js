import { groupRetentionLabel } from './mobile-group-settings.js'

/** Render mobile-style group summary and admin actions; data and mutations come from the sidebar. */
export function mountMobileGroupDetailsView(parent, documentRef = globalThis.document) {
  const view = documentRef.createElement('section')
  view.id = 'groupDetailsView'
  view.className = 'group-details-view conversation-subview hidden'
  view.setAttribute('role', 'region')
  view.setAttribute('aria-labelledby', 'groupDetailsTitle')
  view.tabIndex = -1
  const heading = documentRef.createElement('header')
  heading.className = 'view-heading'
  const back = documentRef.createElement('button')
  back.id = 'closeGroupDetails'
  back.className = 'icon-button'
  back.type = 'button'
  back.setAttribute('aria-label', 'Back')
  back.title = 'Back'
  back.textContent = '←'
  const title = documentRef.createElement('h1')
  title.id = 'groupDetailsTitle'
  title.textContent = 'Group details'
  heading.append(back, title)
  const content = documentRef.createElement('div')
  content.id = 'groupDetailsContent'
  view.append(heading, content)
  parent.append(view)
  return { view, back, title, content }
}

/** Mount the mobile member roster's search and empty states around injected member rows. */
export function mountMobileGroupMemberList(parent, members, {
  matches = () => true,
  renderMember = () => {},
  documentRef = globalThis.document
} = {}) {
  const heading = documentRef.createElement('h3')
  heading.textContent = 'Members'
  const search = documentRef.createElement('input')
  search.type = 'search'
  search.className = 'member-search'
  search.placeholder = 'Search members'
  search.setAttribute('aria-label', 'Search group members')
  const list = documentRef.createElement('div')
  list.className = 'group-member-list'
  list.setAttribute('aria-live', 'polite')
  const render = () => {
    const filtered = members.filter(member => matches(member, search.value))
    list.replaceChildren()
    if (!filtered.length) {
      const empty = documentRef.createElement('p')
      empty.className = 'field-hint'
      empty.textContent = search.value.trim() ? 'No members match this search.' : 'No members are available.'
      list.append(empty)
      return
    }
    for (const member of filtered) renderMember(list, member)
  }
  search.addEventListener('input', render)
  render()
  parent.append(heading, search, list)
  return { heading, search, list, render }
}

export function renderMobileGroupDetails(parent, group, details, {
  retentionLabel = groupRetentionLabel,
  onEdit = () => {},
  onEnableMedia = () => {},
  onRetryHydration = null,
  documentRef = globalThis.document
} = {}) {
  const addDetail = (label, value) => {
    const row = documentRef.createElement('div')
    row.className = 'detail-row'
    const heading = documentRef.createElement('strong')
    heading.textContent = label
    const text = documentRef.createElement('span')
    text.textContent = value
    row.append(heading, text)
    parent.append(row)
  }
  if (details.recoveryRequired) {
    addDetail('Status', 'Group recovery required')
    addDetail('Reason', String(details.hydration_quarantine_reason || 'Group state could not be loaded.').replaceAll('_', ' '))
    if (details.hydration_quarantine_reason === 'rewind_restore_failed' || !onRetryHydration) {
      addDetail('Next step', 'Reconnect this account to restore the saved group state.')
    } else {
      const retry = documentRef.createElement('button')
      retry.type = 'button'
      retry.className = 'secondary full'
      retry.textContent = 'Retry group recovery'
      retry.addEventListener('click', () => onRetryHydration(retry))
      parent.append(retry)
    }
    return
  }
  addDetail('Group', details.name || group.name)
  addDetail('Description', details.description || 'No description')
  addDetail('Members', String(details.member_count))
  addDetail('Relays', (details.relays || []).join(', ') || 'No group relays')
  addDetail('Disappearing messages', retentionLabel(details.retention_seconds))
  addDetail('Encrypted media', details.media_enabled
    ? `Enabled · ${(details.media_locator_kinds || []).join(', ') || 'configured group policy'}`
    : 'Not enabled for this group')
  if (details.self_is_admin) {
    const edit = documentRef.createElement('button')
    edit.type = 'button'
    edit.className = 'secondary full'
    edit.textContent = 'Edit group details'
    edit.addEventListener('click', onEdit)
    parent.append(edit)
  }
  if (!details.media_enabled && details.self_is_admin) {
    const enable = documentRef.createElement('button')
    enable.type = 'button'
    enable.className = 'secondary full'
    enable.textContent = 'Enable encrypted photos and files'
    enable.addEventListener('click', onEnableMedia)
    parent.append(enable)
  }
}
