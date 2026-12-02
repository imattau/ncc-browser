import assert from 'node:assert/strict'
import test from 'node:test'
import { createMobileSettingsSearch } from '../mobile-settings-search.js'

class ElementStub {
  constructor(textContent = '') {
    this.textContent = textContent
    this.value = ''
    this.attributes = {}
    this.listeners = {}
    this.classes = new Set()
    this.classList = {
      add: name => this.classes.add(name),
      remove: name => this.classes.delete(name),
      toggle: (name, force = !this.classes.has(name)) => force ? this.classes.add(name) : this.classes.delete(name),
      contains: name => this.classes.has(name)
    }
  }
  addEventListener(name, callback) { this.listeners[name] = callback }
  setAttribute(name, value) { this.attributes[name] = value }
  focus() { this.focused = true }
  click() { this.listeners.click?.() }
  input() { this.listeners.input?.() }
  keydown(key) {
    const event = { key, prevented: false, preventDefault() { this.prevented = true } }
    this.listeners.keydown?.(event)
    return event
  }
}

function makeSearch() {
  const heading = new ElementStub()
  const trigger = new ElementStub()
  const input = new ElementStub()
  input.classList.add('hidden')
  const account = new ElementStub('Account')
  const appearance = new ElementStub('Appearance')
  const notification = new ElementStub('Notifications')
  const accountGroup = new ElementStub()
  const preferenceGroup = new ElementStub()
  const emptyState = new ElementStub()
  emptyState.classList.add('hidden')
  const search = createMobileSettingsSearch({
    heading,
    trigger,
    input,
    groups: [
      { element: accountGroup, rows: [{ element: account }] },
      { element: preferenceGroup, rows: [{ element: appearance }, { element: notification }] }
    ],
    emptyState
  })
  return { heading, trigger, input, account, appearance, notification, accountGroup, preferenceGroup, emptyState, search }
}

test('Settings search opens, filters category rows, and reports empty results', () => {
  const ui = makeSearch()
  ui.trigger.click()
  assert.equal(ui.search.isOpen, true)
  assert.equal(ui.input.focused, true)
  assert.equal(ui.input.classList.contains('hidden'), false)
  assert.equal(ui.trigger.attributes['aria-expanded'], 'true')

  ui.input.value = 'appearance'
  ui.input.input()
  assert.equal(ui.search.filter(), 1)
  assert.equal(ui.account.classList.contains('hidden'), true)
  assert.equal(ui.accountGroup.classList.contains('hidden'), true)
  assert.equal(ui.appearance.classList.contains('hidden'), false)
  assert.equal(ui.notification.classList.contains('hidden'), true)
  assert.equal(ui.preferenceGroup.classList.contains('hidden'), false)
  assert.equal(ui.emptyState.classList.contains('hidden'), true)

  ui.input.value = 'unmatched setting'
  ui.input.input()
  assert.equal(ui.emptyState.classList.contains('hidden'), false)
  assert.equal(ui.accountGroup.classList.contains('hidden'), true)
  assert.equal(ui.preferenceGroup.classList.contains('hidden'), true)
})

test('Escape clears Settings search first, then closes and restores focus', () => {
  const ui = makeSearch()
  ui.trigger.click()
  ui.input.value = 'notification'
  ui.input.input()
  const clear = ui.input.keydown('Escape')
  assert.equal(clear.prevented, true)
  assert.equal(ui.input.value, '')
  assert.equal(ui.search.isOpen, true)
  assert.equal(ui.notification.classList.contains('hidden'), false)

  ui.input.keydown('Escape')
  assert.equal(ui.search.isOpen, false)
  assert.equal(ui.input.classList.contains('hidden'), true)
  assert.equal(ui.heading.classList.contains('search-open'), false)
  assert.equal(ui.trigger.attributes['aria-expanded'], 'false')
  assert.equal(ui.trigger.focused, true)
  assert.equal(ui.preferenceGroup.classList.contains('hidden'), false)
  assert.equal(ui.emptyState.classList.contains('hidden'), true)
})

test('leaving Settings resets an open search and restores every row', () => {
  const ui = makeSearch()
  ui.trigger.click()
  ui.input.value = 'account'
  ui.input.input()
  ui.search.reset()
  assert.equal(ui.search.isOpen, false)
  assert.equal(ui.input.value, '')
  assert.equal(ui.accountGroup.classList.contains('hidden'), false)
  assert.equal(ui.preferenceGroup.classList.contains('hidden'), false)
})
