import assert from 'node:assert/strict'
import test from 'node:test'

import { renderMobileContactChoices, renderMobileContactFailure, renderMobileContactLoading, renderMobileContactPickerStep } from '../mobile-contact-picker.js'

class Stub {
  constructor() {
    this.textContent = ''
    this.disabled = false
    this.attributes = {}
    this.classes = new Set()
    this.children = []
    this.dataset = {}
  }
  setAttribute(name, value) { this.attributes[name] = value }
  append(...children) { this.children.push(...children) }
  replaceChildren(...children) { this.children = [...children] }
  addEventListener() {}
  classList = {
    toggle: (name, enabled) => enabled ? this.classes.add(name) : this.classes.delete(name),
    contains: name => this.classes.has(name),
  }
}

function setup() {
  return {
    page: new Stub(), title: new Stub(), back: new Stub(), tools: [new Stub(), new Stub()],
    list: new Stub(), directForm: new Stub(), selectedReview: new Stub(), reviewAction: new Stub(),
  }
}

test('contact picker renders the chat-selection page and address form', () => {
  const nodes = setup()
  renderMobileContactPickerStep(nodes, { purpose: 'chat', selectedCount: 0 })

  assert.equal(nodes.title.textContent, 'New chat')
  assert.equal(nodes.back.attributes['aria-label'], 'Back')
  assert.equal(nodes.directForm.classList.contains('hidden'), false)
  assert.equal(nodes.list.classList.contains('hidden'), false)
  assert.equal(nodes.reviewAction.classList.contains('hidden'), true)
  assert.equal(nodes.reviewAction.disabled, true)
})

test('invite review hides selection tools and returns a count-aware action', () => {
  const nodes = setup()
  let renderedReview = false
  renderMobileContactPickerStep(nodes, {
    purpose: 'invite', reviewing: true, selectedCount: 2,
    onRenderReview: () => { renderedReview = true },
  })

  assert.equal(nodes.title.textContent, 'Review members')
  assert.equal(nodes.back.attributes['aria-label'], 'Back to member selection')
  assert.ok(nodes.tools.every(node => node.classList.contains('hidden')))
  assert.equal(nodes.list.classList.contains('hidden'), true)
  assert.equal(nodes.directForm.classList.contains('hidden'), true)
  assert.equal(nodes.selectedReview.classList.contains('hidden'), false)
  assert.equal(nodes.reviewAction.textContent, 'Use 2 selected members')
  assert.equal(nodes.reviewAction.disabled, false)
  assert.equal(renderedReview, true)
})

test('contact choices merge duplicate relay profiles, filter, and retain selected state', () => {
  const list = new Stub()
  const contacts = [
    { pubkey: 'aa', displayName: 'Alice', nip05: 'alice.example' },
    { pubkey: 'bb', name: 'Bob' },
  ]
  const relayProfiles = [{ pubkey: 'aa', name: 'Relay Alice' }, { pubkey: 'cc', name: 'Carol' }]
  const rendered = renderMobileContactChoices(list, {
    contacts,
    relayProfiles,
    query: 'alice',
    purpose: 'invite',
    eligibleKeys: new Set(['aa', 'cc']),
    selectedKeys: new Set(['aa']),
    formatAddress: value => `short-${value}`,
    documentRef: { createElement: () => new Stub() },
  })

  assert.deepEqual(rendered, [contacts[0]])
  assert.equal(list.children.length, 1)
  assert.equal(list.children[0].children[1].children[0].textContent, 'Alice')
  assert.equal(list.children[0].children[1].children[1].textContent, 'alice.example')
  assert.equal(list.children[0].attributes['aria-pressed'], 'true')
  assert.equal(list.children[0].classes.has('contact-choice-selected'), true)
})

test('contact choices explain ineligible invite matches and empty contact lists', () => {
  const list = new Stub()
  renderMobileContactChoices(list, {
    contacts: [{ pubkey: 'aa', name: 'Alice' }],
    query: 'alice', purpose: 'invite', eligibleKeys: new Set(),
    documentRef: { createElement: () => new Stub() },
  })
  assert.match(list.children[0].textContent, /already members or have an outstanding invitation/)

  renderMobileContactChoices(list, {
    purpose: 'chat', documentRef: { createElement: () => new Stub() },
  })
  assert.match(list.children[0].textContent, /Follow someone or enter their npub/)
})

test('contact picker loading and failure states use the mobile empty-state component', () => {
  const list = new Stub()
  const documentRef = { createElement: () => new Stub() }

  renderMobileContactLoading(list, false, documentRef)
  assert.equal(list.children[0].textContent, 'Loading contacts…')
  renderMobileContactLoading(list, true, documentRef)
  assert.equal(list.children[0].textContent, 'Refreshing contacts…')
  renderMobileContactFailure(list, new Error('Host contacts service is offline.'), documentRef)
  assert.equal(list.children[0].textContent, 'Host contacts service is offline.')
})
