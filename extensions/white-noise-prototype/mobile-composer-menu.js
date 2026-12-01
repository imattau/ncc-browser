function element(documentRef, tag, className, text) {
  const node = documentRef.createElement(tag)
  if (className) node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

const ACTIONS = [
  ['inviteContactButton', '＋', 'Invite member', 'Choose a contact or enter a profile address'],
  ['shareContactButton', '◉', 'Share user', 'Send their profile'],
  ['addMediaButton', '▧', 'Photos & videos', 'Choose from your photo library'],
  ['addFileButton', '▤', 'Document', 'Choose a file to send'],
  ['createPollButton', '☷', 'Create poll', 'Single or multiple choice'],
  ['selectMessagesButton', '☑', 'Select messages', 'Copy or reply to selected messages']
]

/** Mount the mobile composer action list while leaving command behavior in the application shell. */
export function mountMobileComposerMenu(menu, { documentRef = globalThis.document } = {}) {
  if (!menu || !documentRef) throw new TypeError('The composer menu needs a menu element and document.')
  menu.replaceChildren()
  for (const [id, icon, title, description] of ACTIONS) {
    const action = element(documentRef, 'button', 'menu-item')
    action.id = id
    action.type = 'button'
    action.setAttribute('role', 'menuitem')
    const glyph = element(documentRef, 'span', '', icon)
    glyph.setAttribute('aria-hidden', 'true')
    action.append(glyph, element(documentRef, 'span'))
    const copy = action.lastElementChild
    copy.append(element(documentRef, 'strong', '', title), element(documentRef, 'small', '', description))
    menu.append(action)
  }
  const hint = element(documentRef, 'p', 'composer-menu-hint hidden', 'This group’s settings allow text only.')
  hint.id = 'mediaUnavailableHint'
  menu.append(hint)
  return menu
}
