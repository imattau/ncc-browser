/** Mount the mobile chat-home account/status/search header; identity and search state stay in the shell. */
export function mountMobileChatHomeHeader(parent, documentRef = globalThis.document) {
  parent.replaceChildren()
  parent.classList.add('chat-home-header')
  const account = documentRef.createElement('div')
  account.className = 'account'
  const profileButton = documentRef.createElement('button')
  profileButton.id = 'chatHomeProfileButton'
  profileButton.className = 'chat-home-profile-button'
  profileButton.type = 'button'
  profileButton.setAttribute('aria-label', 'Account and profile')
  const avatar = documentRef.createElement('div')
  avatar.className = 'avatar'
  avatar.setAttribute('aria-hidden', 'true')
  avatar.textContent = '●'
  const copy = documentRef.createElement('div')
  copy.className = 'account-copy'
  const name = documentRef.createElement('strong')
  name.id = 'accountName'
  name.textContent = 'Not connected'
  const key = documentRef.createElement('small')
  key.id = 'accountKey'
  key.textContent = 'Connect your browser account to begin'
  copy.append(name, key)
  const dot = documentRef.createElement('span')
  dot.id = 'statusDot'
  dot.className = 'status-dot'
  dot.title = 'Connection status'
  profileButton.append(avatar, copy)
  account.append(profileButton, dot)

  const connection = documentRef.createElement('div')
  connection.className = 'connection-row'
  const status = documentRef.createElement('span')
  status.id = 'statusText'
  status.setAttribute('role', 'status')
  status.setAttribute('aria-live', 'polite')
  status.textContent = 'Not connected'
  const connect = documentRef.createElement('button')
  connect.id = 'connectButton'
  connect.className = 'text-button'
  connect.textContent = 'Connect account'
  connection.append(status, connect)

  const searchBar = documentRef.createElement('div')
  searchBar.className = 'search'
  const searchTrigger = documentRef.createElement('button')
  searchTrigger.id = 'chatHomeSearchButton'
  searchTrigger.type = 'button'
  searchTrigger.className = 'chat-home-search-button'
  searchTrigger.setAttribute('aria-label', 'Search chats')
  searchTrigger.setAttribute('aria-expanded', 'false')
  const icon = documentRef.createElementNS('http://www.w3.org/2000/svg', 'svg')
  icon.setAttribute('viewBox', '0 0 24 24')
  icon.setAttribute('aria-hidden', 'true')
  icon.setAttribute('focusable', 'false')
  icon.classList.add('search-icon')
  const lens = documentRef.createElementNS('http://www.w3.org/2000/svg', 'circle')
  lens.setAttribute('cx', '10.8')
  lens.setAttribute('cy', '10.8')
  lens.setAttribute('r', '6.6')
  const handle = documentRef.createElementNS('http://www.w3.org/2000/svg', 'path')
  handle.setAttribute('d', 'm16 16 4.2 4.2')
  icon.append(lens, handle)
  const search = documentRef.createElement('input')
  search.id = 'search'
  search.placeholder = 'Search chats'
  search.autocomplete = 'off'
  search.setAttribute('aria-label', 'Search chats')
  searchTrigger.append(icon)
  searchBar.append(searchTrigger, search)

  parent.append(account, searchBar, connection)
  return { account, profileButton, avatar, name, key, dot, connection, status, connect, searchBar, searchTrigger, search }
}
