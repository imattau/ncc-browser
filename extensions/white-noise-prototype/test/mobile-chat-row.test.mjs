import assert from 'node:assert/strict'
import test from 'node:test'

import { createMobileChatEmptyState, createMobileChatRow } from '../mobile-chat-row.js'

class ElementStub {
  constructor(tagName) { this.tagName = tagName; this.children = []; this.listeners = {}; this.classes = new Set() }
  append(...children) { this.children.push(...children) }
  addEventListener(name, callback) { this.listeners[name] = callback }
  attributes = new Map()
  setAttribute(name, value) { this.attributes.set(name, value) }
  classList = { toggle: (name, enabled) => enabled ? this.classes.add(name) : this.classes.delete(name) }
  click() { this.listeners.click?.({ stopPropagation() {} }) }
}

const documentRef = { createElement: tagName => new ElementStub(tagName) }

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
