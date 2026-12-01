import assert from 'node:assert/strict'
import test from 'node:test'

import {
  dismissOnboardingEditor,
  onboardingEditorDraftChanged,
  snapshotOnboardingEditorDraft,
} from '../onboarding-editor-draft.js'

function makeEditor(fields = []) {
  const classes = new Set(['hidden'])
  return {
    dataset: {},
    classList: {
      add(name) { classes.add(name) },
      remove(name) { classes.delete(name) },
      contains(name) { return classes.has(name) },
    },
    querySelectorAll() { return fields },
  }
}

function makeField(key, identity, value) {
  return { dataset: { [key]: identity }, value }
}

test('onboarding editor detects changed profile, follow, and relay drafts', () => {
  const fields = [
    makeField('profileField', 'name', 'Alice'),
    makeField('followList', 'follows', 'a'.repeat(64)),
    makeField('relayRole', 'read_relays', 'wss://relay.example'),
  ]
  const editor = makeEditor(fields)
  editor.classList.remove('hidden')
  editor.dataset.initialDraft = snapshotOnboardingEditorDraft(editor)
  assert.equal(onboardingEditorDraftChanged(editor), false)

  fields[1].value = 'b'.repeat(64)
  assert.equal(onboardingEditorDraftChanged(editor), true)
})

test('discovery relay drafts are tracked and hidden editors are not dirty', () => {
  const editor = makeEditor([makeField('discoveryRelays', 'discovery_relays', '')])
  editor.classList.remove('hidden')
  editor.dataset.initialDraft = snapshotOnboardingEditorDraft(editor)
  editor.querySelectorAll()[0].value = 'wss://discovery.example'
  assert.equal(onboardingEditorDraftChanged(editor), true)

  editor.classList.add('hidden')
  assert.equal(onboardingEditorDraftChanged(editor), false)
})

test('dismissing the editor clears its draft snapshot', () => {
  const editor = makeEditor([makeField('profileField', 'name', 'Alice')])
  editor.classList.remove('hidden')
  editor.dataset.initialDraft = snapshotOnboardingEditorDraft(editor)
  editor.querySelectorAll()[0].value = 'Bob'
  dismissOnboardingEditor(editor)

  assert.equal(editor.classList.contains('hidden'), true)
  assert.equal(Object.hasOwn(editor.dataset, 'initialDraft'), false)
  assert.equal(onboardingEditorDraftChanged(editor), false)
})
