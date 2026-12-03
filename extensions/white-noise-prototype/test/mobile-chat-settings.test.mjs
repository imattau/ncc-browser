import assert from 'node:assert/strict'
import test from 'node:test'

import { mountMobileChatSettings, renderMobileMutedChats } from '../mobile-chat-settings.js'

class Stub {
  constructor() { this.children = []; this.listeners = {}; this.textContent = '' }
  replaceChildren(...children) { this.children = [...children] }
  append(...children) { this.children.push(...children) }
  addEventListener(name, callback) { this.listeners[name] = callback }
}

const documentRef = { createElement: () => new Stub() }

test('chat settings keeps extension-specific options inside the Chats destination', () => {
  const template = { content: {}, innerHTML: '' }
  const parent = { replaceChildren(...children) { this.children = [...children] } }
  mountMobileChatSettings(parent, { createElement: () => template })
  assert.match(template.innerHTML, /id="openGestureSettings"[^>]*class="settings-list-row"/)
  assert.match(template.innerHTML, /id="openRecoverySettings"[^>]*class="settings-list-row"/)
  assert.match(template.innerHTML, /Chat behavior/)
})

test('muted chat component renders sorted rows and delegates unmute', () => {
  const list = new Stub()
  const groups = [
    { id: 'b', name: 'Zulu', muted: true },
    { id: 'c', name: 'Active', muted: false },
    { id: 'a', name: 'Alpha', muted: true },
  ]
  const actions = []
  renderMobileMutedChats(list, groups, {
    connected: true,
    onUnmute: (group, button) => actions.push([group.id, button]),
  }, documentRef)

  assert.deepEqual(list.children.map(row => row.children[0].textContent), ['Alpha', 'Zulu'])
  assert.equal(list.children[0].children[1].textContent, 'Unmute')
  list.children[1].children[1].listeners.click()
  assert.equal(actions[0][0], 'b')
  assert.equal(actions[0][1], list.children[1].children[1])
})

test('muted chat component renders connected and disconnected empty states', () => {
  const list = new Stub()
  renderMobileMutedChats(list, [], { connected: false }, documentRef)
  assert.equal(list.children[0].textContent, 'Connect your account to manage muted chats.')
  renderMobileMutedChats(list, [], { connected: true }, documentRef)
  assert.equal(list.children[0].textContent, 'No chats are muted.')
})
