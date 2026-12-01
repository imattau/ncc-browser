/** Render one mobile-style group member row; the sidebar supplies profile and admin actions. */
export function renderMobileGroupMember(parent, member, {
  name,
  profile = null,
  canToggleAdmin = false,
  canRemove = false,
  onAvatar = () => {},
  onProfileLoad = () => {},
  onToggleAdmin = () => {},
  onRemove = () => {},
  documentRef = globalThis.document
} = {}) {
  const pubkey = member.member_id_hex
  const row = documentRef.createElement('div')
  row.className = 'member-row'
  const avatar = documentRef.createElement('span')
  avatar.className = 'chat-avatar member-avatar'
  onAvatar(avatar, profile, name.slice(0, 1).toUpperCase() || '•')
  const identity = documentRef.createElement('span')
  identity.className = 'member-identity'
  const label = documentRef.createElement('strong')
  label.textContent = member.is_self ? `${name} (you)` : name
  const key = documentRef.createElement('code')
  key.textContent = pubkey
  identity.append(label, key)
  const role = documentRef.createElement('span')
  role.textContent = `${member.is_admin ? 'Admin' : 'Member'}${member.device_count > 1 ? ` · ${member.device_count} devices` : ''}`
  row.append(avatar, identity, role)
  if (canToggleAdmin) {
    const admin = documentRef.createElement('button')
    admin.type = 'button'
    admin.className = 'text-button'
    admin.textContent = member.is_admin ? 'Remove admin' : 'Make admin'
    admin.setAttribute('aria-label', `${member.is_admin ? 'Remove admin access from' : 'Make'} ${name}${member.is_admin ? '' : ' an admin'}`)
    admin.addEventListener('click', () => onToggleAdmin())
    row.append(admin)
  }
  if (canRemove) {
    const remove = documentRef.createElement('button')
    remove.className = 'text-button member-remove'
    remove.type = 'button'
    remove.textContent = 'Remove'
    remove.setAttribute('aria-label', `Remove member ${name}`)
    remove.addEventListener('click', () => onRemove())
    row.append(remove)
  }
  Promise.resolve(onProfileLoad(pubkey)).catch(() => {})
  parent.append(row)
  return row
}
