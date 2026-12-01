/** Mount the mobile backup surface and restore confirmation; vault and account operations stay in the sidebar. */
export function mountMobileRecoverySettings(parent, documentRef = globalThis.document) {
  const template = documentRef.createElement('template')
  template.innerHTML = `<div class="view-heading"><button id="closeRecoverySettings" type="button" class="icon-button" aria-label="Back to settings">←</button><div><h1 id="recoverySettingsPageTitle">Chat recovery</h1><p>Private account backup</p></div></div>
    <section class="settings-group" aria-labelledby="privateBackupTitle"><h2 id="privateBackupTitle">Private backup</h2>
      <div class="settings-card"><div class="settings-row"><span class="settings-icon" aria-hidden="true">↥</span><div class="settings-copy"><strong>Keep a private backup</strong><small>Encrypted chat keys and history are saved to your NCC vault, with encrypted backup data on Blossom. Use this after reinstalling or restoring NCC.</small></div></div>
        <button id="backupChatsButton" class="secondary settings-action">Back up chats</button>
        <button id="restoreChatsButton" class="secondary settings-action">Restore chats</button>
        <div id="recoveryStatus" class="field-hint" role="status">Connect your account to back up or restore chats.</div>
      </div>
    </section>`
  parent.replaceChildren(template.content)
  return parent
}

export function mountMobileRestoreConfirmation(backdrop, documentRef = globalThis.document) {
  const template = documentRef.createElement('template')
  template.innerHTML = `<section class="modal-card restore-confirm-card" role="dialog" aria-modal="true" aria-labelledby="restoreChatsTitle" aria-describedby="restoreChatsDescription" tabindex="-1">
    <h2 id="restoreChatsTitle">Restore chats from your vault?</h2>
    <p id="restoreChatsDescription">Restoring replaces this install’s local chat data. Retire the previous install and don’t use both copies, or your chat state may split.</p>
    <label class="restore-acknowledgement"><input id="restoreOldInstallRetired" type="checkbox"><span>I’ve retired the previous install and will use this copy.</span></label>
    <div class="invite-actions"><button id="cancelRestoreChats" class="secondary" type="button">Cancel</button><button id="confirmRestoreChats" class="primary" type="button" disabled>Restore chats</button></div>
  </section>`
  backdrop.replaceChildren(template.content)
  return backdrop
}
