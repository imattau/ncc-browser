import assert from 'node:assert/strict'
import test from 'node:test'
import { closeMobileSubview, openMobileSubview } from '../mobile-view-navigation.js'

function createView(hidden = false) {
  const classes = new Set(hidden ? ['hidden'] : [])
  return {
    id: '',
    classes,
    dataset: {},
    isConnected: true,
    classList: {
      add: name => classes.add(name),
      remove: name => classes.delete(name),
      contains: name => classes.has(name)
    },
    closest: selector => selector === '.hidden' && classes.has('hidden') ? {} : null,
    focus() { this.focused = true }
  }
}

test('mobile subview opening hides siblings, shows the page, and records launcher focus', () => {
  const container = createView()
  const current = createView()
  const next = createView(true)
  openMobileSubview({
    container,
    pages: [current, next],
    findById: () => next,
    id: 'details',
    returnFocusId: 'groupActions',
    containerClass: 'conversation-subview-open'
  })
  assert.equal(current.classes.has('hidden'), true)
  assert.equal(next.classes.has('hidden'), false)
  assert.equal(next.dataset.returnFocusId, 'groupActions')
  assert.equal(next.focused, true)
  assert.equal(container.classes.has('conversation-subview-open'), true)
})

test('mobile subview close hides pages, clears navigation state, and restores visible launcher', () => {
  const container = createView()
  container.classList.add('main-subview-open')
  const page = createView()
  page.dataset.returnFocusId = 'newChat'
  const launcher = createView()
  assert.equal(closeMobileSubview({
    container,
    pages: [page],
    findById: () => launcher,
    containerClass: 'main-subview-open',
    fallbackFocusId: 'newChat'
  }), true)
  assert.equal(page.classes.has('hidden'), true)
  assert.equal('returnFocusId' in page.dataset, false)
  assert.equal(container.classes.has('main-subview-open'), false)
  assert.equal(launcher.focused, true)
})

test('mobile subview close skips focus when the launcher is hidden and ignores duplicate closes', () => {
  const container = createView()
  container.classList.add('main-subview-open')
  const page = createView()
  const hiddenLauncher = createView()
  hiddenLauncher.classList.add('hidden')
  assert.equal(closeMobileSubview({
    container,
    pages: [page],
    findById: () => hiddenLauncher,
    containerClass: 'main-subview-open',
    fallbackFocusId: 'newChat'
  }), true)
  assert.equal(hiddenLauncher.focused, undefined)
  assert.equal(closeMobileSubview({ container, pages: [page], findById: () => hiddenLauncher, containerClass: 'main-subview-open' }), false)
})
