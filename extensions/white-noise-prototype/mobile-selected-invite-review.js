/** Render the mobile selected-member review; selection and initial-admin state stay in the sidebar. */
export function renderMobileSelectedInviteReview(parent, members, {
  canChooseAdmins = false,
  onAvatar = () => {},
  onToggleAdmin = () => {},
  onRemove = () => {},
  documentRef = globalThis.document
} = {}) {
  parent.replaceChildren()
  const heading = documentRef.createElement('h2')
  heading.textContent = 'Selected members'
  const hint = documentRef.createElement('p')
  hint.textContent = canChooseAdmins
    ? 'Remove anyone you do not want to invite. Choose initial admins for the group.'
    : 'Remove anyone you do not want to invite.'
  parent.append(heading, hint)
  for (const member of members) {
    const row = documentRef.createElement('div')
    row.className = 'selected-invite-row'
    const avatar = documentRef.createElement('span')
    avatar.className = 'chat-avatar'
    onAvatar(avatar, member.profile, member.name.slice(0, 1).toUpperCase() || '•')
    const copy = documentRef.createElement('span')
    copy.className = 'selected-invite-copy'
    const label = documentRef.createElement('strong')
    label.textContent = member.name
    const address = documentRef.createElement('code')
    address.textContent = member.address
    copy.append(label, address)
    row.append(avatar, copy)
    if (canChooseAdmins) {
      const adminLabel = documentRef.createElement('label')
      adminLabel.className = 'selected-invite-admin'
      const admin = documentRef.createElement('input')
      admin.type = 'checkbox'
      admin.checked = member.isAdmin
      admin.setAttribute('aria-label', `Make ${member.name} an initial admin`)
      admin.addEventListener('change', () => onToggleAdmin(member.pubkey, admin.checked))
      const adminText = documentRef.createElement('span')
      adminText.textContent = 'Admin'
      adminLabel.append(admin, adminText)
      row.append(adminLabel)
    }
    const remove = documentRef.createElement('button')
    remove.type = 'button'
    remove.className = 'text-button'
    remove.textContent = 'Remove'
    remove.setAttribute('aria-label', `Remove ${member.name} from selected members`)
    remove.addEventListener('click', () => onRemove(member.pubkey))
    row.append(remove)
    parent.append(row)
  }
}
