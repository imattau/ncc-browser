/** Render mobile-style group summary and admin actions; data and mutations come from the sidebar. */
export function mountMobileGroupDetailsView(parent, documentRef = globalThis.document) {
  parent.replaceChildren()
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

export function renderMobileGroupDetails(parent, group, details, {
  retentionLabel = value => String(value ?? 0),
  onEdit = () => {},
  onEnableMedia = () => {},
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
  const memberHeading = documentRef.createElement('h3')
  memberHeading.textContent = 'Members'
  parent.append(memberHeading)
}
