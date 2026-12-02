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
