import assert from 'node:assert/strict'
import test from 'node:test'
import { captureSettingsOrigin, restoreSettingsOrigin } from '../mobile-settings-navigation.js'

function createView(hidden = false) {
  const classes = new Set(hidden ? ['hidden'] : [])
  return { classes, classList: {
    add: name => classes.add(name),
    remove: name => classes.delete(name)
  } }
}

function createFocusTarget() {
  let focused = false
  return { isConnected: true, focus: () => { focused = true }, get focused() { return focused } }
}

test('settings captures the visible conversation and focused control as its origin', () => {
  const session = {}
  const activeGroup = {}
  const origin = captureSettingsOrigin({
    conversationVisible: true,
    activeGroup,
    session,
    focusedElementId: 'groupActions'
  })

  assert.deepEqual(origin, { view: 'conversation', activeGroup, session, focusedElementId: 'groupActions' })
  const settingsView = createView()
  const mainView = createView()
  const conversationView = createView(true)
  const focusTarget = createFocusTarget()
  assert.equal(restoreSettingsOrigin({
    origin,
    session,
    activeGroup,
    settingsView,
    mainView,
    conversationView,
    findById: id => id === 'groupActions' ? focusTarget : null
  }), 'conversation')
  assert.equal(settingsView.classes.has('hidden'), true)
  assert.equal(mainView.classes.has('hidden'), true)
  assert.equal(conversationView.classes.has('hidden'), false)
  assert.equal(focusTarget.focused, true)
})

test('settings falls back to chat home when account or group changed', () => {
  const session = {}
  const activeGroup = {}
  const origin = captureSettingsOrigin({ conversationVisible: true, activeGroup, session })

  for (const [nextSession, nextGroup] of [[{}, activeGroup], [session, {}]]) {
    const settingsView = createView()
    const mainView = createView(true)
    const conversationView = createView()
    assert.equal(restoreSettingsOrigin({
      origin,
      session: nextSession,
      activeGroup: nextGroup,
      settingsView,
      mainView,
      conversationView,
      findById: () => null
    }), 'main')
    assert.equal(settingsView.classes.has('hidden'), true)
    assert.equal(mainView.classes.has('hidden'), false)
    assert.equal(conversationView.classes.has('hidden'), true)
  }
})

test('settings opened from chat home restores chat home', () => {
  const origin = captureSettingsOrigin({ conversationVisible: false, activeGroup: {}, session: {}, focusedElementId: 'setupButton' })
  assert.equal(origin.view, 'main')
  const settingsView = createView()
  const mainView = createView(true)
  const conversationView = createView(true)
  const focusTarget = createFocusTarget()
  assert.equal(restoreSettingsOrigin({
    origin,
    session: {},
    activeGroup: {},
    settingsView,
    mainView,
    conversationView,
    findById: id => id === 'setupButton' ? focusTarget : null
  }), 'main')
  assert.equal(settingsView.classes.has('hidden'), true)
  assert.equal(mainView.classes.has('hidden'), false)
  assert.equal(conversationView.classes.has('hidden'), true)
  assert.equal(focusTarget.focused, true)
})
