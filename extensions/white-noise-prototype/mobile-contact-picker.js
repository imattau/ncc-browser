import { createMobileContactChoice, renderMobileContactEmpty } from './mobile-contact-choice.js'

/** Mount the mobile contact selection page; filtering and contact actions stay in the sidebar. */
export function mountMobileContactPicker(parent, documentRef = globalThis.document) {
  const page = documentRef.createElement('section')
  page.id = 'contactsPicker'
  page.className = 'contacts-picker main-subview hidden'
  page.setAttribute('role', 'region')
  page.setAttribute('aria-labelledby', 'contactsPickerTitle')
  page.tabIndex = -1

  const header = documentRef.createElement('header')
  header.className = 'view-heading'
  const back = documentRef.createElement('button')
  back.id = 'closeContactsPicker'
  back.type = 'button'
  back.className = 'icon-button'
  back.setAttribute('aria-label', 'Back')
  back.textContent = '←'
  const title = documentRef.createElement('h1')
  title.id = 'contactsPickerTitle'
  title.textContent = 'New chat'
  header.append(back, title)

  const searchTools = documentRef.createElement('div')
  searchTools.className = 'contacts-picker-tools'
  const search = documentRef.createElement('input')
  search.id = 'contactSearch'
  search.type = 'search'
  search.placeholder = 'Search contacts'
  search.setAttribute('aria-label', 'Search contacts')
  const refresh = documentRef.createElement('button')
  refresh.id = 'refreshContacts'
  refresh.type = 'button'
  refresh.className = 'secondary'
  refresh.textContent = 'Refresh'
  searchTools.append(search, refresh)

  const relayTools = documentRef.createElement('div')
  relayTools.className = 'contacts-picker-tools'
  const discover = documentRef.createElement('button')
  discover.id = 'searchRelayProfiles'
  discover.type = 'button'
  discover.className = 'secondary'
  discover.textContent = 'Find profiles on relays'
  const discoverStatus = documentRef.createElement('span')
  discoverStatus.id = 'relayProfileSearchStatus'
  discoverStatus.className = 'field-hint'
  discoverStatus.setAttribute('aria-live', 'polite')
  relayTools.append(discover, discoverStatus)

  const list = documentRef.createElement('div')
  list.id = 'contactsList'
  list.className = 'contacts-list'
  list.setAttribute('aria-live', 'polite')
  const selected = documentRef.createElement('section')
  selected.id = 'selectedInviteReview'
  selected.className = 'selected-invite-review hidden'
  selected.setAttribute('aria-label', 'Review selected members')
  const review = documentRef.createElement('button')
  review.id = 'useSelectedInviteContacts'
  review.type = 'button'
  review.className = 'primary full hidden'
  review.disabled = true
  review.textContent = 'Review selected members'

  const directForm = documentRef.createElement('form')
  directForm.id = 'directAddressForm'
  directForm.className = 'direct-address-form'
  const address = documentRef.createElement('input')
  address.id = 'directAddress'
  address.autocomplete = 'off'
  address.placeholder = 'Or enter an npub'
  address.setAttribute('aria-label', 'Contact npub')
  const start = documentRef.createElement('button')
  start.type = 'submit'
  start.className = 'secondary'
  start.textContent = 'Start chat'
  directForm.append(address, start)

  page.append(header, searchTools, relayTools, list, selected, review, directForm)
  parent.append(page)
  return { page, title, search, refresh, discover, discoverStatus, list, selected, review, directForm, address }
}

/** Update the picker/review presentation while selection state stays in the shell. */
export function renderMobileContactPickerStep({ page, title, back, tools, list, directForm, selectedReview, reviewAction }, {
  purpose = 'chat',
  reviewing = false,
  selectedCount = 0,
  onRenderReview = () => {},
} = {}) {
  title.textContent = reviewing
    ? 'Review members'
    : purpose === 'invite' ? 'Choose members to invite' : 'New chat'
  back.setAttribute('aria-label', reviewing ? 'Back to member selection' : 'Back')
  for (const item of tools) item.classList.toggle('hidden', reviewing)
  list.classList.toggle('hidden', reviewing)
  directForm.classList.toggle('hidden', purpose === 'invite' || reviewing)
  selectedReview.classList.toggle('hidden', !reviewing)
  reviewAction.classList.toggle('hidden', purpose !== 'invite' || selectedCount === 0)
  reviewAction.disabled = selectedCount === 0
  reviewAction.textContent = reviewing
    ? `Use ${selectedCount} selected member${selectedCount === 1 ? '' : 's'}`
    : `Review ${selectedCount} selected member${selectedCount === 1 ? '' : 's'}`
  if (reviewing) onRenderReview()
  return page
}

/** Show picker loading and failure states with the same mobile empty-state treatment. */
export function renderMobileContactLoading(list, refreshing = false, documentRef = globalThis.document) {
  renderMobileContactEmpty(list, refreshing ? 'Refreshing contacts…' : 'Loading contacts…', documentRef)
}

export function renderMobileContactFailure(list, error, documentRef = globalThis.document) {
  renderMobileContactEmpty(list, error?.message || 'Contacts could not be loaded.', documentRef)
}

/** Render filtered contact and relay-profile candidates; search and actions are injected. */
export function renderMobileContactChoices(list, {
  contacts = [],
  relayProfiles = [],
  query = '',
  purpose = 'chat',
  eligibleKeys = null,
  selectedKeys = new Set(),
  nameFor = contact => contact.displayName?.trim() || contact.name?.trim() || contact.nip05?.trim() || contact.pubkey,
  formatAddress = value => value,
  onAvatar = () => {},
  onSelect = () => {},
  observe = () => {},
  documentRef = globalThis.document,
} = {}) {
  const combined = new Map()
  for (const contact of [...contacts, ...relayProfiles]) {
    const key = String(contact.pubkey || '').toLowerCase()
    if (key && !combined.has(key)) combined.set(key, contact)
  }
  const term = query.trim().toLocaleLowerCase()
  const matching = [...combined.values()].filter(contact =>
    [contact.displayName, contact.name, contact.nip05, contact.pubkey]
      .some(value => String(value || '').toLocaleLowerCase().includes(term)))
  const matches = eligibleKeys ? matching.filter(contact => eligibleKeys.has(String(contact.pubkey).toLowerCase())) : matching
  if (!matches.length) {
    const emptyText = purpose === 'invite' && matching.length
      ? 'Matching contacts are already members or have an outstanding invitation.'
      : contacts.length ? 'No matching contacts.' : purpose === 'invite'
        ? 'No contacts found. Follow someone to add them from contacts.'
        : 'No contacts found. Follow someone or enter their npub below.'
    renderMobileContactEmpty(list, emptyText, documentRef)
    return []
  }

  list.replaceChildren()
  const rendered = []
  for (const contact of matches.slice(0, 200)) {
    const name = nameFor(contact)
    const button = createMobileContactChoice(contact, {
      name,
      detail: contact.nip05 || formatAddress(contact.pubkey),
      selected: purpose === 'invite' ? selectedKeys.has(contact.pubkey.toLowerCase()) : null,
      onAvatar,
      onSelect: choice => onSelect(contact, name, choice),
      documentRef,
    })
    observe(button)
    list.append(button)
    rendered.push(contact)
  }
  return rendered
}
