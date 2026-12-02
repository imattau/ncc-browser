/** Open a mobile subview and remember its launcher for focus restoration. */
export function openMobileSubview({ container, pages, findById, id, returnFocusId, returnViewId = '', containerClass }) {
  for (const page of pages) page.classList.add('hidden')
  const page = findById(id)
  page.dataset.returnFocusId = returnFocusId
  page.dataset.returnViewId = returnViewId
  page.classList.remove('hidden')
  container.classList.add(containerClass)
  page.focus()
}

/** Close the active mobile subview and restore focus when its launcher is visible. */
export function closeMobileSubview({ container, pages, findById, containerClass, fallbackFocusId }) {
  if (!container.classList.contains(containerClass)) return false
  const activePage = pages.find(page => !page.classList.contains('hidden'))
  const returnFocusId = activePage?.dataset.returnFocusId || fallbackFocusId
  const returnViewId = activePage?.dataset.returnViewId
  for (const page of pages) {
    page.classList.add('hidden')
    delete page.dataset.returnFocusId
    delete page.dataset.returnViewId
  }
  if (returnViewId && findById(returnViewId)) {
    const parent = findById(returnViewId)
    parent.classList.remove('hidden')
    parent.focus()
    if (returnFocusId) findById(returnFocusId)?.focus()
    return true
  }
  container.classList.remove(containerClass)
  const target = returnFocusId && findById(returnFocusId)
  if (target?.isConnected && !target.closest?.('.hidden')) target.focus()
  return true
}
