/** Create the mobile contact picker row; profile discovery and selection actions are injected. */
export function createMobileContactChoice(contact, {
  name,
  detail = contact.pubkey,
  selected = null,
  onSelect = () => {},
  onAvatar = () => {},
  documentRef = globalThis.document
} = {}) {
  const button = documentRef.createElement('button')
  button.type = 'button'
  button.className = 'contact-choice'
  const avatar = documentRef.createElement('span')
  avatar.className = 'chat-avatar'
  onAvatar(avatar, null, name.slice(0, 1).toUpperCase())
  const copy = documentRef.createElement('span')
  copy.className = 'contact-choice-copy'
  const strong = documentRef.createElement('strong')
  strong.textContent = name
  const small = documentRef.createElement('small')
  small.textContent = detail
  copy.append(strong, small)
  button.append(avatar, copy)
  button.dataset.pubkey = contact.pubkey
  button.dataset.fallback = name.slice(0, 1).toUpperCase()
  if (selected !== null) {
    button.setAttribute('aria-pressed', String(selected))
    button.classList.toggle('contact-choice-selected', selected)
  }
  button.addEventListener('click', () => onSelect(button))
  return button
}

export function renderMobileContactEmpty(list, text, documentRef = globalThis.document) {
  const empty = documentRef.createElement('div')
  empty.className = 'contacts-empty'
  empty.textContent = text
  list.replaceChildren(empty)
  return empty
}
