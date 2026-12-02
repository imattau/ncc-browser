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
  constructor() { this.children = []; this.dataset = {}; this.attributes = {}; this.textContent = ''; this.disabled = false; this.tabIndex = -1; this.classes = new Set(); this.focused = false; this.clicked = false }
  replaceChildren(...children) { this.children = [...children] }
  append(...children) { this.children.push(...children) }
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

test('shared-media loading, failure, and pagination use mobile status copy', () => {
  const list = new ElementStub()
  const button = new ElementStub()
  renderMobileSharedMediaLoading(list, button, { reset: true, documentRef })
  assert.equal(list.children[0].textContent, 'Loading…')
  assert.equal(button.disabled, true)
  assert.equal(button.textContent, 'Loading…')
  renderMobileSharedMediaPagination(button, { hasMore: true })
  assert.equal(button.disabled, false)
  assert.equal(button.classList.contains('hidden'), false)
  assert.equal(button.textContent, 'Load more')
  renderMobileSharedMediaFailure(list, new Error('Relay unavailable'), documentRef)
  assert.equal(list.children[0].textContent, 'Relay unavailable')
  renderMobileSharedMediaPagination(button, { hasMore: false })
  assert.equal(button.classList.contains('hidden'), true)
})
