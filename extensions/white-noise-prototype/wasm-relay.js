/** Invalid kind-445 payloads from shared relays are unrelated to this engine. */
export function isMalformedMarmotRelayEventError(error) {
  const message = error && typeof error === 'object' ? error.message : undefined
  return typeof message === 'string' && message.startsWith('malformed Nostr event:')
}
