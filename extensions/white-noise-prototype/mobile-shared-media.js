/** Render mobile-style shared media sections/cards; account, download, and navigation logic is injected. */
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
