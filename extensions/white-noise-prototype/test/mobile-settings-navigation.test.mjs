import assert from 'node:assert/strict'
import test from 'node:test'
import { closeMobileSubview, openMobileSubview } from '../mobile-view-navigation.js'
import { captureSettingsOrigin, restoreSettingsOrigin, showChatHomeView, showSettingsView } from '../mobile-settings-navigation.js'
import { mountMobileSettingsView } from '../mobile-settings-view.js'

function createView(hidden = false) {
  const classes = new Set(hidden ? ['hidden'] : [])
  return {
    classes,
    dataset: {},
    classList: {
      add: name => classes.add(name),
      remove: name => classes.delete(name),
      contains: name => classes.has(name)
    },
    focus() { this.focused = true }
  }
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

test('settings page navigation opens and focuses a page, then restores its launcher', () => {
  const settingsView = createView()
  const page = createView(true)
  const launcher = createFocusTarget()
  openMobileSubview({
    container: settingsView,
    pages: [page],
    findById: id => id === 'accountSettingsView' ? page : launcher,
    id: 'accountSettingsView',
    returnFocusId: 'openAccountSettings',
    containerClass: 'settings-subview-open'
  })
  assert.equal(settingsView.classes.has('settings-subview-open'), true)
  assert.equal(page.classes.has('hidden'), false)
  assert.equal(page.focused, true)

  closeMobileSubview({ container: settingsView, pages: [page], findById: () => launcher, containerClass: 'settings-subview-open' })
  assert.equal(settingsView.classes.has('settings-subview-open'), false)
  assert.equal(page.classes.has('hidden'), true)
  assert.equal('returnFocusId' in page.dataset, false)
  assert.equal(launcher.focused, true)
})

test('closing a nested settings page restores its parent before focusing the launcher', () => {
  const settingsView = createView()
  settingsView.classList.add('settings-subview-open')
  const child = createView()
  const parent = createView(true)
  const launcher = createFocusTarget()
  child.dataset.returnFocusId = 'manageDevicesButton'
  child.dataset.returnViewId = 'accountSettingsView'

  closeMobileSubview({
    container: settingsView,
    pages: [child, parent],
    findById: id => id === 'accountSettingsView' ? parent : launcher,
    containerClass: 'settings-subview-open'
  })
  assert.equal(parent.classes.has('hidden'), false)
  assert.equal(parent.focused, true)
  assert.equal(launcher.focused, true)
  assert.equal(settingsView.classes.has('settings-subview-open'), true)
  assert.equal('returnViewId' in child.dataset, false)
})

test('top-level settings and chat-home transitions update the mobile view stack', () => {
  const settingsView = createView(true)
  const mainView = createView()
  const conversationView = createView()
  const page = createView()
  assert.equal(showSettingsView({ settingsView, mainView, conversationView, pages: [page] }), true)
  assert.equal(settingsView.classes.has('hidden'), false)
  assert.equal(mainView.classes.has('hidden'), true)
  assert.equal(conversationView.classes.has('hidden'), true)
  assert.equal(page.classes.has('hidden'), true)
  assert.equal(showSettingsView({ settingsView, mainView, conversationView, pages: [page] }), false)

  showChatHomeView({ settingsView, mainView, conversationView })
  assert.equal(settingsView.classes.has('hidden'), true)
  assert.equal(mainView.classes.has('hidden'), false)
  assert.equal(conversationView.classes.has('hidden'), true)
})

test('settings hub uses consistent outline icons for every mobile menu row', () => {
  const template = { content: {}, innerHTML: '' }
  const parent = { replaceChildren(...children) { this.children = children } }
  mountMobileSettingsView(parent, {
    createElement(tag) {
      assert.equal(tag, 'template')
      return template
    }
  })

  const rows = template.innerHTML.match(/class="settings-list-icon"><svg class="mobile-line-icon"/g) || []
  assert.equal(rows.length, 10)
  assert.doesNotMatch(template.innerHTML, /settings-advanced|openGestureSettings|openRecoverySettings|Experimental/)
  assert.match(template.innerHTML, /settings-profile-qr[^>]*><svg class="mobile-line-icon"/)
  assert.doesNotMatch(template.innerHTML, /<span class="settings-list-icon"[^>]*>[^<]*[◎♧◐文▱✧ⓘ]/)
  assert.deepEqual(parent.children, [template.content])
})
