/** Render mobile-style shared media sections/cards; account, download, and navigation logic is injected. */
export function mountMobileSharedMediaView(parent, documentRef = globalThis.document) {
  const view = documentRef.createElement('section')
  view.id = 'sharedMediaView'
  view.className = 'shared-media-view conversation-subview hidden'
  view.setAttribute('role', 'region')
  view.setAttribute('aria-labelledby', 'sharedMediaTitle')
  view.tabIndex = -1

  const heading = documentRef.createElement('header')
  heading.className = 'view-heading'
  const back = documentRef.createElement('button')
  back.id = 'closeSharedMedia'
  back.className = 'icon-button'
  back.type = 'button'
  back.setAttribute('aria-label', 'Back')
  back.title = 'Back'
  back.textContent = '←'
  const title = documentRef.createElement('h1')
  title.id = 'sharedMediaTitle'
  title.textContent = 'Shared media'
  heading.append(back, title)

  const filters = documentRef.createElement('div')
  filters.id = 'sharedMediaFilters'
  filters.className = 'shared-media-filters'
  filters.setAttribute('role', 'tablist')
  filters.setAttribute('aria-label', 'Shared media categories')
  for (const [category, label, selected] of [
    ['Image', 'Photos', true], ['Video', 'Videos', false], ['Audio', 'Audio', false],
    ['File', 'Files', false], ['Any', 'Links', false]
  ]) {
    const tab = documentRef.createElement('button')
    tab.type = 'button'
    tab.setAttribute('role', 'tab')
    tab.dataset.mediaFilter = category
    tab.setAttribute('aria-selected', String(selected))
    tab.tabIndex = selected ? 0 : -1
    tab.textContent = label
    filters.append(tab)
  }

  const list = documentRef.createElement('div')
  list.id = 'sharedMediaList'
  list.className = 'shared-media-list'
  list.setAttribute('aria-live', 'polite')
  const loadMore = documentRef.createElement('button')
  loadMore.id = 'loadMoreSharedMedia'
  loadMore.type = 'button'
  loadMore.className = 'secondary hidden'
  loadMore.textContent = 'Load more'
  view.append(heading, filters, list, loadMore)
  parent.append(view)
  return { view, back, title, filters, list, loadMore }
}

export function renderMobileSharedMediaItems(list, items, category, { createCard, documentRef = globalThis.document } = {}) {
  list.replaceChildren()
  if (!items.length) {
    const empty = documentRef.createElement('p')
    empty.className = 'field-hint'
    empty.textContent = 'No shared items in this category.'
    list.append(empty)
    return
  }
  const visual = category === 'Image' || category === 'Video'
  for (const section of monthSections(items)) {
    const heading = documentRef.createElement('h3')
    heading.textContent = section.label
    list.append(heading)
    if (visual) {
      const grid = documentRef.createElement('div')
      grid.className = 'shared-media-grid'
      for (const item of section.items) grid.append(createCard(item, true))
      list.append(grid)
    } else {
      for (const item of section.items) list.append(createCard(item, category === 'Audio'))
    }
  }
  const label = documentRef.createElement('p')
  label.className = 'field-hint'
  label.textContent = `${items.length} loaded`
  list.append(label)
}

export function selectMobileSharedMediaTab(filters, category) {
  for (const tab of filters.querySelectorAll('[data-media-filter]')) {
    const selected = tab.dataset.mediaFilter === category
    tab.setAttribute('aria-selected', String(selected))
    tab.tabIndex = selected ? 0 : -1
  }
}

export function handleMobileSharedMediaTabKeydown(event, filters, activeElement = globalThis.document?.activeElement) {
  const tabs = [...filters.querySelectorAll('[data-media-filter]')]
  const current = tabs.indexOf(activeElement)
  if (current < 0 || !tabs.length) return false
  let next = null
  if (event.key === 'ArrowRight') next = (current + 1) % tabs.length
  else if (event.key === 'ArrowLeft') next = (current - 1 + tabs.length) % tabs.length
  else if (event.key === 'Home') next = 0
  else if (event.key === 'End') next = tabs.length - 1
  if (next == null) return false
  event.preventDefault()
  tabs[next].focus()
  tabs[next].click()
  return true
}

export function renderMobileSharedMediaLoading(list, loadMore, { reset = false, documentRef = globalThis.document } = {}) {
  if (reset) {
    list.replaceChildren()
    const status = documentRef.createElement('p')
    status.className = 'field-hint'
    status.textContent = 'Loading…'
    list.append(status)
  } else {
    list.querySelector('[data-shared-media-error]')?.remove()
  }
  loadMore.disabled = true
  loadMore.classList.remove('hidden')
  loadMore.textContent = 'Loading…'
}

export function renderMobileSharedMediaFailure(list, error, { preserveItems = false, documentRef = globalThis.document } = {}) {
  list.querySelector('[data-shared-media-error]')?.remove()
  if (!preserveItems) list.replaceChildren()
  const failure = documentRef.createElement('p')
  failure.className = 'field-hint'
  failure.dataset.sharedMediaError = 'true'
  failure.setAttribute('role', 'status')
  failure.textContent = error?.message || String(error)
  list.append(failure)
}

export function renderMobileSharedMediaPagination(button, { loading = false, hasMore = false } = {}) {
  button.disabled = loading
  button.classList.toggle('hidden', !loading && !hasMore)
  button.textContent = loading ? 'Loading…' : 'Load more'
}

export function createMobileSharedMediaCard(item, {
  visual = false,
  author = '',
  previewUrl = null,
  onPreview = () => {},
  onOpen = () => {},
  documentRef = globalThis.document
} = {}) {
  const card = documentRef.createElement('article')
  card.className = 'shared-media-item'
  const previewSlot = documentRef.createElement('div')
  previewSlot.className = 'shared-media-preview-slot'
  card.append(previewSlot)
  const title = documentRef.createElement('strong')
  title.textContent = item.label
  const detail = documentRef.createElement('small')
  detail.textContent = `${new Date(item.rumor.created_at * 1000).toLocaleString()} · ${author}`
  const openButton = documentRef.createElement('button')
  openButton.type = 'button'
  openButton.className = 'shared-media-open'
  openButton.title = 'Show in conversation'
  openButton.append(title, detail)
  openButton.addEventListener('click', onOpen)
  card.append(openButton)
  const installPreview = url => {
    previewSlot.replaceChildren()
    const preview = item.mime.startsWith('video/') ? documentRef.createElement('video')
      : item.mime.startsWith('audio/') ? documentRef.createElement('audio') : documentRef.createElement('img')
    preview.src = url
    preview.className = 'shared-media-preview'
    if (preview instanceof HTMLVideoElement || preview instanceof HTMLAudioElement) {
      preview.controls = true
      preview.preload = 'metadata'
    } else {
      preview.alt = item.label
      preview.loading = 'lazy'
    }
    previewSlot.append(preview)
    item.previewLoaded = true
  }
  if (visual && item.attachment) {
    if (previewUrl) installPreview(previewUrl)
    else {
      const previewButton = documentRef.createElement('button')
      previewButton.type = 'button'
      previewButton.className = 'shared-media-preview-action'
      previewButton.setAttribute('aria-label', `Preview ${item.label}`)
      previewButton.textContent = item.mime.startsWith('video/') ? '▶' : '▧'
      previewButton.addEventListener('click', () => onPreview(installPreview))
      previewSlot.append(previewButton)
    }
  }
  return { element: card, installPreview }
}

function monthSections(items) {
  const sections = new Map()
  for (const item of items) {
    const date = new Date(item.rumor.created_at * 1000)
    const key = `${date.getFullYear()}-${date.getMonth()}`
    if (!sections.has(key)) sections.set(key, { label: date.toLocaleDateString(undefined, { month: 'long', year: 'numeric' }), items: [] })
    sections.get(key).items.push(item)
  }
  return [...sections.values()]
}
