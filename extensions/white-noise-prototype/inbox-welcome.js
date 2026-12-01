import { getEventHash } from 'nostr-tools'

/** Validate a decrypted NIP-59 rumor and identify compatibility Welcome gifts. */
export function classifyInboxRumor(rumor, expectedPubkey) {
  if (!rumor || !Number.isSafeInteger(rumor.kind)
    || rumor.pubkey !== expectedPubkey
    || typeof rumor.id !== 'string'
    || rumor.id !== getEventHash(rumor)
    || !Array.isArray(rumor.tags)) {
    throw new Error('The account inbox gift wrap contains an invalid rumor.')
  }

  // MarmotApp uses the addressed NIP-59 inbox for device and history protocol
  // messages as well as ordinary group Welcomes. The wasm fallback only owns
  // kind-444 group Welcomes; other valid kinds belong to the native runtime.
  if (rumor.kind !== 444) return { kind: 'unsupported', rumorKind: rumor.kind }

  const keyPackageTags = rumor.tags.filter(tag => tag[0] === 'e')
  const relayTags = rumor.tags.filter(tag => tag[0] === 'relays')
  if (keyPackageTags.length !== 1 || keyPackageTags[0].length !== 2
    || relayTags.length !== 1 || relayTags[0].length < 2 || relayTags[0].length > 17) {
    throw new Error('The Welcome rumor is missing its key-package or relay routing metadata.')
  }

  return {
    kind: 'welcome',
    keyPackageEventId: keyPackageTags[0][1],
    relays: relayTags[0].slice(1)
  }
}
