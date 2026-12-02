import assert from 'node:assert/strict'
import test from 'node:test'

import { createMobileChatRow } from '../mobile-chat-row.js'

class ElementStub {
  constructor(tagName) { this.tagName = tagName; this.children = []; this.listeners = {}; this.classes = new Set() }
  append(...children) { this.children.push(...children) }
  addEventListener(name, callback) { this.listeners[name] = callback }
  setAttribute() {}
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
