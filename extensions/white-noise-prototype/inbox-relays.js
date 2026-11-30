const INBOX_KIND = 10050
const INBOX_TAG = 'relay'

function normalizeRelayUrl(value) {
  if (!URL.canParse(value)) return null
  const url = new URL(value)
  if (url.protocol !== 'wss:' && url.protocol !== 'ws:') return null
  return url.toString()
}

export function getInboxRelays(event) {
  return event.tags
    .filter(tag => tag[0] === INBOX_TAG && tag[1])
    .map(tag => normalizeRelayUrl(tag[1]))
    .filter(relay => relay !== null)
}

export function createInboxRelayListEvent({ pubkey, relays }) {
  const tags = relays.flatMap(relay => {
    const normalized = normalizeRelayUrl(relay)
    return normalized === null ? [] : [[INBOX_TAG, normalized]]
  })
  return { kind: INBOX_KIND, created_at: Math.floor(Date.now() / 1000), tags, content: '', pubkey }
}
