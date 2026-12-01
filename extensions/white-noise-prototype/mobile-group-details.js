/** Render mobile-style group summary and admin actions; data and mutations come from the sidebar. */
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
