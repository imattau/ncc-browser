function createElement(documentRef, name, className, text) {
  const element = documentRef.createElement(name)
  if (className) element.className = className
  if (text !== undefined) element.textContent = text
  return element
}

/** Build the mobile-style chat row while leaving account and navigation work to the shell. */
export function createMobileChatRow(group, {
  documentRef = globalThis.document,
  currentPubkey,
  isAccountGroup = group => Boolean(group?.marmotApp),
  formatTimestamp = date => date.toLocaleTimeString(),
  loadCompatibilityPhoto = async () => false,
  loadAccountPhoto = async () => false,
  loadProfile = async () => null,
  setAvatar = () => {},
  onOpen = () => {},
  onMenu = () => {}
} = {}) {
  if (!documentRef || !group) throw new TypeError('A document and chat are required to render a chat row.')

  const row = createElement(documentRef, 'div', `chat-row${group.unread ? ' unread' : ''}`)
  const openButton = createElement(documentRef, 'button', 'chat-row-open')
  openButton.type = 'button'
  const avatar = createElement(documentRef, 'span', 'chat-avatar', (group.name || 'W').slice(0, 1).toUpperCase())
  const copy = createElement(documentRef, 'span', 'chat-copy')
  const heading = createElement(documentRef, 'span', 'chat-heading')
  const title = createElement(documentRef, 'strong', '', group.name || 'Untitled group')
  const flags = createElement(documentRef, 'span', 'chat-flags')
  if (group.pinned) {
    const pinned = createElement(documentRef, 'span', '', '◆')
    pinned.title = 'Pinned'
    pinned.setAttribute('aria-label', 'Pinned')
    flags.append(pinned)
  }
  if (group.muted) {
    const muted = createElement(documentRef, 'span', '', '🔕')
    muted.title = 'Muted'
    muted.setAttribute('aria-label', 'Muted')
    flags.append(muted)
  }
  title.append(flags)
  const time = createElement(documentRef, 'time', 'chat-row-time')
  heading.append(title, time)
  const preview = createElement(documentRef, 'span', 'last-message')
  preview.textContent = group.last
    ? group.last.content.slice(0, 72)
    : group.status === 'active' ? 'No messages yet' : group.status
  if (group.last) {
    const sentAt = Number(group.last.created_at)
    if (Number.isFinite(sentAt) && sentAt > 0) {
      const date = new Date(sentAt * 1000)
      time.dateTime = date.toISOString()
      time.textContent = formatTimestamp(date)
    }
  }
  copy.append(heading, preview)
  let accessibleTitle = group.name || 'Untitled group'
  const updateAccessibleName = () => {
    const accessibleName = [
      accessibleTitle,
      preview.textContent,
      time.textContent,
      group.pinned && 'Pinned',
      group.muted && 'Muted',
      group.unread && 'Unread'
    ].filter(Boolean).join(', ')
    openButton.setAttribute('aria-label', accessibleName)
  }
  updateAccessibleName()
  openButton.append(avatar, copy)
  if (group.unread) {
    const unreadIndicator = createElement(documentRef, 'span', 'unread-indicator')
    unreadIndicator.setAttribute('aria-hidden', 'true')
    openButton.append(unreadIndicator)
  }

  const menuButton = createElement(documentRef, 'button', 'row-menu icon-button', '⋯')
  menuButton.type = 'button'
  menuButton.setAttribute('aria-label', 'Chat options')
  menuButton.setAttribute('aria-haspopup', 'menu')
  menuButton.setAttribute('aria-expanded', 'false')
  menuButton.classList.toggle('hidden', Boolean(group.recoveryRequired))
  openButton.addEventListener('click', () => onOpen(group))
  menuButton.addEventListener('click', event => {
    event.stopPropagation()
    onMenu(group, menuButton)
  })
  row.addEventListener('contextmenu', event => {
    event.preventDefault()
    if (!group.recoveryRequired) onMenu(group, menuButton)
  })
  row.append(openButton, menuButton)

  const otherMembers = (group.instance?.snapshot.members || (group.peerPubkey ? [group.peerPubkey] : group.memberPubkeys || []))
    .filter(pubkey => pubkey !== currentPubkey)
    .slice(0, 2)
  const photo = group.instance ? loadCompatibilityPhoto(group, avatar)
    : isAccountGroup(group) ? loadAccountPhoto(group, avatar)
      : Promise.resolve(false)
  void Promise.all([photo, Promise.all(otherMembers.map(loadProfile))]).then(([hasPhoto, profiles]) => {
    if (!row.isConnected) return
    const unnamed = !group.name || group.name === 'Encrypted group'
    const names = profiles.filter(profile => profile?.name).map(profile => profile.name)
    if (unnamed && names.length) {
      title.prepend(documentRef.createTextNode(`${names.join(', ')} · `))
      accessibleTitle = `${names.join(', ')}, ${group.name || 'Group'}`
      updateAccessibleName()
    }
    if (!hasPhoto && otherMembers.length === 1) {
      setAvatar(avatar, profiles[0], (group.name || profiles[0]?.name || 'W').slice(0, 1).toUpperCase())
    }
  })

  return row
}

/** Render the mobile chat-list empty state with any account action supplied by the sidebar shell. */
export function createMobileChatEmptyState({
  documentRef = globalThis.document,
  title,
  description,
  progress = false,
  actionLabel,
  onAction
} = {}) {
  if (!documentRef || typeof title !== 'string' || (!progress && typeof description !== 'string')) {
    throw new TypeError('A document and title are required for the empty state, with a description unless it is progress.')
  }
  const empty = createElement(documentRef, 'div', `empty${progress ? ' empty-progress' : ''}`)
  if (progress) {
    empty.setAttribute('role', 'status')
    empty.setAttribute('aria-live', 'polite')
    const spinner = createElement(documentRef, 'span', 'progress-spinner')
    spinner.setAttribute('aria-hidden', 'true')
    empty.append(spinner, createElement(documentRef, 'strong', '', title))
  } else {
    empty.append(
      createElement(documentRef, 'strong', '', title),
      createElement(documentRef, 'p', '', description)
    )
  }
  if (actionLabel && typeof onAction === 'function') {
    const button = createElement(documentRef, 'button', 'primary', actionLabel)
    button.type = 'button'
    button.addEventListener('click', onAction)
    empty.append(button)
  }
  return empty
}
