/** Handle the shared keyboard contract for mobile popup menus. */
export function handleMobileMenuKeydown(event, menu, close, {
  stopEscape = false,
  activeElement = globalThis.document?.activeElement
} = {}) {
  const items = [...menu.querySelectorAll('[role="menuitem"], [role="menuitemradio"]')]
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

/** Show a mobile popup menu and expose its expanded trigger. */
export function openMobileMenu(menu, trigger) {
  menu.classList.remove('hidden')
  trigger?.setAttribute('aria-expanded', 'true')
  menu.querySelector('[role="menuitem"]:not(.hidden)')?.focus()
}

/** Hide a mobile popup menu, collapse its trigger, and optionally restore focus. */
export function closeMobileMenu(menu, trigger, { restoreFocus = false } = {}) {
  const wasOpen = !menu.classList.contains('hidden')
  menu.classList.add('hidden')
  trigger?.setAttribute('aria-expanded', 'false')
  if (wasOpen && restoreFocus && trigger?.isConnected && !trigger.closest?.('.hidden')) trigger.focus()
  return wasOpen
}

/** Close popup menus when a click lands outside each menu's trigger/content region. */
export function bindMobileMenuOutsideDismissal(documentRef, entries) {
  const onClick = event => {
    for (const { insideSelector, close } of entries) {
      if (!event.target.closest?.(insideSelector)) close()
    }
  }
  documentRef.addEventListener('click', onClick)
  return () => documentRef.removeEventListener('click', onClick)
}
