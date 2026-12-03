/** Mount the mobile chat network settings form; relay normalization and persistence remain in the sidebar. */
export function mountMobileChatSettings(parent, documentRef = globalThis.document) {
  const template = documentRef.createElement('template')
  template.innerHTML = `<div class="view-heading"><button id="closeChatSettings" type="button" class="icon-button" aria-label="Back to settings">←</button><div><h1 id="chatSettingsPageTitle">Chat settings</h1><p>Relays and invitations</p></div></div>
    <section class="settings-group" aria-labelledby="chatNetworkTitle"><h2 id="chatNetworkTitle">Chat network</h2>
      <div class="settings-card settings-card-form">
        <label for="relayInput">Chat relays</label><textarea id="relayInput" rows="3" placeholder="wss://relay.example"></textarea>
        <div class="field-hint">One address per line. Saved on this device; White Noise relays are used as backups.</div>
        <div class="settings-separator"></div>
        <label for="keyPackageEncoding">Invitation compatibility</label>
        <select id="keyPackageEncoding" class="settings-select"><option value="framed">Recommended (current White Noise version)</option><option value="mdk08-raw">Legacy (older White Noise versions)</option></select>
        <div class="field-hint">Use Legacy only when inviting someone on an older White Noise version.</div>
      </div>
    </section>
    <button id="saveButton" class="primary full settings-save">Save chat settings</button>
    <section class="settings-group" aria-labelledby="chatBehaviorTitle"><h2 id="chatBehaviorTitle">Chat behavior</h2>
      <div class="settings-list">
        <button id="openGestureSettings" type="button" class="settings-list-row"><span>Chat swipe actions</span><span class="settings-chevron" aria-hidden="true"><svg class="mobile-line-icon" viewBox="0 0 24 24" focusable="false"><path d="m9 18 6-6-6-6"/></svg></span></button>
        <button id="openRecoverySettings" type="button" class="settings-list-row"><span>Chat recovery</span><span class="settings-chevron" aria-hidden="true"><svg class="mobile-line-icon" viewBox="0 0 24 24" focusable="false"><path d="M20 7v5h-5"/><path d="M19 12a7 7 0 1 1-2-5l3 5"/></svg></span></button>
      </div>
      <p class="field-hint">Media uploads try each saved server. Downloads move to the next server if one fails.</p>
    </section>`
  parent.replaceChildren(template.content)
  return parent
}

/** Render the muted-chat settings list; account mutations are injected by the shell. */
export function renderMobileMutedChats(list, groups, { connected = false, onUnmute = () => {} } = {}, documentRef = globalThis.document) {
  list.replaceChildren()
  const muted = groups.filter(group => group.muted).sort((left, right) => (left.name || '').localeCompare(right.name || ''))
  if (!muted.length) {
    const empty = documentRef.createElement('p')
    empty.className = 'field-hint'
    empty.textContent = connected ? 'No chats are muted.' : 'Connect your account to manage muted chats.'
    list.append(empty)
    return muted
  }
  for (const group of muted) {
    const row = documentRef.createElement('div')
    row.className = 'muted-chat-row'
    const name = documentRef.createElement('strong')
    name.textContent = group.name || 'Encrypted group'
    const button = documentRef.createElement('button')
    button.type = 'button'
    button.className = 'secondary'
    button.textContent = 'Unmute'
    button.addEventListener('click', () => onUnmute(group, button))
    row.append(name, button)
    list.append(row)
  }
  return muted
}
