import assert from 'node:assert/strict'
import test from 'node:test'

import { renderMobileInviteInbox } from '../mobile-invite-inbox.js'

class Element {
  constructor(tagName) {
    this.tagName = tagName
    this.children = []
    this.listeners = new Map()
    this.classes = new Set()
    this.classList = {
      toggle: (name, force) => force ? this.classes.add(name) : this.classes.delete(name)
    }
  }
  set className(value) { this.classes = new Set(String(value).split(/\s+/).filter(Boolean)) }
  get className() { return [...this.classes].join(' ') }
  append(...nodes) { this.children.push(...nodes) }
  replaceChildren(...nodes) { this.children = [...nodes] }
  addEventListener(name, listener) { this.listeners.set(name, listener) }
  click() { this.listeners.get('click')?.({ target: this }) }
}

const documentRef = { createElement: tag => new Element(tag) }

test('mobile invitation inbox renders shared cards and delegates dismiss and review actions', () => {
  const section = new Element('section')
  const reviewed = []
  const dismissed = []
  const invitations = [
    { kind: 'compatibility', title: 'Old invitation', detail: 'Invited by Alice', item: { id: 1 } },
    { kind: 'marmot-app', title: 'Rust invitation', detail: 'Authenticated invite', item: { id: 2 } }
  ]

  const cards = renderMobileInviteInbox(section, invitations, {
    documentRef,
    onDismissAll: button => dismissed.push(button),
    onReview: (invitation, button) => reviewed.push([invitation, button])
  })

  assert.equal(section.classes.has('hidden'), false)
  assert.equal(section.children.length, 3)
  assert.deepEqual(cards.map(card => card.details.textContent), ['Invited by Alice', 'Authenticated invite'])
  section.children[0].children[1].click()
  cards[1].element.children[2].children[0].click()
  assert.equal(dismissed.length, 1)
  assert.equal(reviewed.length, 1)
  assert.equal(reviewed[0][0], invitations[1])
})

test('mobile invitation inbox clears and hides when no invitations remain', () => {
  const section = new Element('section')
  section.append(new Element('article'))
  section.classes.add('hidden')

  assert.deepEqual(renderMobileInviteInbox(section, [], { documentRef }), [])
  assert.deepEqual(section.children, [])
  assert.equal(section.classes.has('hidden'), true)
})
