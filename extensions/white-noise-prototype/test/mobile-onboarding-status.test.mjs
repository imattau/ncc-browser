import assert from 'node:assert/strict'
import test from 'node:test'

import { renderMobileOnboardingStatus } from '../mobile-onboarding-status.js'

class Stub {
  constructor(tagName) {
    this.tagName = tagName
    this.children = []
    this.dataset = {}
    this.attributes = {}
    this.textContent = ''
    this.classList = { toggle() {} }
  }
  replaceChildren(...children) { this.children = [...children] }
  append(...children) { this.children.push(...children) }
  setAttribute(name, value) { this.attributes[name] = value }
}

const documentRef = { createElement: tagName => new Stub(tagName) }

test('onboarding retry and edit actions are disabled while an account action is running', () => {
  const steps = new Stub('ol')
  const actions = new Stub('div')
  const snapshot = {
    revision: 4,
    steps: [{
      step: 'Profile',
      status: 'NeedsInput',
      findings: [{ issue: 'Missing' }],
      actions: ['Retry', 'EditProfile']
    }]
  }

  renderMobileOnboardingStatus(steps, actions, snapshot, {
    hasSetup: true,
    showActions: true,
    connectionAttempt: true,
    documentRef
  })

  assert.equal(steps.attributes['aria-live'], 'polite')
  assert.equal(steps.attributes['aria-atomic'], 'false')
  assert.equal(actions.attributes['aria-live'], 'polite')
  assert.equal(actions.attributes['aria-atomic'], 'false')
  const buttons = actions.children.filter(child => child.tagName === 'button')
  assert.deepEqual(buttons.map(button => button.textContent), [
    'Retry profile discovery',
    'Set profile metadata'
  ])
  assert.ok(buttons.every(button => button.disabled))
})

test('missing follow metadata explains kind-3 retry and reviewed manual entry', () => {
  const steps = new Stub('ol')
  const actions = new Stub('div')
  renderMobileOnboardingStatus(steps, actions, {
    revision: 5,
    steps: [{
      step: 'Follows',
      status: 'NeedsInput',
      findings: [{ issue: 'Missing' }],
      actions: ['Retry', 'EditFollows']
    }]
  }, { hasSetup: true, showActions: true, documentRef })

  const note = actions.children.find(child => child.tagName === 'p')
  assert.match(note.textContent, /kind 3/)
  assert.match(note.textContent, /retry discovery/)
  assert.match(note.textContent, /nothing is published until you approve/i)
  const buttons = actions.children.filter(child => child.tagName === 'button')
  assert.deepEqual(buttons.map(button => button.textContent), [
    'Retry this setup check', 'Edit follow list'
  ])
})

test('incomplete discovery is distinct from a missing profile or follow event', () => {
  for (const step of ['Profile', 'Follows']) {
    const steps = new Stub('ol')
    const actions = new Stub('div')
    renderMobileOnboardingStatus(steps, actions, {
      revision: 6,
      steps: [{
        step,
        status: 'RetryableFailure',
        findings: [{ issue: 'DiscoveryIncomplete' }],
        actions: ['Retry', 'EditDiscoveryRelays']
      }]
    }, { hasSetup: true, showActions: true, documentRef })

    const note = actions.children.find(child => child.tagName === 'p')
    assert.match(note.textContent, /could not finish checking/)
    assert.match(note.textContent, /does not mean the event is missing/)
    assert.match(note.textContent, /change the discovery relays/)
    assert.match(note.textContent, /no account metadata is changed or published/i)
    assert.doesNotMatch(note.textContent, /No Nostr (profile|follow list)/)
  }
})
