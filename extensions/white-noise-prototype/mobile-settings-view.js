/** Mount the mobile settings hub and secondary destinations; account actions stay in the extension shell. */
const ICON_PATHS = {
  back: '<path d="m15 18-6-6 6-6"/><path d="M20 12H4"/>',
  account: '<circle cx="12" cy="8" r="4"/><path d="M5 21v-1a7 7 0 0 1 14 0v1"/>',
  notifications: '<path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9"/><path d="M10 21h4"/>',
  chats: '<path d="M21 11.5a8.5 8.5 0 0 1-8.5 8.5 9 9 0 0 1-4-.9L3 21l1.9-4.8a9 9 0 0 1-.9-4.2A8.5 8.5 0 0 1 12.5 3h.5a8.5 8.5 0 0 1 8 8z"/>',
  appearance: '<circle cx="12" cy="12" r="9"/><path d="M12 3v18a9 9 0 0 0 0-18z"/>',
  language: '<path d="m5 8 6 6"/><path d="m4 14 6-6 2-3"/><path d="M2 5h12"/><path d="M7 2h1"/><path d="M13 22 19 8l5 14"/><path d="M15 18h8"/>',
  privacy: '<path d="M12 22s8-4 8-11V5l-8-3-8 3v6c0 7 8 11 8 11z"/><path d="m9 12 2 2 4-4"/>',
  storage: '<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5"/><path d="M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/>',
  agents: '<path d="m12 3 1.9 5.8L20 11l-6.1 2.2L12 19l-1.9-5.8L4 11l6.1-2.2L12 3z"/><path d="m19 14 1.2 2.8L23 18l-2.8 1.2L19 22l-1.2-2.8L15 18l2.8-1.2L19 14z"/><path d="m5 2 .8 2.2L8 5l-2.2.8L5 8l-.8-2.2L2 5l2.2-.8L5 2z"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5"/><path d="M12 8h.01"/>',
  qr: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3h-3zM20 14v2M17 20h4M20 18v3"/>',
  chevron: '<path d="m9 18 6-6-6-6"/>'
}

function settingsIcon(name) {
  return `<svg class="mobile-line-icon" aria-hidden="true" viewBox="0 0 24 24" focusable="false">${ICON_PATHS[name]}</svg>`
}

export function mountMobileSettingsView(parent, documentRef = globalThis.document) {
  const template = documentRef.createElement('template')
  template.innerHTML = `<div class="view-heading settings-heading"><button id="backButton" class="icon-button" aria-label="Back">${settingsIcon('back')}</button><h1>Settings</h1><input id="settingsSearchInput" class="settings-search-input hidden" type="search" placeholder="Search settings" aria-label="Search settings" autocomplete="off"><button id="settingsSearchButton" class="icon-button" type="button" aria-label="Search settings" title="Search settings" aria-expanded="false"><svg class="search-icon" aria-hidden="true" viewBox="0 0 24 24" focusable="false"><circle cx="10.8" cy="10.8" r="6.6"/><path d="m16 16 4.2 4.2"/></svg></button></div>
    <button id="settingsProfileCard" class="settings-profile-card" type="button" aria-label="Open account and profile settings"><span id="settingsProfileAvatar" class="chat-avatar settings-profile-avatar" aria-hidden="true">•</span><span class="settings-profile-copy"><strong id="settingsProfileName">Not connected</strong><small id="settingsProfileKey">Connect your browser account</small></span><span class="settings-profile-qr" aria-hidden="true">${settingsIcon('qr')}</span><span class="settings-chevron" aria-hidden="true">${settingsIcon('chevron')}</span></button>
    <section class="settings-list" aria-label="Settings">
      <button id="openAccountSettings" type="button" class="settings-list-row"><span class="settings-list-icon">${settingsIcon('account')}</span><span>Account</span><span class="settings-chevron">${settingsIcon('chevron')}</span></button>
      <button id="switchProfileSettings" type="button" class="settings-list-row"><span class="settings-list-icon">${settingsIcon('account')}</span><span>Switch Profile</span></button>
    </section>
    <section class="settings-list" aria-label="Preferences">
      <button id="manageNotificationsButton" type="button" class="settings-list-row"><span class="settings-list-icon">${settingsIcon('notifications')}</span><span>Notifications</span><span class="settings-chevron">${settingsIcon('chevron')}</span></button>
      <button id="openChatSettings" type="button" class="settings-list-row"><span class="settings-list-icon">${settingsIcon('chats')}</span><span>Chats</span><span class="settings-chevron">${settingsIcon('chevron')}</span></button>
      <button id="openAppearanceSettings" type="button" class="settings-list-row"><span class="settings-list-icon">${settingsIcon('appearance')}</span><span>Appearance</span><span class="settings-chevron">${settingsIcon('chevron')}</span></button>
      <button id="openVoiceLanguageSettings" type="button" class="settings-list-row" disabled><span class="settings-list-icon">${settingsIcon('language')}</span><span>Voice &amp; language</span><span class="settings-chevron">${settingsIcon('chevron')}</span></button>
      <button id="openPrivacySettings" type="button" class="settings-list-row" disabled><span class="settings-list-icon">${settingsIcon('privacy')}</span><span>Privacy &amp; Security</span><span class="settings-chevron">${settingsIcon('chevron')}</span></button>
      <button id="openStorageSettings" type="button" class="settings-list-row" disabled><span class="settings-list-icon">${settingsIcon('storage')}</span><span>Data &amp; storage</span><span class="settings-chevron">${settingsIcon('chevron')}</span></button>
    </section>
    <section class="settings-list" aria-label="More settings">
      <button id="openAgentSettings" type="button" class="settings-list-row" disabled><span class="settings-list-icon">${settingsIcon('agents')}</span><span>AI Agents</span><span class="settings-chevron">${settingsIcon('chevron')}</span></button>
      <button id="openHelpSettings" type="button" class="settings-list-row" disabled><span class="settings-list-icon">${settingsIcon('help')}</span><span>Help &amp; support</span><span class="settings-chevron">${settingsIcon('chevron')}</span></button>
    </section>
    <p id="settingsSearchEmpty" class="settings-search-empty hidden" aria-live="polite">No settings found.</p>
    <section class="settings-advanced">
      <button id="openGestureSettings" type="button" class="secondary settings-action">Chat swipe actions</button>
      <button id="openRecoverySettings" type="button" class="secondary settings-action">Chat recovery</button>
      <div class="settings-card settings-info"><div class="status-row"><span>Messaging engine</span><b class="badge">Experimental</b></div><p class="field-hint">Media uploads try each saved server. Downloads move to the next server if one fails.</p></div>
    </section>
    <section id="mutedChatsView" class="settings-subview hidden" role="region" aria-labelledby="mutedChatsTitle" tabindex="-1"><div class="view-heading"><button id="closeMutedChats" type="button" class="icon-button" aria-label="Back to settings">←</button><div><h1 id="mutedChatsTitle">Muted chats</h1><p>Notifications</p></div></div><p class="field-hint">Muting is local to this browser installation. Unmute a chat here or from its chat options.</p><div id="mutedChatsList" class="muted-chats-list" aria-live="polite"></div></section>
    <section id="linkedDevicesView" class="settings-subview hidden" role="region" aria-labelledby="linkedDevicesTitle" tabindex="-1"><div class="view-heading"><button id="closeLinkedDevices" type="button" class="icon-button" aria-label="Back to settings">←</button><div><h1 id="linkedDevicesTitle">Linked devices</h1><p>Choose chats and history to sync</p></div></div><div id="linkedDeviceList" class="device-link-state"></div><div id="marmotDeviceLink" class="device-link-controls hidden" aria-live="polite"><label for="deviceLinkLabel">New device name</label><input id="deviceLinkLabel" maxlength="64" value="NCC Browser"><label class="settings-toggle"><input id="deviceLinkAddAll" type="checkbox" checked><span>Add this device to my chats</span></label><label class="settings-toggle"><input id="deviceLinkBringHistory" type="checkbox" checked><span>Bring available chat history</span></label><div class="invite-actions"><button id="refreshDeviceLink" type="button" class="secondary">Refresh device links</button><button id="startDeviceLink" type="button" class="secondary">Link this device</button></div><div id="deviceLinkState" class="device-link-state"></div></div></section>
    <section id="notificationSettingsView" class="settings-subview hidden" role="region" aria-labelledby="notificationSettingsPageTitle" tabindex="-1"><div class="view-heading"><button id="closeNotificationSettings" type="button" class="icon-button" aria-label="Back to settings">←</button><div><h1 id="notificationSettingsPageTitle">Notifications</h1><p>Alerts and muted chats</p></div></div><section class="settings-group notification-preferences" aria-labelledby="desktopNotificationTitle"><h2 id="desktopNotificationTitle">Desktop alerts</h2><div class="settings-card"><label class="check"><span class="settings-copy"><strong>Desktop notifications</strong><small>Show a generic alert for new messages. Chat names and message text stay hidden.</small></span><input id="desktopNotifications" type="checkbox"></label><div class="field-hint">This setting is saved immediately. Muted chats stay silent.</div></div></section><section class="settings-group notification-preferences" aria-labelledby="mutedChatsSettingsTitle"><h2 id="mutedChatsSettingsTitle">Muted chats</h2><div class="settings-card"><div class="settings-row"><span class="settings-icon" aria-hidden="true">◌</span><div class="settings-copy"><strong>Manage muted chats</strong><small>Unmute a conversation or review which chats stay quiet.</small></div></div><button id="manageMutedChats" type="button" class="secondary settings-action">Manage muted chats</button></div></section></section>
    <section id="appearanceSettingsView" class="settings-subview hidden" role="region" aria-labelledby="appearanceSettingsPageTitle" tabindex="-1"><div class="view-heading"><button id="closeAppearanceSettings" type="button" class="icon-button" aria-label="Back to settings">←</button><div><h1 id="appearanceSettingsPageTitle">Appearance</h1><p>Theme and display</p></div></div><section class="settings-group" aria-labelledby="themeSettingsTitle"><h2 id="themeSettingsTitle">Theme</h2><div class="settings-card settings-card-form"><label for="themeMode">Theme</label><select id="themeMode" class="settings-select" aria-describedby="themeModeHint"><option value="system">Use system setting</option><option value="light">Light</option><option value="dark">Dark</option><option value="amoled">AMOLED black</option></select><div id="themeModeHint" class="field-hint">Changes apply immediately and are saved on this device.</div></div></section></section>
    <section id="chatSettingsView" class="settings-subview hidden" role="region" aria-labelledby="chatSettingsPageTitle" tabindex="-1"><div id="chatSettingsMount"></div></section>
    <section id="accountSettingsView" class="settings-subview hidden" role="region" aria-labelledby="accountSettingsPageTitle" tabindex="-1"><div id="accountSettingsMount"></div></section>
    <section id="recoverySettingsView" class="settings-subview hidden" role="region" aria-labelledby="recoverySettingsPageTitle" tabindex="-1"><div id="recoverySettingsMount"></div></section>`
  parent.replaceChildren(template.content)
  return parent
}
