import assert from 'node:assert/strict'
import test from 'node:test'
import { renderMobileAccountConnectButtons } from '../mobile-account-connect.js'

function createButton() {
  const classes = new Set()
  const attributes = new Map()
  return {
    classes,
    attributes,
    classList: { toggle: (name, enabled) => enabled ? classes.add(name) : classes.delete(name) },
    setAttribute: (name, value) => attributes.set(name, value),
    disabled: false,
    textContent: ''
  }
}

function createDocument() {
  const buttons = new Map([
    ['connectButton', createButton()],
    ['connectButtonSettings', createButton()]
  ])
  return { buttons, getElementById: id => buttons.get(id) || null }
}

test('both account entry points show a disabled setup state while connecting', () => {
  const documentRef = createDocument()
  renderMobileAccountConnectButtons(documentRef, { connected: false, connecting: true })

  for (const button of documentRef.buttons.values()) {
    assert.equal(button.disabled, true)
    assert.equal(button.textContent, 'Setting up…')
    assert.equal(button.attributes.get('aria-busy'), 'true')
    assert.equal(button.classes.has('hidden'), false)
  }
})

test('pending onboarding hides account entry points and keeps them marked busy', () => {
  const documentRef = createDocument()
  renderMobileAccountConnectButtons(documentRef, { connected: false, connecting: false, onboardingPending: true })

  for (const button of documentRef.buttons.values()) {
    assert.equal(button.disabled, true)
    assert.equal(button.textContent, 'Setting up…')
    assert.equal(button.attributes.get('aria-busy'), 'true')
    assert.equal(button.classes.has('hidden'), true)
  }
})

test('connected account hides both connect actions and clears their busy state', () => {
  const documentRef = createDocument()
  renderMobileAccountConnectButtons(documentRef, { connected: true, connecting: false })

  for (const button of documentRef.buttons.values()) {
    assert.equal(button.disabled, true)
    assert.equal(button.textContent, 'Connect account')
    assert.equal(button.attributes.get('aria-busy'), 'false')
    assert.equal(button.classes.has('hidden'), true)
  }
})

test('failed or incomplete onboarding restores an enabled connect action', () => {
  const documentRef = createDocument()
  renderMobileAccountConnectButtons(documentRef, { connected: false, connecting: false })

  for (const button of documentRef.buttons.values()) {
    assert.equal(button.disabled, false)
    assert.equal(button.textContent, 'Connect account')
    assert.equal(button.attributes.get('aria-busy'), 'false')
    assert.equal(button.classes.has('hidden'), false)
  }
})
