/** Own the Settings hub's collapsible search and category filtering. */
export function createMobileSettingsSearch({ heading, trigger, input, groups, emptyState }) {
  if (!heading || !trigger || !input || !Array.isArray(groups) || !emptyState) {
    throw new TypeError('Settings search requires its header, controls, groups, and empty state.')
  }
  let open = false

  const filter = () => {
    const query = String(input.value || '').trim().toLocaleLowerCase()
    let totalMatches = 0
    for (const group of groups) {
      let groupMatches = 0
      for (const row of group.rows) {
        const matches = !query || String(row.label || row.element.textContent || '').toLocaleLowerCase().includes(query)
        row.element.classList.toggle('hidden', !matches)
        if (matches) groupMatches += 1
      }
      group.element.classList.toggle('hidden', Boolean(query) && groupMatches === 0)
      totalMatches += groupMatches
    }
    emptyState.classList.toggle('hidden', !query || totalMatches > 0)
    return totalMatches
  }

  const close = ({ restoreFocus = false } = {}) => {
    open = false
    input.value = ''
    input.classList.add('hidden')
    heading.classList.remove('search-open')
    trigger.setAttribute('aria-expanded', 'false')
    filter()
    if (restoreFocus) trigger.focus()
  }

  trigger.addEventListener('click', () => {
    if (open) {
      close({ restoreFocus: true })
      return
    }
    open = true
    input.classList.remove('hidden')
    heading.classList.add('search-open')
    trigger.setAttribute('aria-expanded', 'true')
    input.focus()
  })
  input.addEventListener('input', filter)
  input.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return
    event.preventDefault()
    if (String(input.value || '').trim()) {
      input.value = ''
      filter()
    } else {
      close({ restoreFocus: true })
    }
  })

  return Object.freeze({
    get isOpen() { return open },
    filter,
    reset() {
      if (open || String(input.value || '')) close()
      else filter()
    },
  })
}
