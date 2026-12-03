import { nip19, verifyEvent } from 'nostr-tools'
import { coalesce } from './refresh-queue.js'
import { createOutbox } from './outbox.js'
import { createKeyedList } from './keyed-list.js'
import { watchGroups } from './group-watch.js'
import { getMediaAttachments, getMediaAttachmentOutcomes } from './media-attachments.js'
import { QUICK_REACTIONS, reactionLabel, summarizeReactions } from './message-reactions.js'
import { projectMarmotPoll, summarizeMarmotReactions } from './marmot-reactions.js'

async function createRecoveryBackup(...args) {
  return (await import('./recovery-backup.js')).createRecoveryBackup(...args)
}

async function restoreRecoveryBackup(...args) {
  return (await import('./recovery-backup.js')).restoreRecoveryBackup(...args)
}

const recovery = Object.freeze({ createBackup: createRecoveryBackup, restoreBackup: restoreRecoveryBackup })

function formatPubkey(pubkey, { prefixLength = 12, suffixLength = 8 } = {}) {
  let npub
  try { npub = nip19.npubEncode(pubkey) }
  catch { return `${pubkey.slice(0, prefixLength)}…` }
  return suffixLength ? `${npub.slice(0, prefixLength)}…${npub.slice(-suffixLength)}` : `${npub.slice(0, prefixLength)}…`
}

function decodeContactNpub(address) {
  try {
    const text = String(address || '').trim()
    if (text.startsWith('npub1')) {
      const decoded = nip19.decode(text)
      return decoded.type === 'npub' ? decoded.data.toLowerCase() : null
    }
    return /^[0-9a-f]{64}$/i.test(text) ? text.toLowerCase() : null
  } catch { return null }
}

function encodeContactNpub(pubkey) {
  const key = String(pubkey || '').trim().toLowerCase()
  if (!/^[0-9a-f]{64}$/.test(key)) throw new Error('Enter a valid 64-character public key.')
  return nip19.npubEncode(key)
}

const shared = {
  quickReactions: QUICK_REACTIONS,
  reactionLabel,
  summarizeReactions,
  summarizeMarmotReactions,
  projectMarmotPoll,
  formatPubkey,
  decodeContactNpub,
  encodeContactNpub,
  mediaAttachments: rumor => getMediaAttachments(rumor.tags || []),
  mediaAttachmentOutcomes: rumor => getMediaAttachmentOutcomes(rumor.tags || []),
  coalesce,
  createOutbox,
  createKeyedList,
  watchGroups,
  createRecoveryBackup,
  restoreRecoveryBackup,
  recovery
}

let compatibilityPromise
async function compatibilityApi() {
  compatibilityPromise ||= import('./marmot-entry.js').then(() => window.MarmotCompanion)
  return compatibilityPromise
}

// The Rust sidecar serves active accounts. Load the MarmotTS compatibility bundle
// only if a fallback-only operation is requested.
window.MarmotCompanion = new Proxy(shared, {
  get(target, key, receiver) {
    if (Reflect.has(target, key)) return Reflect.get(target, key, receiver)
    return async (...args) => {
      const api = await compatibilityApi()
      const operation = api?.[key]
      if (typeof operation !== 'function') throw new Error(`Compatibility operation ${String(key)} is unavailable.`)
      return operation.apply(api, args)
    }
  }
})

export { coalesce, createOutbox, createKeyedList, watchGroups, getMediaAttachments, getMediaAttachmentOutcomes, QUICK_REACTIONS, reactionLabel, summarizeReactions, projectMarmotPoll, summarizeMarmotReactions, formatPubkey, decodeContactNpub, encodeContactNpub, recovery, verifyEvent }
