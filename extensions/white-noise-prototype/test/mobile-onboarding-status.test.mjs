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
