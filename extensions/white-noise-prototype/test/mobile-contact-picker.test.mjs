import assert from 'node:assert/strict'
import test from 'node:test'

import { renderMobileContactPickerStep } from '../mobile-contact-picker.js'

class Stub {
  constructor() {
    this.textContent = ''
    this.disabled = false
    this.attributes = {}
    this.classes = new Set()
  }
  setAttribute(name, value) { this.attributes[name] = value }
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
