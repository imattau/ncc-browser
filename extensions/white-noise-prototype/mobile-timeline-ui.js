import { localDayKey } from './timeline-presentation.js'

export function createMobileDaySeparatorItem(date, {
  documentRef = globalThis.document,
  dayKey = localDayKey,
  now = new Date()
} = {}) {
  const todayKey = dayKey(now)
  const yesterday = new Date(now)
  yesterday.setDate(yesterday.getDate() - 1)
  let label
  if (dayKey(date) === todayKey) label = 'Today'
  else if (dayKey(date) === dayKey(yesterday)) label = 'Yesterday'
  else {
    label = date.toLocaleDateString(undefined, {
      weekday: 'short', month: 'short', day: 'numeric',
      ...(date.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {})
    })
  }
  return {
    key: `day:${dayKey(date)}`,
    className: 'message-day-separator',
    parts: [{ name: 'label', signature: label, render: wrapper => {
      const separator = documentRef.createElement('div')
      separator.setAttribute('role', 'separator')
      separator.textContent = label
      wrapper.append(separator)
    } }]
  }
}

export function createMobileAuthorPart(pubkey, {
  documentRef = globalThis.document,
  getProfile = () => null,
  selfPubkey,
  formatPubkey = value => String(value || ''),
  setAvatar = () => {},
  showName = true,
  showAvatar = true
} = {}) {
  const profile = getProfile(pubkey)
  const name = pubkey === selfPubkey ? (profile?.name || 'You') : (profile?.name || formatPubkey(pubkey))
  return { name: 'author', signature: `${showName}|${showAvatar}|${name}|${profile?.pictureDataUrl?.length || 0}`, render: wrapper => {
    const header = documentRef.createElement('div')
    header.className = 'message-author'
    if (showAvatar) {
      const avatar = documentRef.createElement('span')
      avatar.className = 'chat-avatar message-avatar'
      setAvatar(avatar, profile, name.slice(0, 1).toUpperCase() || '•')
      header.append(avatar)
    }
    if (showName) {
      const author = documentRef.createElement('strong')
      author.textContent = name
      header.append(author)
    }
    wrapper.append(header)
  } }
}

export function createMobileTimePart(createdAt, { documentRef = globalThis.document } = {}) {
  return { name: 'time', signature: String(createdAt), render: wrapper => {
    const timestamp = documentRef.createElement('time')
    timestamp.textContent = new Date(createdAt * 1000).toLocaleString()
    wrapper.append(timestamp)
  } }
}
