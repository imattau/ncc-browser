/** Render onboarding progress and offered actions; snapshot authority and action handling stay in the sidebar. */
export function renderMobileOnboardingStatus(steps, actionsTarget, snapshot, {
  hasSetup = false,
  showActions = false,
  connectionAttempt = false,
  documentRef = globalThis.document
} = {}) {
  steps.replaceChildren()
  actionsTarget.replaceChildren()
  steps.setAttribute('aria-live', 'polite')
  steps.setAttribute('aria-atomic', 'false')
  actionsTarget.setAttribute('aria-live', 'polite')
  actionsTarget.setAttribute('aria-atomic', 'false')
  steps.classList.toggle('hidden', !hasSetup)
  actionsTarget.classList.toggle('hidden', !showActions)
  if (!hasSetup) return
  const labels = { Profile: 'Profile', Follows: 'Follow list', Relays: 'Relays', InboxRelays: 'Inbox relays', SingleDevice: 'Device setup', KeyPackage: 'Encryption keys' }
  for (const item of snapshot.steps || []) {
    const row = documentRef.createElement('li')
    row.dataset.status = String(item.status || 'Pending').toLowerCase()
    const name = documentRef.createElement('strong')
    name.textContent = labels[item.step] || String(item.step || 'Setup')
    const status = documentRef.createElement('span')
    status.textContent = String(item.status || 'Pending').replace(/([a-z])([A-Z])/g, '$1 $2')
    const finding = item.findings?.find(value => value.issue)
    if (finding) status.textContent += ` · ${String(finding.issue).replace(/([a-z])([A-Z])/g, '$1 $2')}`
    row.append(name, status)
    steps.append(row)
  }
  const notice = snapshot.single_device_notice
  if (notice) {
    const row = documentRef.createElement('li')
    row.className = 'onboarding-device-notice'
    const title = documentRef.createElement('strong')
    title.textContent = 'Device discovery'
    const detail = documentRef.createElement('span')
    const finding = notice.discovery === 'OtherInstallationPossible'
      ? 'Another installation may exist.'
      : notice.discovery === 'NoneFound'
        ? 'No other installation was found.'
        : 'The relay search did not confirm another installation.'
    detail.textContent = `${finding}${notice.discovery_complete ? ' Search completed.' : ' Search was incomplete.'}`
    row.append(title, detail)
    if (Array.isArray(notice.other_packages) && notice.other_packages.length) {
      const packages = documentRef.createElement('ul')
      for (const item of notice.other_packages) {
        const packageRow = documentRef.createElement('li')
        const client = typeof item.client === 'string' && item.client ? item.client : 'Unidentified client'
        const ref = typeof item.key_package_ref_hex === 'string' ? item.key_package_ref_hex : 'package reference unavailable'
        packageRow.textContent = `${client} · ${ref}${item.usable === true ? ' · usable' : ' · usability not confirmed'}`
        packages.append(packageRow)
      }
      row.append(packages)
    }
    steps.append(row)
  }
  const firstActionable = (snapshot.steps || []).find(item =>
    !['Passed', 'Skipped', 'Pending'].includes(item.status) && Array.isArray(item.actions) && item.actions.length
  )
  const supported = ['Retry', 'ReconnectSigner', 'ContinueWithout', 'ContinueAnyway', 'ApproveRepair', 'CancelRepair', 'UseRecommendedRelays', 'RemoveUnusableRelays', 'EditRelays', 'EditProfile', 'EditFollows', 'EditDiscoveryRelays']
  const actionLabels = {
    Retry: 'Retry this setup check',
    ReconnectSigner: 'Retry with the browser account',
    ContinueWithout: 'Continue without this optional step',
    ContinueAnyway: 'Continue with single-device setup',
    ApproveRepair: 'Approve the reviewed update',
    CancelRepair: 'Discard the proposed update',
    UseRecommendedRelays: 'Preview recommended relay repair',
    RemoveUnusableRelays: 'Preview removal of unusable relays',
    EditRelays: 'Edit relay list', EditProfile: 'Edit profile', EditFollows: 'Edit follow list', EditDiscoveryRelays: 'Change device discovery relays'
  }
  if (!firstActionable) return
  const offered = firstActionable.actions.filter(action => supported.includes(action))
  if (firstActionable.step === 'Profile' && firstActionable.status === 'NeedsInput' &&
      firstActionable.findings?.some(value => value.issue === 'Missing') &&
      (offered.includes('Retry') || offered.includes('ContinueWithout'))) {
    const note = documentRef.createElement('p')
    note.className = 'field-hint'
    note.textContent = 'Profile information is optional and is not needed to sign in. No Nostr profile (kind 0) was found yet; you can retry discovery later, continue without it, or enter metadata for review. Nothing is published until you approve a proposed profile.'
    actionsTarget.append(note)
  }
  if (firstActionable.step === 'Follows' && firstActionable.status === 'NeedsInput' &&
      firstActionable.findings?.some(value => value.issue === 'Missing') &&
      (offered.includes('Retry') || offered.includes('ContinueWithout'))) {
    const note = documentRef.createElement('p')
    note.className = 'field-hint'
    note.textContent = 'Your follow list is optional and is not needed to sign in. No Nostr follow list (kind 3) was found on the discovery relays; you can retry discovery later, continue without it, or enter followed public keys for review. Nothing is published until you approve the proposal.'
    actionsTarget.append(note)
  }
  if (['Profile', 'Follows'].includes(firstActionable.step) &&
      (firstActionable.status === 'RetryableFailure' ||
        firstActionable.findings?.some(value => value.issue === 'DiscoveryIncomplete')) &&
      offered.includes('Retry')) {
    const itemName = firstActionable.step === 'Profile' ? 'profile metadata' : 'follow list'
    const note = documentRef.createElement('p')
    note.className = 'field-hint'
    note.textContent = `NCC could not finish checking the discovery relays for this account's ${itemName}. This does not mean the event is missing. Retry the check${offered.includes('EditDiscoveryRelays') ? ' or change the discovery relays and search again' : ''}. No account metadata is changed or published by a retry.`
    actionsTarget.append(note)
  }
  for (const action of offered) {
    const button = documentRef.createElement('button')
    button.type = 'button'
    button.className = ['ApproveRepair', 'ContinueAnyway', 'ContinueWithout'].includes(action) ? 'primary' : 'secondary'
    button.disabled = connectionAttempt
    if (['EditRelays', 'EditProfile', 'EditFollows', 'EditDiscoveryRelays'].includes(action)) {
      button.dataset.onboardingEdit = action
      button.dataset.onboardingStep = firstActionable.step
      button.textContent = action === 'EditProfile' && firstActionable.step === 'Profile' ? 'Set profile metadata' : actionLabels[action]
    } else {
      button.dataset.onboardingAction = action
      button.dataset.onboardingStep = firstActionable.step
      button.dataset.onboardingRevision = String(
        action === 'ApproveRepair' && snapshot.proposal?.step === firstActionable.step
          ? snapshot.proposal.revision
          : snapshot.revision
      )
      button.textContent = action === 'Retry' && firstActionable.step === 'Profile'
        ? 'Retry profile discovery'
        : action === 'ContinueWithout' && firstActionable.step === 'Profile'
          ? 'Skip profile and continue'
          : action === 'ContinueWithout' && firstActionable.step === 'Follows'
            ? 'Skip follow list and continue'
            : actionLabels[action]
    }
    actionsTarget.append(button)
  }
  if (!offered.length) {
    const note = documentRef.createElement('p')
    note.className = 'field-hint'
    note.textContent = `${labels[firstActionable.step] || firstActionable.step} needs an edit that is not available in this sidebar yet.`
    actionsTarget.append(note)
  }
  actionsTarget.title = `Actions for ${labels[firstActionable.step] || firstActionable.step}.`
}
