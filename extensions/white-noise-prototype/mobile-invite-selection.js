/** Render manual invite admin choices and per-recipient results; selection and submit state stay in the sidebar. */
export function renderMobileInitialAdminChoices(target, pubkeys, {
  selected = new Set(),
  formatAddress = value => value,
  onToggle = () => {},
  enabled = false,
  documentRef = globalThis.document
} = {}) {
  target.replaceChildren()
  target.classList.toggle('hidden', !enabled)
  if (!enabled || !pubkeys.length) return
  const heading = documentRef.createElement('h2')
  heading.textContent = 'Review members and initial admins'
  const hint = documentRef.createElement('p')
  hint.textContent = 'Choose invitees who should have the admin role when they join.'
  target.append(heading, hint)
  for (const pubkey of pubkeys) {
    const label = documentRef.createElement('label')
    const checkbox = documentRef.createElement('input')
    checkbox.type = 'checkbox'
    checkbox.value = pubkey
    checkbox.checked = selected.has(pubkey)
    checkbox.setAttribute('aria-label', `Make ${formatAddress(pubkey)} an initial admin`)
    checkbox.addEventListener('change', () => onToggle(pubkey, checkbox.checked))
    const name = documentRef.createElement('span')
    name.textContent = `${formatAddress(pubkey)} · initial admin`
    label.append(checkbox, name)
    target.append(label)
  }
}

export function renderMobileInviteOutcomeResults(target, rows, documentRef = globalThis.document) {
  target.replaceChildren()
  const heading = documentRef.createElement('h2')
  heading.textContent = 'Invitation results'
  target.append(heading)
  if (!rows.length) {
    const empty = documentRef.createElement('p')
    empty.textContent = 'The runtime returned no per-contact outcome. Check group details before retrying.'
    target.append(empty)
  }
  for (const item of rows) {
    const row = documentRef.createElement('div')
    row.className = 'invite-outcome-row'
    const title = documentRef.createElement('strong')
    title.textContent = `${item.account || 'Contact'} · ${item.status}`
    const detail = documentRef.createElement('p')
    detail.textContent = item.detail
    row.append(title, detail)
    target.append(row)
  }
  target.classList.remove('hidden')
}
