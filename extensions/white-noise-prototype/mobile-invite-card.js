function element(documentRef, tag, className, text) {
  const node = documentRef.createElement(tag)
  if (className) node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

export function createMobileInviteSectionHeader(count, {
  documentRef = globalThis.document,
  onDismissAll = () => {}
} = {}) {
  if (!Number.isSafeInteger(count) || count < 1) throw new TypeError('At least one invitation is required.')
  const header = element(documentRef, 'div', 'incoming-invite-header')
  const heading = element(documentRef, 'strong', 'incoming-heading', count === 1 ? 'NEW INVITATION' : `${count} NEW INVITATIONS`)
  const dismiss = element(documentRef, 'button', 'text-button dismiss-all-invites', 'Dismiss all')
  dismiss.type = 'button'
  dismiss.addEventListener('click', () => onDismissAll(dismiss))
  header.append(heading, dismiss)
  return header
}

export function createMobileInviteCard({
  documentRef = globalThis.document,
  title,
  detail,
  actionLabel = 'Review invitation',
  onAction = () => {}
} = {}) {
  const card = element(documentRef, 'article', 'invite-card')
  const heading = element(documentRef, 'strong', '', title)
  const details = element(documentRef, 'small', '', detail)
  const actions = element(documentRef, 'div', 'invite-card-actions')
  const action = element(documentRef, 'button', 'secondary', actionLabel)
  action.type = 'button'
  action.addEventListener('click', () => onAction(action))
  actions.append(action)
  card.append(heading, details, actions)
  return { element: card, details, action }
}
