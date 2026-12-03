import assert from 'node:assert/strict'
import test from 'node:test'

import { renderMobileContactCard } from '../mobile-contact-card.js'

class Stub {
  constructor() { this.children = []; this.listeners = {}; this.textContent = '' }
  append(...children) { this.children.push(...children) }
  addEventListener(name, callback) { this.listeners[name] = callback }
}

test('shared contact card masks its address and delegates copy', () => {
  const parent = new Stub()
  const calls = []
  const documentRef = { createElement: () => new Stub() }
  const npub = `npub1${'a'.repeat(58)}`
  const card = renderMobileContactCard(parent, npub, { documentRef, onCopy: value => calls.push(value) })

  assert.equal(parent.children[0], card)
  assert.equal(card.children[0].textContent, 'Shared contact')
  assert.equal(card.children[1].textContent, `${npub.slice(0, 18)}…${npub.slice(-8)}`)
  assert.equal(card.children[2].textContent, 'Copy profile address')
  card.children[2].listeners.click()
  assert.deepEqual(calls, [npub])
})
