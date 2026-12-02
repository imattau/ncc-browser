import assert from 'node:assert/strict'
import test from 'node:test'

import {
  handleMobileSharedMediaTabKeydown,
  renderMobileSharedMediaFailure,
  renderMobileSharedMediaLoading,
  renderMobileSharedMediaPagination,
  selectMobileSharedMediaTab,
} from '../mobile-shared-media.js'

class ElementStub {
  constructor() { this.children = []; this.dataset = {}; this.attributes = {}; this.textContent = ''; this.disabled = false; this.tabIndex = -1; this.classes = new Set(); this.focused = false; this.clicked = false; this.parentElement = null }
  replaceChildren(...children) { this.children = [...children] }
  append(...children) { for (const child of children) { child.parentElement = this; this.children.push(child) } }
  querySelector(selector) { return selector === '[data-shared-media-error]' ? this.children.find(child => child.dataset.sharedMediaError) || null : null }
  remove() { if (this.parentElement) this.parentElement.children = this.parentElement.children.filter(child => child !== this) }
  setAttribute(name, value) { this.attributes[name] = value }
  focus() { this.focused = true }
  click() { this.clicked = true }
  classList = {
    add: name => this.classes.add(name),
    remove: name => this.classes.delete(name),
    toggle: (name, enabled) => enabled ? this.classes.add(name) : this.classes.delete(name),
    contains: name => this.classes.has(name),
  }
}

function filters() {
  const tabs = ['Image', 'Video', 'Audio'].map(value => Object.assign(new ElementStub(), { dataset: { mediaFilter: value } }))
  return { tabs, querySelectorAll: () => tabs }
}

const documentRef = { createElement: () => new ElementStub() }

test('shared-media category tabs maintain accessible selection and keyboard navigation', () => {
  const root = filters()
  selectMobileSharedMediaTab(root, 'Video')
  assert.deepEqual(root.tabs.map(tab => [tab.attributes['aria-selected'], tab.tabIndex]), [['false', -1], ['true', 0], ['false', -1]])

  let prevented = false
  const handled = handleMobileSharedMediaTabKeydown({ key: 'End', preventDefault: () => { prevented = true } }, root, root.tabs[0])
  assert.equal(handled, true)
  assert.equal(prevented, true)
  assert.equal(root.tabs[2].focused, true)
  assert.equal(root.tabs[2].clicked, true)
})

test('shared-media initial failure keeps a retryable page and retry loading clears its error', () => {
  const list = new ElementStub()
  const button = new ElementStub()
  renderMobileSharedMediaLoading(list, button, { reset: true, documentRef })
  assert.equal(list.children[0].textContent, 'Loading…')
  assert.equal(button.disabled, true)
  assert.equal(button.textContent, 'Loading…')
  renderMobileSharedMediaFailure(list, new Error('Relay unavailable'), { documentRef })
  renderMobileSharedMediaPagination(button, { hasMore: true })
  assert.equal(list.children[0].textContent, 'Relay unavailable')
  assert.equal(button.disabled, false)
  assert.equal(button.classList.contains('hidden'), false)

  renderMobileSharedMediaLoading(list, button, { reset: false, documentRef })
  assert.equal(list.querySelector('[data-shared-media-error]'), null)
  assert.equal(button.textContent, 'Loading…')
})

test('shared-media pagination failure preserves prior items and still offers retry', () => {
  const list = new ElementStub()
  const item = new ElementStub()
  list.append(item)
  const button = new ElementStub()
  renderMobileSharedMediaPagination(button, { hasMore: true })
  renderMobileSharedMediaFailure(list, new Error('Relay unavailable'), { preserveItems: true, documentRef })
  assert.equal(list.children[0], item)
  assert.equal(list.children[1].textContent, 'Relay unavailable')
  assert.equal(list.children[1].attributes.role, 'status')
  renderMobileSharedMediaPagination(button, { hasMore: false })
  assert.equal(button.classList.contains('hidden'), true)
})
