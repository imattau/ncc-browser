const SENDER_RUN_WINDOW_SECONDS = 180

export function localDayKey(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

export function messagesShareSenderRun(first, second) {
  if (!first || !second || String(first.pubkey).toLowerCase() !== String(second.pubkey).toLowerCase()) return false
  if (localDayKey(new Date(first.created_at * 1000)) !== localDayKey(new Date(second.created_at * 1000))) return false
  return Math.abs(first.created_at - second.created_at) <= SENDER_RUN_WINDOW_SECONDS
}

export function transcriptSenderDecoration({ isDirect, mine, sameSenderAsOlder, sameSenderAsNewer }) {
  const showIdentity = !isDirect && !mine
  return {
    showName: showIdentity && !sameSenderAsOlder,
    showAvatar: showIdentity && !sameSenderAsNewer
  }
}

export function usesDirectTranscriptChrome(group) {
  if (group?.conversationKind === 'Direct') return true
  return group?.memberCountStable !== false && Number.isSafeInteger(group?.memberCount) && group.memberCount === 2
}
