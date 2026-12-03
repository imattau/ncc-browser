import { withRelayLookupTimeout, ACCOUNT_RELAY_LOOKUP_TIMEOUT_MS } from './relay-request-timeout.js'

const MAX_RELAY_COUNT = 8
const MAX_LOOKUP_RELAY_COUNT = 12

function normalizeRelay(value) {
  if (typeof value !== 'string') return null
  try {
    const url = new URL(value)
    if (url.protocol !== 'wss:' || url.username || url.password || url.hash) return null
    return url.toString().replace(/\/$/, '')
  } catch {
    return null
  }
}

function uniqueRelays(values, limit = MAX_RELAY_COUNT) {
  return [...new Set((values || []).map(normalizeRelay).filter(Boolean))].slice(0, limit)
}

function newestEvent(events, kind, pubkey, verify) {
  return (events || [])
    .filter(event => {
      if (event?.kind !== kind || typeof event.pubkey !== 'string' || event.pubkey.toLowerCase() !== pubkey.toLowerCase()) return false
      try { return typeof verify === 'function' && verify(event) } catch { return false }
    })
    .sort((left, right) => right.created_at - left.created_at || left.id.localeCompare(right.id))[0] || null
}

function relaysFromEvent(event, tagName) {
  return uniqueRelays((event?.tags || [])
    .filter(tag => tag?.[0] === tagName)
    .map(tag => tag?.[1]))
}

function messagingRelaysFromEvent(event, fallback) {
  if (!event) return { relays: fallback, readRelays: fallback, writeRelays: fallback, known: false }
  const readRelays = uniqueRelays((event.tags || [])
    .filter(tag => tag?.[0] === 'r' && tag?.[1] && (tag[2] === undefined || tag[2] === 'read'))
    .map(tag => tag[1]))
  const writeRelays = uniqueRelays((event.tags || [])
    .filter(tag => tag?.[0] === 'r' && tag?.[1] && (tag[2] === undefined || tag[2] === 'write'))
    .map(tag => tag[1]))
  // Preserve explicit NIP-65 role tags. A relay marked read-only must not
  // become a write target just because the account omitted write relays (and
  // vice versa); use the White Noise defaults for only the missing role.
  const selectedReadRelays = readRelays.length ? readRelays : fallback
  const selectedWriteRelays = writeRelays.length ? writeRelays : fallback
  return {
    // The shared runtime pool needs the union of both role lists. Each role is
    // individually bounded above, so allow up to their combined maximum here.
    relays: uniqueRelays([...selectedReadRelays, ...selectedWriteRelays], MAX_RELAY_COUNT * 2),
    readRelays: selectedReadRelays,
    writeRelays: selectedWriteRelays,
    known: readRelays.length > 0 || writeRelays.length > 0
  }
}

/** Resolve the account's NIP-65 messaging relays and NIP-17 inbox relays. */
export async function resolveAccountOnboardingRelays(nostr, pubkey, fallbackRelays, defaultRelays, verify, timeoutMs = ACCOUNT_RELAY_LOOKUP_TIMEOUT_MS) {
  const safeDefaults = uniqueRelays(defaultRelays)
  const safeFallback = uniqueRelays(fallbackRelays)
  // Extension-configured relays are discovery sources, not evidence that the
  // account chose them. If the account publishes no usable relay lists, use
  // White Noise defaults for messaging and Inbox.
  const fallback = safeDefaults.length ? safeDefaults : safeFallback
  const fallbackMessaging = { relays: fallback, readRelays: fallback, writeRelays: fallback }
  if (!nostr || typeof nostr.getRelays !== 'function' || typeof nostr.requestEventsReport !== 'function') {
    return { ...fallbackMessaging, inboxRelays: fallback, messagingKnown: false, inboxKnown: false }
  }

  let configured
  try { configured = await withRelayLookupTimeout(() => nostr.getRelays(), timeoutMs) } catch {
    return { ...fallbackMessaging, inboxRelays: fallback, messagingKnown: false, inboxKnown: false }
  }
  const sources = [...new Set([...safeFallback, ...safeDefaults, ...Object.entries(configured || {})
    .filter(([, access]) => access?.read === true)
    .map(([relay]) => normalizeRelay(relay))]
    .filter(Boolean))]
    .slice(0, MAX_LOOKUP_RELAY_COUNT)
  if (!sources.length) return { ...fallbackMessaging, inboxRelays: fallback, messagingKnown: false, inboxKnown: false }

  const reports = await Promise.allSettled(sources.flatMap(relay => [10002, 10050].map(kind =>
    withRelayLookupTimeout(() => nostr.requestEventsReport([relay], { kinds: [kind], authors: [pubkey], limit: 10 }), timeoutMs)
  )))
  const events = reports.flatMap(result => result.status === 'fulfilled' && Array.isArray(result.value?.events)
    ? result.value.events
    : [])
  const messagingEvent = newestEvent(events, 10002, pubkey, verify)
  const inboxEvent = newestEvent(events, 10050, pubkey, verify)
  const messaging = messagingRelaysFromEvent(messagingEvent, fallback)
  const inbox = relaysFromEvent(inboxEvent, 'relay')
  return {
    relays: messaging.relays,
    readRelays: messaging.readRelays,
    writeRelays: messaging.writeRelays,
    // The messaging list is not an inbox declaration. If kind 10050 is absent
    // or unusable, keep inbox setup on the White Noise fallback.
    inboxRelays: inbox.length ? inbox : fallback,
    messagingKnown: messaging.known,
    inboxKnown: Boolean(inboxEvent && inbox.length)
  }
}
