import assert from 'node:assert/strict'
import test from 'node:test'

import { mountMobileChatHomeScreens, renderMobileChatList } from '../mobile-chat-home-screens.js'

class ElementStub {
  constructor(tag) { this.tag = tag; this.children = []; this.listeners = {}; this.textContent = '' }
  replaceChildren(...children) { this.children = [...children] }
  append(...children) { this.children.push(...children) }
  addEventListener(name, callback) { this.listeners[name] = callback }
}

const documentRef = { createElement: tag => new ElementStub(tag) }

test('chat list composes projected rows through the supplied mobile row renderer', () => {
  const list = new ElementStub('list')
  const chats = [{ id: 'one' }, { id: 'two' }]
  const rendered = []
  renderMobileChatList(list, chats, {
    renderRow: chat => {
      const row = new ElementStub('row')
      row.textContent = chat.id
      rendered.push(chat.id)
      return row
    },
    documentRef,
  })
  assert.deepEqual(rendered, ['one', 'two'])
  assert.deepEqual(list.children.map(row => row.textContent), ['one', 'two'])
})

test('chat list uses mobile empty-state copy and injected action', () => {
  const list = new ElementStub('list')
  let action = 0
  renderMobileChatList(list, [], {
    emptyState: { title: 'No chats yet', description: 'Connect an account.', actionLabel: 'Connect', onAction: () => action++ },
    documentRef,
  })
  const [empty] = list.children
  assert.equal(empty.children[0].textContent, 'No chats yet')
  assert.equal(empty.children[1].textContent, 'Connect an account.')
  assert.equal(empty.children.some(child => child.className === 'progress-spinner'), false)
  empty.children[2].listeners.click()
  assert.equal(action, 1)
})

test('idle empty state has no loading indicator', () => {
  const list = new ElementStub('list')
  renderMobileChatList(list, [], {
    emptyState: { title: 'Connect to get started', description: 'Connect your account.' },
    documentRef
  })
  const [empty] = list.children
  assert.equal(empty.children[0].textContent, 'Connect to get started')
  assert.equal(empty.children.some(child => child.className === 'progress-spinner'), false)
})

test('chat home keeps folder choices behind the icon menu', () => {
  const template = { content: {}, innerHTML: '' }
  const parent = new ElementStub('main')
  mountMobileChatHomeScreens(parent, { createElement: tag => {
    assert.equal(tag, 'template')
    return template
  } })

  const views = template.innerHTML.match(/<button[^>]+role="tab"/g) || []
  assert.equal(views.length, 3)
  assert.match(template.innerHTML, /id="manageFolders"[^>]+aria-haspopup="menu"/)
  assert.match(template.innerHTML, /<svg aria-hidden="true" viewBox="0 0 24 24" focusable="false"><path/)
  assert.match(template.innerHTML, /id="newChat"[^>]*><svg aria-hidden="true" viewBox="0 0 24 24" focusable="false"><path/)
  assert.equal((template.innerHTML.match(/<button class="menu-item"[^>]+><svg aria-hidden="true"/g) || []).length, 3)
  assert.match(template.innerHTML, /id="folderBar" class="folder-bar hidden"[^>]+role="menu"/)
  assert.doesNotMatch(template.innerHTML, /folder-chip|folder-menu-item/)
  assert.deepEqual(parent.children, [template.content])
})
