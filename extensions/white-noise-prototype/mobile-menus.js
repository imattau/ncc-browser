/** Handle the shared keyboard contract for mobile popup menus. */
export function handleMobileMenuKeydown(event, menu, close, {
  stopEscape = false,
  activeElement = globalThis.document?.activeElement
} = {}) {
  const items = [...menu.querySelectorAll('[role="menuitem"]')]
    .filter(item => !item.classList.contains('hidden') && !item.disabled)
  const index = items.indexOf(activeElement)
  if (event.key === 'Escape') {
    event.preventDefault()
    if (stopEscape) event.stopPropagation()
    close(true)
    return true
  }
  if (event.key === 'Tab') {
    close()
    return true
  }
  if (!items.length) return false
  let next = null
  if (event.key === 'ArrowDown') next = index < 0 ? 0 : (index + 1) % items.length
  else if (event.key === 'ArrowUp') next = index < 0 ? items.length - 1 : (index - 1 + items.length) % items.length
  else if (event.key === 'Home') next = 0
  else if (event.key === 'End') next = items.length - 1
  if (next === null) return false
  event.preventDefault()
  items[next].focus()
  return true
}
