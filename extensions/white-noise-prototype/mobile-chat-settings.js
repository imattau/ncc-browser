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
    <button id="saveButton" class="primary full settings-save">Save chat settings</button>`
  parent.replaceChildren(template.content)
  return parent
}
