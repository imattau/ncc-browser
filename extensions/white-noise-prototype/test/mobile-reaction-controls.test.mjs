import assert from 'node:assert/strict'
import test from 'node:test'

import { renderMobileReactionDetails } from '../mobile-reaction-controls.js'

class ElementStub {
  constructor() { this.children = []; this.listeners = {}; this.attributes = {}; this.textContent = ''; this.disabled = false }
  replaceChildren(...children) { this.children = [...children] }
  append(...children) { this.children.push(...children) }
  setAttribute(name, value) { this.attributes[name] = value }
  addEventListener(name, callback) { this.listeners[name] = callback }
}

const documentRef = { createElement: () => new ElementStub() }

test('reaction detail renderer builds filters, reactor rows, and removal action', () => {
  const filters = new ElementStub()
  const people = new ElementStub()
  const reactions = [
    { emoji: '🔥', count: 2, reactors: ['pubkey-a'], reacted: true },
    { emoji: '💜', count: 1, reactors: ['pubkey-b'], reacted: false },
  ]
  const selected = []
  const profiles = []
  const removals = []
  const result = renderMobileReactionDetails(filters, people, reactions, '🔥', {
    label: emoji => emoji === '🔥' ? 'fire' : 'purple heart',
    displayName: key => `Name ${key}`,
    formatAddress: key => `npub-${key}`,
    onSelect: emoji => selected.push(emoji),
    onProfileNeeded: (key, element) => profiles.push([key, element]),
    onRemove: (reaction, button) => removals.push([reaction, button]),
    documentRef,
  })

  assert.equal(result, reactions[0])
  assert.deepEqual(filters.children.map(node => node.attributes['aria-pressed']), ['true', 'false'])
  filters.children[1].listeners.click()
  assert.deepEqual(selected, ['💜'])
  assert.equal(people.children[0].children[0].textContent, 'Name pubkey-a')
  assert.equal(people.children[0].children[1].textContent, 'npub-pubkey-a')
  assert.deepEqual(profiles.map(([key]) => key), ['pubkey-a'])
  assert.equal(people.children[1].textContent, 'Remove your fire reaction')
  people.children[1].listeners.click()
  assert.equal(removals[0][0], reactions[0])
})

test('reaction detail renderer clears stale people when no reaction is selected', () => {
  const filters = new ElementStub()
  const people = new ElementStub()
  people.append(new ElementStub())
  assert.equal(renderMobileReactionDetails(filters, people, [], 'missing', { documentRef }), null)
  assert.equal(filters.children.length, 0)
  assert.equal(people.children.length, 0)
})
