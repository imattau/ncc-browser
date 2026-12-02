import assert from 'node:assert/strict'
import test from 'node:test'
import { canRestoreSettingsConversation, captureSettingsOrigin } from '../mobile-settings-navigation.js'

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
  assert.equal(canRestoreSettingsConversation(origin, session, activeGroup), true)
})

test('settings falls back to chat home when account or group changed', () => {
  const session = {}
  const activeGroup = {}
  const origin = captureSettingsOrigin({ conversationVisible: true, activeGroup, session })

  assert.equal(canRestoreSettingsConversation(origin, {}, activeGroup), false)
  assert.equal(canRestoreSettingsConversation(origin, session, {}), false)
})

test('settings opened from chat home restores chat home', () => {
  const origin = captureSettingsOrigin({ conversationVisible: false, activeGroup: {}, session: {} })
  assert.equal(origin.view, 'main')
  assert.equal(canRestoreSettingsConversation(origin, {}, {}), false)
})
