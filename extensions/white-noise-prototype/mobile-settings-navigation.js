/** Capture the visible mobile destination before Settings replaces it. */
export function captureSettingsOrigin({ conversationVisible, activeGroup, session, focusedElementId }) {
  if (conversationVisible && activeGroup && session) {
    return { view: 'conversation', activeGroup, session, focusedElementId: focusedElementId || '' }
  }
  return { view: 'main', activeGroup: null, session: null, focusedElementId: focusedElementId || '' }
}

/** Do not restore a conversation after its account or selected group changed. */
export function canRestoreSettingsConversation(origin, session, activeGroup) {
  return origin?.view === 'conversation' && origin.session === session && origin.activeGroup === activeGroup
}

/** Replace chat home or conversation with the top-level mobile settings page. */
export function showSettingsView({ settingsView, mainView, conversationView, pages }) {
  if (!settingsView.classList.contains('hidden')) return false
  mainView.classList.add('hidden')
  conversationView.classList.add('hidden')
  for (const page of pages) page.classList.add('hidden')
  settingsView.classList.remove('settings-subview-open')
  settingsView.classList.remove('hidden')
  return true
}

/** Return to chat home and clear any conversation or settings page. */
export function showChatHomeView({ settingsView, mainView, conversationView }) {
  settingsView.classList.add('hidden')
  conversationView.classList.add('hidden')
  mainView.classList.remove('hidden')
}

/** Restore one sidebar destination and return focus to the saved entry point. */
export function restoreSettingsOrigin({ origin, session, activeGroup, settingsView, mainView, conversationView, findById }) {
  settingsView.classList.add('hidden')
  if (canRestoreSettingsConversation(origin, session, activeGroup)) {
    mainView.classList.add('hidden')
    conversationView.classList.remove('hidden')
    const target = origin.focusedElementId && findById(origin.focusedElementId)?.isConnected
      ? findById(origin.focusedElementId)
      : findById('backConversation')
    target?.focus()
    return 'conversation'
  }
  conversationView.classList.add('hidden')
  mainView.classList.remove('hidden')
  if (origin?.focusedElementId && findById(origin.focusedElementId)?.isConnected) {
    findById(origin.focusedElementId).focus()
  }
  return 'main'
}
