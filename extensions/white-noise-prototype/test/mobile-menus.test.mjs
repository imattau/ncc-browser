import assert from 'node:assert/strict'
import test from 'node:test'
import { bindMobileMenuOutsideDismissal, closeMobileMenu, handleMobileMenuKeydown, openMobileMenu } from '../mobile-menus.js'

function createItem({ hidden = false, disabled = false } = {}) {
  const classes = new Set(hidden ? ['hidden'] : [])
  return {
    disabled,
    focused: false,
    classList: { contains: name => classes.has(name) },
    focus() { this.focused = true }
  }
}

function keyEvent(key, { shiftKey = false } = {}) {
  return {
    key,
    shiftKey,
    prevented: false,
    stopped: false,
    preventDefault() { this.prevented = true },
    stopPropagation() { this.stopped = true }
  }
}

test('menu arrows wrap over visible enabled items, and Home/End select bounds', () => {
  const first = createItem()
  const second = createItem()
  const hidden = createItem({ hidden: true })
  const disabled = createItem({ disabled: true })
  const menu = { querySelectorAll: () => [first, hidden, second, disabled] }

  const down = keyEvent('ArrowDown')
  assert.equal(handleMobileMenuKeydown(down, menu, () => {}, { activeElement: first }), true)
  assert.equal(second.focused, true)
  const wrapDown = keyEvent('ArrowDown')
  handleMobileMenuKeydown(wrapDown, menu, () => {}, { activeElement: second })
  assert.equal(first.focused, true)
  const end = keyEvent('End')
  handleMobileMenuKeydown(end, menu, () => {}, { activeElement: first })
  assert.equal(second.focused, true)
  const start = keyEvent('Home')
  handleMobileMenuKeydown(start, menu, () => {}, { activeElement: second })
  assert.equal(first.focused, true)
  assert.equal(down.prevented, true)
})

test('menu keyboard navigation includes radio menu items', () => {
  const action = createItem()
  const folder = createItem()
  const menu = {
    querySelectorAll(selector) {
      assert.equal(selector, '[role="menuitem"], [role="menuitemradio"]')
      return [action, folder]
    }
  }
  const event = keyEvent('ArrowDown')
  assert.equal(handleMobileMenuKeydown(event, menu, () => {}, { activeElement: action }), true)
  assert.equal(folder.focused, true)
})

test('Escape closes and restores focus while optionally stopping propagation', () => {
  let result
  const event = keyEvent('Escape')
  handleMobileMenuKeydown(event, { querySelectorAll: () => [] }, (...args) => { result = args }, { stopEscape: true })
  assert.deepEqual(result, [true])
  assert.equal(event.prevented, true)
  assert.equal(event.stopped, true)
})

test('Tab closes without consuming normal focus movement', () => {
  let calls = 0
  const event = keyEvent('Tab', { shiftKey: true })
  assert.equal(handleMobileMenuKeydown(event, { querySelectorAll: () => [] }, () => { calls += 1 }), true)
  assert.equal(calls, 1)
  assert.equal(event.prevented, false)
})

test('mobile menu open and close synchronize visibility, expanded state, and focus', () => {
  const classes = new Set(['hidden'])
  const item = createItem()
  const menu = {
    classList: {
      add: name => classes.add(name),
      remove: name => classes.delete(name),
      contains: name => classes.has(name)
    },
    querySelector: () => item
  }
  const attributes = {}
  const trigger = {
    isConnected: true,
    closest: () => null,
    setAttribute: (name, value) => { attributes[name] = value },
    focus() { this.focused = true }
  }

  openMobileMenu(menu, trigger)
  assert.equal(classes.has('hidden'), false)
  assert.equal(attributes['aria-expanded'], 'true')
  assert.equal(item.focused, true)
  assert.equal(closeMobileMenu(menu, trigger, { restoreFocus: true }), true)
  assert.equal(classes.has('hidden'), true)
  assert.equal(attributes['aria-expanded'], 'false')
  assert.equal(trigger.focused, true)
  assert.equal(closeMobileMenu(menu, trigger), false)
})

test('outside clicks close only menus whose trigger/content region was missed', () => {
  let listener
  let removed
  const documentRef = {
    addEventListener: (name, callback) => { assert.equal(name, 'click'); listener = callback },
    removeEventListener: (name, callback) => { removed = name === 'click' && callback === listener }
  }
  const closed = []
  const dispose = bindMobileMenuOutsideDismissal(documentRef, [
    { insideSelector: '#groupMenu, .row-menu', close: () => closed.push('group') },
    { insideSelector: '#newChatMenu, #newChat', close: () => closed.push('new') }
  ])
  listener({ target: { closest: () => null } })
  assert.deepEqual(closed, ['group', 'new'])
  closed.length = 0
  listener({ target: { closest: selector => selector.includes('#newChat') ? {} : null } })
  assert.deepEqual(closed, ['group'])
  dispose()
  assert.equal(removed, true)
})
