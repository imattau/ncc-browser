/** Mount the mobile-style group editor form; account loading, validation, and saves stay in the sidebar. */
export function mountMobileGroupSettingsForm(parent, documentRef = globalThis.document) {
  const template = documentRef.createElement('template')
  template.innerHTML = `<form id="groupSettingsForm" class="poll-form group-settings-form">
    <div data-wasm-feature="group-image"><label>Group photo</label><div class="group-photo-editor"><img id="editGroupPhotoPreview" class="group-photo-preview hidden" alt="Current group photo"><input id="editGroupPhoto" type="file" accept="image/jpeg,image/png,image/webp" aria-label="Choose group photo"><button id="clearGroupPhoto" type="button" class="secondary">Remove photo</button></div><p class="field-hint">JPEG, PNG or WebP, up to 5 MB. The image is encrypted before it is uploaded.</p></div>
    <label for="editGroupName">Group name</label><input id="editGroupName" maxlength="100" required>
    <label for="editGroupDescription">Description <span class="optional">(optional)</span></label><textarea id="editGroupDescription" rows="3" maxlength="500"></textarea>
    <div id="groupRelayEditor" class="hidden"><label for="editGroupRelays">Group relays</label><textarea id="editGroupRelays" rows="4" spellcheck="false" placeholder="wss://relay.example"></textarea><p class="field-hint">One wss:// relay per line. Changing this updates the group's shared message routing.</p></div>
    <div><label for="editGroupRetention">Disappearing messages</label>
    <select id="editGroupRetention"><option value="0">Off</option><option value="3600">1 hour</option><option value="86400">1 day</option><option value="604800">1 week</option><option value="2419200">4 weeks</option></select>
    <p class="field-hint">This changes the shared group policy. The companion hides expired messages in the chat, but cached or saved copies may remain on this device or other members' devices.</p></div>
    <div class="invite-actions"><button type="submit" class="primary">Save group</button></div>
  </form>`
  const form = template.content.firstElementChild
  parent.replaceChildren(form)
  return form
}
