import assert from 'node:assert/strict'
import test from 'node:test'

import { renderMobilePollCard } from '../mobile-poll-card.js'

class Element {
  constructor(tag) {
    this.tag = tag
    this.children = []
    this.listeners = {}
    this.attributes = {}
    this.textContent = ''
    this.disabled = false
    this.hidden = false
    this.open = false
  }

  append(...children) { this.children.push(...children) }
  setAttribute(name, value) { this.attributes[name] = value }
  replaceChildren(...children) { this.children = [...children] }
  addEventListener(name, listener) { this.listeners[name] = listener }
  click() { return this.listeners.click?.() }
  toggle() { return this.listeners.toggle?.() }
}

const documentRef = { createElement: tag => new Element(tag) }
const poll = { content: 'Which option?', id: 'poll-id' }
const view = () => ({
  options: [{ id: 'tea', label: 'Tea' }, { id: 'coffee', label: 'Coffee' }],
  type: 'singlechoice', myVote: [], totals: new Map(), participants: 0,
  ended: false, paginatedVotes: true, latestVotes: new Map(),
})

test('mobile poll card opens a separate voter view for participants', async () => {
  const row = new Element('row')
  let opened = 0
  renderMobilePollCard(row, poll, { ...view(), participants: 2 }, { documentRef, onViewVotes: () => opened++ })
  const action = row.children[2].children[1]
  assert.equal(action.textContent, 'View votes')
  action.click()
  assert.equal(opened, 1)
})

test('mobile poll card hides the voter action when there are no participants', () => {
  const row = new Element('row')
  renderMobilePollCard(row, poll, view(), { documentRef })
  assert.equal(row.children[2].children.length, 1)
})
