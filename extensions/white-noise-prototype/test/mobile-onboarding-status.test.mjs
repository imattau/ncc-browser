import assert from 'node:assert/strict'
import test from 'node:test'

import { mobileConnectionStatusLabel, renderMobileOnboardingStatus, shouldOfferOptionalMetadataRefresh } from '../mobile-onboarding-status.js'

class Stub {
  constructor(tagName) {
    this.tagName = tagName
    this.children = []
    this.attributes = {}
    this.classList = { toggle() {}, add() {}, remove() {} }
  }
  replaceChildren(...children) { this.children = [...children] }
  append(...children) { this.children.push(...children) }
  setAttribute(name, value) { this.attributes[name] = value }
}

const documentRef = { createElement: tagName => new Stub(tagName) }

test('connection hides relay and MarmotApp onboarding stages behind one progress label', () => {
  for (const stage of [
    'Reading browser account…',
    'Finding account relays…',
    'Starting MarmotApp onboarding…',
    'Restoring MarmotApp account…',
    'Resuming MarmotApp onboarding…',
    'Configuring MarmotApp relays…',
    'Setting up secure messaging…',
    'Setting up your secure account…',
    'Loading your chats…'
  ]) {
    assert.equal(mobileConnectionStatusLabel(stage, { connecting: true }), 'Connecting…')
  }
  assert.equal(mobileConnectionStatusLabel('Discovering device routes…', { connecting: true }), 'Connecting…')
  assert.equal(mobileConnectionStatusLabel('Connection failed', { connecting: true }), 'Connection failed')
  assert.equal(mobileConnectionStatusLabel('Not connected', { connecting: true }), 'Not connected')
  assert.equal(mobileConnectionStatusLabel('Relay session active', { connected: true }), 'Relay session active')
})

test('onboarding exposes one live progress indication without step details or actions', () => {
  const steps = new Stub('ol')
  const actions = new Stub('div')
  renderMobileOnboardingStatus(steps, actions, {
    revision: 4,
    ready: false,
    steps: [
      { step: 'Profile', status: 'NeedsInput', findings: [{ issue: 'Missing' }], actions: ['Retry', 'EditProfile'] },
      { step: 'Follows', status: 'NeedsInput', findings: [{ issue: 'Missing' }], actions: ['Retry', 'EditFollows'] }
    ]
  }, { hasSetup: true, documentRef })

  assert.equal(steps.attributes['aria-live'], 'polite')
  assert.equal(steps.attributes['aria-atomic'], 'true')
  assert.equal(actions.attributes['aria-live'], 'off')
  assert.equal(actions.attributes['aria-atomic'], 'true')
  assert.equal(steps.children.length, 1)
  assert.equal(steps.children[0].textContent, 'Setting up your secure account…')
  assert.deepEqual(actions.children, [])
})

test('completed or absent onboarding hides the progress indication', () => {
  for (const [snapshot, hasSetup] of [
    [{ ready: true, steps: [] }, true],
    [null, false]
  ]) {
    const steps = new Stub('ol')
    const actions = new Stub('div')
    renderMobileOnboardingStatus(steps, actions, snapshot, { hasSetup, documentRef })
    assert.deepEqual(steps.children, [])
    assert.deepEqual(actions.children, [])
  }
})

test('completed onboarding offers a retry only for skipped optional metadata', () => {
  assert.equal(shouldOfferOptionalMetadataRefresh({
    ready: true,
    steps: [
      { step: 'Profile', status: 'Skipped', actions: ['Retry'] },
      { step: 'Follows', status: 'Passed', actions: ['Retry'] }
    ]
  }), true)
  assert.equal(shouldOfferOptionalMetadataRefresh({
    ready: true,
    steps: [
      { step: 'Profile', status: 'Passed', actions: ['Retry'] },
      { step: 'Follows', status: 'Passed', actions: ['Retry'] }
    ]
  }), false)
  assert.equal(shouldOfferOptionalMetadataRefresh({
    ready: false,
    steps: [{ step: 'Profile', status: 'Skipped', actions: ['Retry'] }]
  }), false)
})
