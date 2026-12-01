/** Mount the mobile conversation navigation/search surface; message queries remain in the sidebar. */
export function mountMobileConversationHeader(parent, documentRef = globalThis.document) {
  parent.replaceChildren()
  const header = documentRef.createElement('div')
  header.id = 'conversationHeader'
  header.className = 'view-heading'
  const back = documentRef.createElement('button')
  back.id = 'backConversation'
  back.className = 'icon-button'
  back.setAttribute('aria-label', 'Back')
  back.textContent = '←'
  const title = documentRef.createElement('h1')
  title.id = 'conversationTitle'
  title.textContent = 'Encrypted group'
  const searchToggle = documentRef.createElement('button')
  searchToggle.id = 'openMessageSearch'
  searchToggle.className = 'icon-button'
  searchToggle.setAttribute('aria-label', 'Search messages')
  searchToggle.title = 'Search messages'
  searchToggle.setAttribute('aria-controls', 'chatSearch')
  searchToggle.setAttribute('aria-expanded', 'false')
  searchToggle.textContent = '⌕'
  const actions = documentRef.createElement('button')
  actions.id = 'groupActions'
  actions.className = 'icon-button'
  actions.setAttribute('aria-label', 'Group options')
  actions.setAttribute('aria-haspopup', 'menu')
  actions.setAttribute('aria-expanded', 'false')
  actions.textContent = '⋯'
  header.append(back, title, searchToggle, actions)

  const latest = documentRef.createElement('button')
  latest.id = 'latestMessagesButton'
  latest.className = 'latest-messages-button hidden'
  latest.type = 'button'
  latest.textContent = 'Latest messages ↓'

  const search = documentRef.createElement('div')
  search.id = 'chatSearch'
  search.className = 'chat-search hidden'
  const input = documentRef.createElement('input')
  input.id = 'messageSearch'
  input.type = 'search'
  input.placeholder = 'Search this chat'
  input.setAttribute('aria-label', 'Search this chat')
  const clear = documentRef.createElement('button')
  clear.id = 'clearMessageSearch'
  clear.className = 'icon-button'
  clear.setAttribute('aria-label', 'Clear search')
  clear.textContent = '×'
  search.append(input, clear)

  parent.append(header, latest, search)
  return { header, back, title, searchToggle, actions, latest, search, input, clear }
}
