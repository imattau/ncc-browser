/** Mount the mobile account settings surface; account discovery, onboarding state, and actions stay in the sidebar. */
export function mountMobileAccountSettings(parent, documentRef = globalThis.document) {
  const template = documentRef.createElement('template')
  template.innerHTML = `<div class="view-heading"><button id="closeAccountSettings" type="button" class="icon-button" aria-label="Back to settings">←</button><div><h1 id="accountSettingsPageTitle">Account</h1><p>Browser identity and MarmotApp setup</p></div></div>
    <section class="settings-group" aria-labelledby="browserAccountTitle"><h2 id="browserAccountTitle">Account</h2>
      <div class="settings-card">
        <div class="settings-row"><span class="settings-icon" aria-hidden="true">◉</span><div class="settings-copy"><strong>Browser account</strong><small>Use the active NCC profile to sign messages and invitations.</small></div></div>
        <button id="connectButtonSettings" class="secondary settings-action">Connect account</button>
        <p id="marmotDeviceStatus" class="field-hint" aria-live="polite">MarmotApp account setup and linked-device status appear here after connecting.</p>
        <ol id="marmotOnboardingSteps" class="onboarding-steps hidden" aria-label="MarmotApp account setup steps"></ol>
        <div id="marmotOnboardingProposal" class="device-link-state hidden"></div>
        <form id="marmotOnboardingEditor" class="onboarding-editor hidden"><div id="marmotOnboardingEditorFields"></div><div class="invite-actions"><button id="cancelMarmotOnboardingEdit" type="button" class="secondary">Cancel edit</button><button id="marmotOnboardingEditorSubmit" type="submit" class="secondary">Preview changes</button></div></form>
        <div id="marmotOnboardingActions" class="onboarding-actions hidden" aria-label="Available account setup actions"></div>
        <button id="manageDevicesButton" type="button" class="secondary settings-action">Linked devices and chat sync</button>
        <button id="checkInboxRelaysButton" type="button" class="secondary settings-action">Check invitation inbox relays</button>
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
