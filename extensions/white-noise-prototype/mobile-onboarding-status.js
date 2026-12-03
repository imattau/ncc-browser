/** Render onboarding progress and offered actions; snapshot authority and action handling stay in the sidebar. */
export function renderMobileOnboardingStatus(steps, actionsTarget, snapshot, {
  hasSetup = false,
  documentRef = globalThis.document
} = {}) {
  steps.replaceChildren()
  actionsTarget.replaceChildren()
  steps.setAttribute('aria-live', 'polite')
  steps.setAttribute('aria-atomic', 'false')
  actionsTarget.setAttribute('aria-live', 'polite')
  actionsTarget.setAttribute('aria-atomic', 'false')
  steps.classList.toggle('hidden', !hasSetup)
  actionsTarget.classList.add('hidden')
  if (!hasSetup) return
  if (snapshot?.ready) {
    steps.classList.add('hidden')
    return
  }
  const row = documentRef.createElement('p')
  row.className = 'account-setup-progress'
  row.textContent = 'Setting up your secure account…'
  steps.append(row)
}

/** Offer a quiet retry from Account settings when optional metadata was skipped. */
export function shouldOfferOptionalMetadataRefresh(snapshot) {
  if (!snapshot?.ready) return false
  return ['Profile', 'Follows'].some(step => {
    const state = (snapshot.steps || []).find(item => item.step === step)
    return state?.status === 'Skipped' && state.actions?.includes('Retry')
  })
}
