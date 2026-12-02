/** Keep both mobile account-entry buttons in sync with the sidebar session. */
export function renderMobileAccountConnectButtons(documentRef, { connected, connecting, onboardingPending = false }) {
  const progress = Boolean(connecting || onboardingPending)
  for (const id of ['connectButton', 'connectButtonSettings']) {
    const button = documentRef.getElementById(id)
    if (!button) continue
    button.classList.toggle('hidden', Boolean(connected || onboardingPending))
    button.disabled = Boolean(connected || progress)
    button.textContent = progress ? 'Setting up…' : 'Connect account'
    button.setAttribute('aria-busy', String(progress))
  }
}
