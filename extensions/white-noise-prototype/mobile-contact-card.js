/** Render a verified shared-contact card; address validation and clipboard access stay in the shell. */
export function renderMobileContactCard(parent, npub, { onCopy = () => {}, documentRef = globalThis.document } = {}) {
  const card = documentRef.createElement('div')
  card.className = 'contact-card'
  const title = documentRef.createElement('strong')
  title.textContent = 'Shared contact'
  const address = documentRef.createElement('code')
  address.textContent = `${npub.slice(0, 18)}…${npub.slice(-8)}`
  const copy = documentRef.createElement('button')
  copy.type = 'button'
  copy.className = 'secondary contact-copy'
  copy.textContent = 'Copy profile address'
  copy.addEventListener('click', () => onCopy(npub))
  card.append(title, address, copy)
  parent.append(card)
  return card
}
