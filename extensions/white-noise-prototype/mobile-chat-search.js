/** Control the mobile chat home's icon-triggered inline search. */
export function createMobileChatSearch({ heading, container, trigger, input, onQuery = () => {} }) {
  if (!heading || !container || !trigger || !input) throw new TypeError('Chat search requires its header, container, button, and input.')
  let open = false

  const close = ({ restoreFocus = false } = {}) => {
    open = false
    container.classList.remove('search-open')
    trigger.setAttribute('aria-expanded', 'false')
    if (restoreFocus) trigger.focus()
  }
  const clear = () => {
    input.value = ''
    onQuery('')
  }
  trigger.addEventListener('click', () => {
    if (open) {
      if (input.value) clear()
      close({ restoreFocus: true })
      return
    }
    open = true
    container.classList.add('search-open')
    trigger.setAttribute('aria-expanded', 'true')
    input.focus()
  })
  input.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return
    event.preventDefault()
    if (input.value) clear()
    else close({ restoreFocus: true })
  })
  heading.addEventListener('focusout', event => {
    if (!heading.contains(event.relatedTarget) && !input.value) close()
  })
  return Object.freeze({
    get isOpen() { return open },
    close,
  })
}
