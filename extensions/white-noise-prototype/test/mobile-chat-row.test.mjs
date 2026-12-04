import assert from 'node:assert/strict'
import test from 'node:test'

import { createMobileChatEmptyState, createMobileChatRow } from '../mobile-chat-row.js'

class ElementStub {
  constructor(tagName) { this.tagName = tagName; this.children = []; this.listeners = {}; this.classes = new Set() }
  append(...children) { this.children.push(...children) }
  prepend(...children) { this.children.unshift(...children) }
  addEventListener(name, callback) { this.listeners[name] = callback }
  attributes = new Map()
  setAttribute(name, value) { this.attributes.set(name, value) }
  classList = { toggle: (name, enabled) => enabled ? this.classes.add(name) : this.classes.delete(name) }
  click() { this.listeners.click?.({ stopPropagation() {} }) }
}

const documentRef = {
  createElement: tagName => new ElementStub(tagName),
  createTextNode: textContent => ({ textContent })
}

test('chat row accessible name includes visible preview, time, and row states', () => {
  const row = createMobileChatRow({
    name: 'Max',
    unread: true,
    pinned: true,
    muted: true,
    last: { content: 'You are a lost cause after all…', created_at: 1_764_000_000 },
    status: 'active'
  }, {
    documentRef,
    formatTimestamp: () => 'Mon'
  })

  assert.equal(row.children[0].attributes.get('aria-label'), 'Max, You are a lost cause after all…, Mon, Pinned, Muted, Unread')
})

test('chat row accessible name follows asynchronously discovered direct-chat names', async () => {
  const row = createMobileChatRow({
    name: 'Encrypted group',
    instance: { snapshot: { members: ['mine', 'other'] } },
    last: { content: 'Hello', created_at: 1_764_000_000 }
  }, {
    documentRef,
    currentPubkey: 'mine',
    loadProfile: async () => ({ name: 'Max' }),
    formatTimestamp: () => 'Mon'
  })
  row.isConnected = true
  await new Promise(resolve => setImmediate(resolve))

  assert.equal(row.children[0].attributes.get('aria-label'), 'Max, Encrypted group, Hello, Mon')
})

test('Rust direct chats load the selected peer profile avatar', async () => {
  let loaded = null
  const group = { name: 'Max', marmotApp: true, peerPubkey: 'other', instance: null }
  const row = createMobileChatRow(group, {
    documentRef,
    currentPubkey: 'mine',
    loadProfile: async pubkey => { loaded = pubkey; return { name: 'Max', pictureDataUrl: 'data:image/png;base64,AA==' } },
    setAvatar: (element, profile) => { element.profile = profile }
  })
  row.isConnected = true
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(loaded, 'other')
  assert.equal(row.children[0].children[0].profile.pictureDataUrl, 'data:image/png;base64,AA==')
})

test('a quarantined Rust conversation opens recovery details without chat actions', () => {
  const calls = []
  const group = { idStr: 'a'.repeat(64), name: 'Conversation needs recovery', marmotApp: true, recoveryRequired: true, status: 'recovery required' }
  const row = createMobileChatRow(group, {
    documentRef,
    onOpen: value => calls.push(['open', value.idStr]),
    onMenu: () => calls.push(['menu'])
  })
  const [open, menu] = row.children

  assert.equal(menu.classes.has('hidden'), true)
  open.click()
  row.listeners.contextmenu({ preventDefault() {} })
  assert.deepEqual(calls, [['open', group.idStr]])
})

test('account setup empty state shows only a live progress indication', () => {
  const state = createMobileChatEmptyState({
    documentRef,
    title: 'Setting up your secure account…',
    progress: true
  })

  assert.equal(state.attributes.get('role'), 'status')
  assert.equal(state.attributes.get('aria-live'), 'polite')
  assert.deepEqual(state.children.map(child => child.textContent || ''), ['', 'Setting up your secure account…'])
  assert.equal(state.children[0].className, 'progress-spinner')
  assert.equal(state.children[0].attributes.get('aria-hidden'), 'true')
  assert.equal(state.children[1].tagName, 'strong')
})
