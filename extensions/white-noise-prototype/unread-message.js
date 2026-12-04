/** Treat only a rumor authored by another account as a received message. */
export function isReceivedMessage(rumor, currentPubkey) {
  const author = typeof rumor?.pubkey === 'string' ? rumor.pubkey.toLowerCase() : ''
  const current = typeof currentPubkey === 'string' ? currentPubkey.toLowerCase() : ''
  return Boolean(author && current && author !== current)
}
