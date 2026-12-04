/** Mount the mobile account settings surface; account discovery, onboarding state, and actions stay in the sidebar. */
export function inboxRelayRepublishSuccessMessage() {
  return 'Inbox relay list updated. At least one relay acknowledged the declaration. Check relay health if invitations are not arriving.'
}

export function mountMobileAccountSettings(parent, documentRef = globalThis.document) {
  const template = documentRef.createElement('template')
  template.innerHTML = `<div class="view-heading"><button id="closeAccountSettings" type="button" class="icon-button" aria-label="Back to settings">←</button><div><h1 id="accountSettingsPageTitle">Account</h1><p>Browser identity and secure messaging</p></div></div>
    <section class="settings-group" aria-labelledby="browserAccountTitle"><h2 id="browserAccountTitle">Account</h2>
      <div class="settings-card">
        <div class="settings-row"><span class="settings-icon" aria-hidden="true">◉</span><div class="settings-copy"><strong>Browser account</strong><small>Use the active NCC profile to sign messages and invitations.</small></div></div>
        <button id="connectButtonSettings" class="secondary settings-action">Connect account</button>
        <p id="marmotDeviceStatus" class="field-hint" role="status" aria-live="polite">Connect your account to sync encrypted chats and invitations.</p>
        <button id="refreshAccountMetadataButton" type="button" class="secondary settings-action hidden">Refresh account details</button>
        <div id="marmotOnboardingSteps" class="onboarding-steps hidden" role="status" aria-live="polite"></div>
        <div id="marmotOnboardingProposal" class="device-link-state hidden"></div>
        <form id="marmotOnboardingEditor" class="onboarding-editor hidden"><div id="marmotOnboardingEditorFields"></div><div class="invite-actions"><button id="cancelMarmotOnboardingEdit" type="button" class="secondary">Cancel edit</button><button id="marmotOnboardingEditorSubmit" type="submit" class="secondary">Preview changes</button></div></form>
        <div id="marmotOnboardingActions" class="onboarding-actions hidden" aria-label="Available account setup actions"></div>
        <button id="manageDevicesButton" type="button" class="secondary settings-action">Linked devices and chat sync</button>
        <button id="checkInboxRelaysButton" type="button" class="secondary settings-action">Check invitation inbox relays</button>
        <button id="reconnectInboxRelaysButton" type="button" class="secondary settings-action hidden">Reconnect unavailable inbox relays</button>
        <button id="republishInboxRelaysButton" type="button" class="secondary settings-action">Republish inbox relay declaration</button>
        <p id="inboxRelayHealth" class="field-hint" role="status" aria-live="polite">Checks whether your inbox relays answer a query for this account. A healthy response does not prove a particular invitation arrived.</p>
        <button id="cancelMarmotSetup" class="secondary settings-action hidden">Cancel account setup</button>
        <details id="identityDetails" class="identity-details hidden"><summary>Compare device identities</summary>
          <p class="field-hint">Compare these public values with White Noise on the other device.</p>
          <div class="identity-field"><strong>Nostr identity</strong><div class="identity-value-row"><code id="nostrIdentity"></code><button type="button" class="icon-button copy-identity" data-copy-identity="nostrIdentity" aria-label="Copy Nostr identity" title="Copy">▢</button></div></div>
          <div class="identity-field"><strong>MarmotApp account ID</strong><div class="identity-value-row"><code id="marmotAccountId"></code><button type="button" class="icon-button copy-identity" data-copy-identity="marmotAccountId" aria-label="Copy MarmotApp account ID" title="Copy">▢</button></div></div>
          <div class="identity-field"><strong id="marmotIdentityLabel">Compatibility engine ID</strong><div class="identity-value-row"><code id="marmotIdentity"></code><button type="button" class="icon-button copy-identity" data-copy-identity="marmotIdentity" aria-label="Copy Marmot identity" title="Copy">▢</button></div></div>
        </details>
      </div>
    </section>`
  parent.replaceChildren(template.content)
  return parent
}

/** Render a MarmotApp account-change proposal without taking over approval or publication. */
export function renderMobileOnboardingProposal(target, proposal, documentRef = globalThis.document) {
  if (!proposal) return
  const card = documentRef.createElement('section')
  card.className = 'device-link-card onboarding-proposal'
  const heading = documentRef.createElement('strong')
  heading.textContent = 'Review account setup change'
  const description = documentRef.createElement('p')
  description.textContent = proposal.inconclusive
    ? 'Relay discovery was inconclusive. Review this proposal carefully before approving it.'
    : 'MarmotApp prepared this change for review. It will not publish until you approve it.'
  card.append(heading, description)
  const details = documentRef.createElement('pre')
  details.className = 'onboarding-proposal-details'
  const lines = []
  if (proposal.profile) {
    for (const key of ['name', 'display_name', 'about', 'picture', 'banner', 'website', 'nip05', 'lud16']) {
      if (typeof proposal.profile[key] === 'string' && proposal.profile[key]) lines.push(`${key}: ${proposal.profile[key]}`)
      else if ((key === 'website' && proposal.profile[key] === null) ||
        (key !== 'website' && proposal.profile[key] === '')) lines.push(`${key}: clear`)
    }
  }
  if (Array.isArray(proposal.read_relays) && proposal.read_relays.length) lines.push(`Read relays:\n${proposal.read_relays.join('\n')}`)
  if (Array.isArray(proposal.write_relays) && proposal.write_relays.length) lines.push(`Write relays:\n${proposal.write_relays.join('\n')}`)
  if (Array.isArray(proposal.follows)) lines.push(`Followed public keys (${proposal.follows.length}):\n${proposal.follows.join('\n')}`)
  if (proposal.relay_repair) {
    lines.push(`Relay repair: ${proposal.relay_repair.mode || 'review'}`)
    for (const change of proposal.relay_repair.changes || []) {
      lines.push(`${change.disposition || 'Changed'} · ${change.endpoint || 'relay'}${change.role ? ` · ${change.role}` : ''}`)
    }
  }
  details.textContent = lines.join('\n\n') || 'Review the proposed account update.'
  card.append(details)
  target.append(card)
}

/** Use a discovered kind-0 profile as editor input when MarmotApp has no proposal profile yet. */
export function onboardingEditorProposal(proposal, discoveredProfile) {
  if (!discoveredProfile || proposal?.profile) return proposal
  return { ...(proposal || {}), profile: discoveredProfile }
}

/** Render linked-device cards; the sidebar keeps ownership of each action. */
export function renderMobileLinkedDevices(target, devices, documentRef = globalThis.document) {
  if (!target) return
  target.replaceChildren()
  for (const device of devices || []) {
    const card = documentRef.createElement('section')
    card.className = 'device-link-card'
    const heading = documentRef.createElement('strong')
    heading.textContent = `${device.label || device.client || device.platform || 'Unnamed device'}${device.is_this_device ? ' · This device' : ''}`
    const details = documentRef.createElement('p')
    const joined = Number.isSafeInteger(device.linked_at) ? new Date(device.linked_at * 1000).toLocaleDateString() : ''
    details.textContent = [device.platform, device.client, joined && `Linked ${joined}`, device.inactive && 'Inactive', device.removal_pending && 'Removal pending']
      .filter(Boolean).join(' · ')
    card.append(heading, details)

    const name = documentRef.createElement('input')
    name.type = 'text'
    name.maxLength = 64
    name.value = device.label || ''
    name.placeholder = device.client || device.platform || 'Device name'
    name.dataset.deviceLabel = ''
    card.append(name)
    const rename = documentRef.createElement('button')
    rename.type = 'button'
    rename.className = 'secondary'
    rename.dataset.deviceAction = 'rename'
    rename.dataset.slotId = device.slot_id_hex
    rename.textContent = 'Save device name'
    card.append(rename)

    const options = documentRef.createElement('div')
    options.className = 'device-link-options'
    for (const [key, label, checked] of [
      ['addToAllChats', 'Add to my chats', device.add_to_all_chats],
      ['bringHistory', 'Bring available chat history', device.bring_history],
      ['keepWhileInactive', 'Keep while inactive', device.keep_while_inactive]
    ]) {
      const row = documentRef.createElement('label')
      row.className = 'settings-toggle'
      const checkbox = documentRef.createElement('input')
      checkbox.type = 'checkbox'
      checkbox.checked = Boolean(checked)
      checkbox.dataset.deviceSetting = key
      row.append(checkbox, documentRef.createTextNode(label))
      options.append(row)
    }
    card.append(options)
    const saveSettings = documentRef.createElement('button')
    saveSettings.type = 'button'
    saveSettings.className = 'secondary'
    saveSettings.dataset.deviceAction = 'settings'
    saveSettings.dataset.slotId = device.slot_id_hex
    saveSettings.textContent = 'Save device settings'
    card.append(saveSettings)

    if (!device.is_this_device && !device.removal_pending) {
      const remove = documentRef.createElement('button')
      remove.type = 'button'
      remove.className = 'secondary'
      remove.dataset.deviceAction = 'remove'
      remove.dataset.slotId = device.slot_id_hex
      remove.textContent = 'Remove device'
      card.append(remove)
    }
    target.append(card)
  }
}

/** Render device-link status cards; operation dispatch remains in the sidebar. */
export function renderMobileDeviceLinkState(target, linkState, documentRef = globalThis.document) {
  if (!target) return
  target.replaceChildren()
  if (!linkState) return
  const addCode = (card, code) => {
    if (!Array.isArray(code) || !code.length) return
    const row = documentRef.createElement('div')
    row.className = 'device-link-code'
    row.setAttribute('aria-label', code.map(item => item.description).join(', '))
    for (const item of code) {
      const emoji = documentRef.createElement('span')
      emoji.textContent = item.emoji
      emoji.title = item.description
      row.append(emoji)
    }
    card.append(row)
  }
  const addAction = (card, action, label, promptId = '') => {
    const button = documentRef.createElement('button')
    button.type = 'button'
    button.className = action === 'link' || action === 'confirm' ? 'primary' : 'secondary'
    button.dataset.deviceAction = action
    if (promptId) button.dataset.promptId = promptId
    button.textContent = label
    card.append(button)
  }
  const addCard = (heading, text) => {
    const card = documentRef.createElement('section')
    card.className = 'device-link-card'
    const title = documentRef.createElement('strong')
    title.textContent = heading
    const detail = documentRef.createElement('p')
    detail.textContent = text
    card.append(title, detail)
    target.append(card)
    return card
  }

  const own = linkState.new_device
  if (own) {
    const details = {
      waiting_for_answer: ['Waiting for your other device', 'Keep this screen open while the device already using this account checks for the request.'],
      waiting_for_other_device: ['Waiting for confirmation', 'You confirmed the matching code. The other device must also confirm before linking continues.'],
      joining: ['Joining your device group', 'MarmotApp is finishing the secure link and syncing the account device group.'],
      linked: ['Device linked', 'This device has joined the MarmotApp device group.'],
      ended: ['Device link ended', `The link ended: ${(own.reason || 'unknown').replaceAll('_', ' ')}.`]
    }[own.state]
    if (own.state === 'comparing') {
      const card = addCard('Compare device codes', 'Compare all seven emoji with the device already signed in. Continue only if they match on both screens.')
      addCode(card, own.code)
      addAction(card, 'confirm', 'They match')
      addAction(card, 'cancel', 'Cancel link')
    } else if (details) addCard(details[0], details[1])
  }
  for (const prompt of linkState.prompts || []) {
    const status = prompt.status || {}
    const title = status.state === 'comparing' ? 'Confirm this device' : `Device request: ${(status.state || 'unknown').replaceAll('_', ' ')}`
    const text = status.state === 'comparing'
      ? 'Compare all seven emoji with the new device. Link it only if both screens match.'
      : status.state === 'cannot_link' ? `This device cannot link yet: ${(status.missing || []).join(', ')}`
        : status.state === 'rate_limited' ? `Try again after ${new Date(status.retry_at * 1000).toLocaleTimeString()}.`
          : status.state === 'too_many_devices' ? 'Remove a linked device before adding another.'
            : 'Refresh to check this request again.'
    const card = addCard(title, text)
    if (status.state === 'comparing') {
      addCode(card, status.code)
      addAction(card, 'link', 'Link device', prompt.prompt_id)
      addAction(card, 'decline', 'Not now', prompt.prompt_id)
    }
  }
  if (linkState.device_group_stalled) {
    addCard('Device group needs repair', 'MarmotApp could not recover this device group. This device must be repaired before it can link another device.')
  }
}

/** Project the Rust account/device snapshot into the account settings status line. */
export function renderMobileAccountDeviceSummary(target, { accountRef, accountError, deviceState, connecting = false, onboardingPending = false }) {
  if (!target) return
  target.classList.toggle('hidden', onboardingPending)
  if (onboardingPending) {
    target.textContent = ''
    target.setAttribute('aria-busy', 'true')
    return
  }
  const progress = connecting
  target.classList.toggle('account-setup-progress', progress)
  target.setAttribute('aria-busy', String(progress))
  if (progress) {
    target.textContent = 'Setting up your secure account…'
    return
  }
  if (accountError) {
    target.textContent = `Account setup could not finish. ${accountError}`
    return
  }
  if (!accountRef) {
    target.textContent = 'Connect your account to sync encrypted chats and invitations.'
    return
  }
  if (!deviceState?.available) {
    target.textContent = deviceState?.error
      ? `Your account is connected, but linked-device status could not be loaded: ${deviceState.error}`
      : 'Your account is connected. No linked-device group is available yet.'
    return
  }
  const devices = deviceState.devices || []
  const runtimeSummary = `${deviceState.chat_count || 0} encrypted conversations.`
  if (!devices.length) {
    target.textContent = `${runtimeSummary} No linked devices are connected.`
    return
  }
  const names = devices.map(device => {
    const label = device.label || device.client || device.platform || (device.is_this_device ? 'This device' : 'Linked device')
    return device.is_this_device ? `${label} (this device)` : label
  })
  target.textContent = `${runtimeSummary} Linked devices (${devices.length}): ${names.join(', ')}`
}

/** Merge a scoped linked-device response without discarding the last usable account projection. */
export function mergeMobileLinkedDeviceRoster(deviceState, linkedDevices) {
  if (linkedDevices?.available === false || !Array.isArray(linkedDevices?.devices)) return deviceState
  return { ...(deviceState || {}), devices: linkedDevices.devices }
}

/** Keep Rust onboarding details out of user-facing failure copy. */
export function mobileAccountSetupFailureMessage(error, accountSelected = false) {
  if (error?.code === 'ONBOARDING_INCOMPLETE') {
    return 'Account setup needs one more step. Choose Connect account to continue.'
  }
  if (error?.code === 'ONBOARDING_CONTINUATION_DECLINED') {
    return 'Account setup is paused. Choose Connect account to continue when you are ready.'
  }
  if (accountSelected) return 'Check your connection and choose Connect account to retry.'
  return error?.message || String(error || 'The account could not be connected.')
}

/** Build the mobile account editor's fields; the shell owns drafts and submit behavior. */
export function renderMobileOnboardingEditorFields(fields, action, step, proposal, documentRef = globalThis.document) {
  fields.replaceChildren()
  if (action === 'EditProfile') {
    const profile = proposal?.profile || {}
    for (const [key, label] of [['name', 'Name'], ['display_name', 'Display name'], ['about', 'About'], ['picture', 'Picture URL'], ['banner', 'Banner URL'], ['website', 'Website URL'], ['nip05', 'NIP-05'], ['lud16', 'Lightning address']]) {
      const input = documentRef.createElement(key === 'about' ? 'textarea' : 'input')
      input.dataset.profileField = key
      input.value = profile[key] || ''
      input.setAttribute('aria-label', label)
      if (['picture', 'banner', 'website'].includes(key)) input.type = 'url'
      if (key === 'name') input.required = true
      const wrapper = documentRef.createElement('label')
      wrapper.textContent = label
      wrapper.append(input)
      fields.append(wrapper)
    }
    const hint = documentRef.createElement('p')
    hint.className = 'field-hint'
    hint.textContent = 'Enter a name; all other fields are optional. Website, picture, and banner links must use a valid http:// or https:// URL. Clear unsupported existing links before previewing. The profile is published only after you review and approve the proposal.'
    fields.prepend(hint)
  } else if (action === 'EditDiscoveryRelays') {
    const relays = documentRef.createElement('textarea')
    relays.dataset.discoveryRelays = 'discovery_relays'
    relays.rows = 3
    relays.setAttribute('aria-label', 'Device discovery relays')
    relays.value = ''
    const label = documentRef.createElement('label')
    label.textContent = 'Device discovery relays'
    label.append(relays)
    fields.append(label)
    const hint = documentRef.createElement('p')
    hint.className = 'field-hint'
    hint.textContent = 'Enter one wss:// relay per line. These relays are queried for device records and do not become your published read or write relays.'
    fields.append(hint)
  } else if (action === 'EditFollows') {
    const follows = documentRef.createElement('textarea')
    follows.dataset.followList = 'follows'
    follows.rows = 5
    follows.setAttribute('aria-label', 'Followed public keys')
    follows.value = (proposal?.follows || []).join('\n')
    const label = documentRef.createElement('label')
    label.textContent = 'Followed public keys (64 character hex, one per line)'
    label.append(follows)
    fields.append(label)
    const hint = documentRef.createElement('p')
    hint.className = 'field-hint'
    hint.textContent = 'Each key is checked by MarmotApp. The preview does not publish until you approve it.'
    fields.append(hint)
  } else {
    const read = documentRef.createElement('textarea')
    read.dataset.relayRole = 'read_relays'
    read.rows = 3
    read.setAttribute('aria-label', step === 'InboxRelays' ? 'Inbox relays' : 'Read relays')
    read.value = (proposal?.read_relays || []).join('\n')
    const readLabel = documentRef.createElement('label')
    readLabel.textContent = step === 'InboxRelays' ? 'Inbox relays' : 'Read relays'
    readLabel.append(read)
    fields.append(readLabel)
    if (step === 'Relays') {
      const write = documentRef.createElement('textarea')
      write.dataset.relayRole = 'write_relays'
      write.rows = 3
      write.setAttribute('aria-label', 'Write relays')
      write.value = (proposal?.write_relays || []).join('\n')
      const writeLabel = documentRef.createElement('label')
      writeLabel.textContent = 'Write relays'
      writeLabel.append(write)
      fields.append(writeLabel)
    }
    const hint = documentRef.createElement('p')
    hint.className = 'field-hint'
    hint.textContent = 'Use one wss:// relay per line. Preview keeps the existing event details intact; MarmotApp validates the proposed relay roles.'
    fields.append(hint)
  }
}

/** Collect the reviewed onboarding edit in the shape expected by MarmotApp. */
export function collectMobileOnboardingEdit(editor, action) {
  const fields = [...editor.querySelectorAll('[data-profile-field], [data-follow-list], [data-discovery-relays], [data-relay-role]')]
  const lines = value => value.split(/\r?\n/).map(item => item.trim()).filter(Boolean)
  if (action === 'EditProfile') {
    return Object.fromEntries(fields.filter(field => field.dataset.profileField)
      .map(field => {
        const key = field.dataset.profileField
        const value = field.value.trim()
        // Typed Option<String> fields use Some("") for explicit clearing;
        // None/null means preserve the previous metadata. `website` is an
        // extra field in the pinned MarmotApp model, so null clears it.
        return [key, key === 'website' && !value ? null : value]
      }))
  }
  if (action === 'EditFollows') {
    return { follows: lines(fields.find(field => field.dataset.followList)?.value || '') }
  }
  if (action === 'EditDiscoveryRelays') {
    return { discovery_relays: lines(fields.find(field => field.dataset.discoveryRelays)?.value || '') }
  }
  if (action === 'EditRelays') {
    const relays = Object.fromEntries(fields.filter(field => field.dataset.relayRole)
      .map(field => [field.dataset.relayRole, lines(field.value)]))
    // InboxRelays has no write editor, but the Rust bridge requires both roles.
    return { read_relays: relays.read_relays || [], write_relays: relays.write_relays || [] }
  }
  return {}
}
