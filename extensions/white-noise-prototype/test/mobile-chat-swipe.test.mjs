import assert from 'node:assert/strict'
import test from 'node:test'

import {
  mountMobileChatGestureSettings,
  normalizeChatSwipeActions,
  renderMobileChatGestureSettings,
  wrapMobileChatRow
} from '../mobile-chat-swipe.js'

class Stub {
  constructor(tag = '') {
    this.tag = tag
    this.children = []
    this.listeners = {}
    this.attributes = {}
    this.classes = new Set()
    this.style = {}
    this.value = ''
    this.textContent = ''
  }
  append(...nodes) { this.children.push(...nodes) }
  addEventListener(name, callback) { this.listeners[name] = callback }
  setAttribute(name, value) { this.attributes[name] = value }
  closest(selector) { return selector === 'button' && this.tag === 'button' ? this : null }
  setPointerCapture() {}
  classList = {
    add: name => this.classes.add(name),
    remove: (...names) => names.forEach(name => this.classes.delete(name)),
    toggle: (name, force) => force ? this.classes.add(name) : this.classes.delete(name)
  }
}

const documentRef = { createElement: tag => new Stub(tag) }

test('chat swipe preferences default safely to Off for invalid values', () => {
  assert.deepEqual(normalizeChatSwipeActions({ left: 'delete', right: 'pinUnpin' }), { left: 'off', right: 'pinUnpin' })
  assert.deepEqual(normalizeChatSwipeActions(), { left: 'off', right: 'off' })
})

test('chat row commits an enabled physical-direction swipe beyond threshold', () => {
  const row = new Stub('article')
  const calls = []
  const shell = wrapMobileChatRow(row, {
    rightAction: 'pinUnpin',
    rightLabel: 'Pin',
    threshold: 70,
    documentRef,
    onAction: action => calls.push(action)
  })
  const target = new Stub('span')
  shell.listeners.pointerdown({ pointerType: 'touch', button: 0, clientX: 20, clientY: 15, pointerId: 1, target })
  shell.listeners.pointermove({ clientX: 110, clientY: 18, pointerId: 1, target, preventDefault() {} })
  assert.equal(row.style.transform, 'translateX(90px)')
  assert.equal(shell.classes.has('swiping-right'), true)
  shell.listeners.pointerup({ pointerId: 1 })
  assert.deepEqual(calls, ['pinUnpin'])
  assert.equal(row.style.transform, '')
  assert.equal(shell.classes.size, 0)
})

test('chat row ignores short swipes, disabled directions, and action buttons', () => {
  const row = new Stub('article')
  const calls = []
  const shell = wrapMobileChatRow(row, { rightAction: 'off', leftAction: 'muteUnmute', documentRef, onAction: value => calls.push(value) })
  const target = new Stub('span')
  shell.listeners.pointerdown({ pointerType: 'touch', button: 0, clientX: 80, clientY: 10, pointerId: 1, target })
  shell.listeners.pointermove({ clientX: 20, clientY: 12, pointerId: 1, target, preventDefault() {} })
  shell.listeners.pointerup({ pointerId: 1 })
  const button = new Stub('button')
  shell.listeners.pointerdown({ pointerType: 'touch', button: 0, clientX: 20, clientY: 10, pointerId: 2, target: button })
  shell.listeners.pointermove({ clientX: 100, clientY: 10, pointerId: 2, target: button, preventDefault() {} })
  shell.listeners.pointerup({ pointerId: 2 })
  assert.deepEqual(calls, [])
})

test('chat gesture settings mount labeled per-direction choices and render stored values', () => {
  const parent = new Stub('parent')
  const controls = mountMobileChatGestureSettings(parent, documentRef)
  assert.equal(controls.page.id, 'gestureSettingsView')
  assert.equal(parent.children[0], controls.page)
  assert.equal(controls.selectors.left.id, 'chatSwipeLeft')
  assert.equal(controls.selectors.right.id, 'chatSwipeRight')
  assert.deepEqual(controls.selectors.left.children.map(option => option.value), ['off', 'readUnread', 'muteUnmute', 'pinUnpin'])
  assert.deepEqual(renderMobileChatGestureSettings(controls, { left: 'readUnread', right: 'muteUnmute' }), { left: 'readUnread', right: 'muteUnmute' })
  assert.equal(controls.selectors.left.value, 'readUnread')
  assert.equal(controls.selectors.right.value, 'muteUnmute')
})
