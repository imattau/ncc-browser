const FIELD_KEYS = ['profileField', 'discoveryRelays', 'followList', 'relayRole']

export function snapshotOnboardingEditorDraft(editor) {
  return JSON.stringify([...editor.querySelectorAll('input, textarea')].map(field => {
    const key = FIELD_KEYS.find(candidate => Object.hasOwn(field.dataset, candidate))
    return [key || '', key ? field.dataset[key] : '', field.value]
  }))
}

export function onboardingEditorDraftChanged(editor) {
  return Boolean(editor && !editor.classList.contains('hidden') &&
    typeof editor.dataset.initialDraft === 'string' &&
    snapshotOnboardingEditorDraft(editor) !== editor.dataset.initialDraft)
}

export function dismissOnboardingEditor(editor) {
  editor.classList.add('hidden')
  delete editor.dataset.initialDraft
}
