function element(documentRef, tag, className, text) {
  const node = documentRef.createElement(tag)
  if (className) node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

/** Mount the browser composer controls and grow the draft field up to its styled maximum height. */
export function mountMobileComposerField(mount, { documentRef = globalThis.document } = {}) {
  if (!mount || !documentRef) throw new TypeError('The composer field needs a mount element and document.')
  const field = element(documentRef, 'div', 'composer-field')
  const actions = element(documentRef, 'button', 'plus-button', '＋')
  actions.id = 'plusButton'
  actions.type = 'button'
  actions.setAttribute('aria-label', 'More chat actions')
  actions.setAttribute('aria-expanded', 'false')
  actions.title = 'More chat actions'

  const textarea = element(documentRef, 'textarea')
  textarea.id = 'composer'
  textarea.rows = 1
  textarea.placeholder = 'Message'
  textarea.setAttribute('aria-label', 'Message')

  const send = element(documentRef, 'button', 'send-button', '↑')
  send.id = 'sendButton'
  send.type = 'button'
  send.setAttribute('aria-label', 'Send message')
  send.title = 'Send message'

  field.append(actions, textarea, send)
  mount.replaceChildren(field)

  const resize = () => {
    const style = documentRef.defaultView?.getComputedStyle(textarea)
    const maxHeight = Number.parseFloat(style?.maxHeight) || 112
    const minHeight = Number.parseFloat(style?.minHeight) || 36
    textarea.style.height = 'auto'
    const height = Math.max(minHeight, Math.min(textarea.scrollHeight, maxHeight))
    textarea.style.height = `${height}px`
    textarea.style.overflowY = textarea.scrollHeight > maxHeight ? 'auto' : 'hidden'
  }
  textarea.addEventListener('input', resize)
  documentRef.defaultView?.addEventListener('resize', resize)
  resize()
  return { textarea, actions, send, resize }
}
