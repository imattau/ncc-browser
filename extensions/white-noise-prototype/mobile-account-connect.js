/** Keep both mobile account-entry buttons in sync with the sidebar session. */
export function renderMobileAccountConnectButtons(documentRef, { connected, connecting }) {
  for (const id of ['connectButton', 'connectButtonSettings']) {
    const button = documentRef.getElementById(id)
    if (!button) continue
    button.classList.toggle('hidden', Boolean(connected))
    button.disabled = Boolean(connected || connecting)
    button.textContent = connecting ? 'Connecting…' : 'Connect account'
    button.setAttribute('aria-busy', String(Boolean(connecting)))
  }
}
