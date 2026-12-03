/** Render onboarding progress and offered actions; snapshot authority and action handling stay in the sidebar. */
const ONBOARDING_STATUS_STAGES = new Set([
  'Reading browser account…',
  'Finding account relays…',
  'Starting MarmotApp onboarding…',
  'Restoring MarmotApp account…',
  'Resuming MarmotApp onboarding…',
  'Configuring MarmotApp relays…',
  'Setting up secure messaging…',
  'Setting up your secure account…',
  'Loading your chats…'
])

/** Hide implementation stages while connecting; show the final connection state. */
export function mobileConnectionStatusLabel(text, { connecting = false, connected = false } = {}) {
  return connecting && !connected && ONBOARDING_STATUS_STAGES.has(text) ? 'Connecting…' : text
}

export function renderMobileOnboardingStatus(steps, actionsTarget, snapshot, {
  hasSetup = false,
  documentRef = globalThis.document
} = {}) {
  steps.replaceChildren()
  actionsTarget.replaceChildren()
  steps.setAttribute('aria-live', 'polite')
  // The underlying Rust flow can emit many fine-grained status updates. Keep
  // the user-facing announcement as one coherent progress message.
  steps.setAttribute('aria-atomic', 'true')
  actionsTarget.setAttribute('aria-live', 'off')
  actionsTarget.setAttribute('aria-atomic', 'true')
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
