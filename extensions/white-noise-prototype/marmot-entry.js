import { GroupRumorHistory } from '@internet-privacy/marmot-ts/client'
import { KeyValueRumorHistoryBackend } from '@internet-privacy/marmot-ts/extra'
import { createMediaCache, legacyMediaKeys } from './media-cache.js'
import { createBlossomMediaTransport as createWasmBlossomMediaTransport } from './blossom-media-transport.js'
import { canonicalizeMediaType, encodeMediaImetaTag, getMediaAttachmentOutcomes, getMediaAttachments } from './media-attachments.js'
import { decryptMediaFile, deriveMediaFileKey, encryptMediaFile } from './media-crypto.js'
import { encryptedMediaBlossomDefaultV2 } from './media-policy.js'
import { createInboxRelayListEvent, getInboxRelays } from './inbox-relays.js'
import { coalesce } from './refresh-queue.js'
import { gatherFromRelays, publishToRelays } from './relay-wait.js'
import { createHistoryCache } from './history-cache.js'
import { createOutbox } from './outbox.js'
import { createKeyedList } from './keyed-list.js'
import { createLiveRelays } from './relay-live.js'
import { createOrReuseDirectChat } from './direct-chat.js'
import { selectUsableKeyPackage } from './key-package-selection.js'
import { planGroupRelayUpdates } from './group-relay-updates.js'
import { planLegacyAccountMigration } from './legacy-storage-migration.js'
import { ExtensionStore, IndexedDbStorageArea, migrateMarmotStorage, restoreStoredValue } from './extension-store.js'
import { watchGroups } from './group-watch.js'
import { discardInvitesForExistingGroups, dismissInvite as persistInviteDismissal } from './existing-group-invites.js'
import { bindSignerToAccount, buildAccountBoundWasmEngine, loadOrCreateAccountStorageKey } from './account-bound-signer.js'
import { createReactionDeletionRumor, createReactionRumor, ownReactionEventIds, QUICK_REACTIONS, reactionLabel, summarizeReactions } from './message-reactions.js'
import { projectMarmotPoll, summarizeMarmotReactions } from './marmot-reactions.js'
import { MarmotClient, createApplicationMessageIntent, createChatRumor } from '@internet-privacy/marmot-ts'
import { APP_COMPONENTS_COMPONENT_ID, GROUP_ADMIN_POLICY_COMPONENT_ID, GROUP_ENCRYPTED_MEDIA_V2_COMPONENT_ID, GROUP_MESSAGE_RETENTION_COMPONENT_ID, GROUP_PROFILE_COMPONENT_ID, NOSTR_ROUTING_COMPONENT_ID, createKeyPackageEvent, getKeyPackage, validateKeyPackageAccountIdentityProof } from '@internet-privacy/marmot-ts/core'
import { createBlossomMediaTransport, createInviteIntent, downloadMessageMedia, prepareMediaMessage, Proposals } from '@internet-privacy/marmot-ts/client'
import { finalizeEvent, generateSecretKey, getEventHash, nip19, nip44, verifyEvent } from 'nostr-tools'
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex } from '@noble/hashes/utils.js'
import { isMalformedMarmotRelayEventError } from './wasm-relay.js'
import { emptyGroupImageData, readGroupImageData, uploadGroupImageData } from './group-image.js'
import { deserializeApplicationRumor } from './application-rumor.js'

// The library reads and decodes every stored message on each query, and the panel
// queries every chat on each refresh. Serve those from memory.
class CachedHistoryBackend extends KeyValueRumorHistoryBackend {
  constructor(store) {
    super(store)
    this.cache = createHistoryCache(store, restoreStoredValue)
  }
  async queryRumors(filters) {
    const entries = await this.cache.load()
    return new KeyValueRumorHistoryBackend({
      keys: async () => [...entries.keys()],
      getItem: async key => entries.get(key)
    }).queryRumors(filters)
  }
  async addRumor(rumor) {
    await super.addRumor(rumor)
    this.cache.forget(rumor.id)
  }
  async removeRumor(rumorId) {
    await super.removeRumor(rumorId)
    this.cache.forget(rumorId)
  }
}

let marmotStorage = null
let marmotStoragePromise = null
let marmotWasmModulePromise = null
const historyFactory = accountPrefix => GroupRumorHistory.makeFactory(groupId => new CachedHistoryBackend(new ExtensionStore(`${accountPrefix}history:${[...groupId].map(byte => byte.toString(16).padStart(2, '0')).join('')}`, marmotStorage)))

// The panel keeps its own copy of media it is showing, so this one stays small.
const mediaCache = createMediaCache(16 * 1024 * 1024)

async function buildInviteIntent(client, keyPackageEvent) {
  return createInviteIntent({ keyPackageEvent, actorPubkey: await client.signer.getPublicKey(), verifyEvent })
}

async function signRelayAuth(relay, challenge) {
  const now = Math.floor(Date.now() / 1000)
  const signed = await ncc.nostr.signEvent({ kind: 22242, created_at: now, tags: [['relay', relay], ['challenge', challenge], ['expiration', String(now + 600)]], content: '' })
  if (!verifyEvent(signed) || signed.pubkey !== activeSignerPubkey) throw new Error('The active NCC profile changed during relay authentication.')
  return signed
}

const liveRelays = createLiveRelays({ signAuth: signRelayAuth })
globalThis.addEventListener?.('online', () => liveRelays.reconnect())

const groupImageTransport = async request => {
  const response = await ncc.blossom.groupImageRequest({ url: request.url, method: request.method, headers: request.headers, body: request.body, maxBytes: request.maxBytes })
  return response
}

function mediaRequestBody(body) {
  if (body === undefined || body === null) return undefined
  if (body instanceof Uint8Array) return body
  if (body instanceof ArrayBuffer) return new Uint8Array(body)
  if (ArrayBuffer.isView(body)) return new Uint8Array(body.buffer, body.byteOffset, body.byteLength)
  throw new Error('Unsupported encrypted media request body')
}

async function blossomMediaFetch(input, init = {}) {
  if (init.signal?.aborted) throw new DOMException('The request was cancelled.', 'AbortError')
  const headers = Object.fromEntries(new Headers(init.headers).entries())
  const result = await ncc.blossom.mediaRequest({
    url: input instanceof Request ? input.url : String(input),
    method: init.method || 'GET',
    headers,
    body: mediaRequestBody(init.body)
  })
  const body = [204, 205, 304].includes(result.status) ? null : result.body
  return new Response(body, { status: result.status, headers: result.headers })
}

function relayUrl(value) {
  const url = new URL(value)
  if (url.protocol !== 'wss:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) throw new Error(`Invalid relay URL: ${value}`)
  return url.toString().replace(/\/$/, '')
}

function sameRelayList(left, right) {
  return Array.isArray(left) && left.length === right.length && left.every(relay => right.includes(relay))
}

// Keep the companion's general-purpose relay defaults primary. White Noise's
// hosted relays are added by the panel as Marmot group connection fallbacks.
const DEFAULT_RELAYS = ['wss://relay.damus.io', 'wss://relay.primal.net', 'wss://relay.ditto.pub']
// Widely-used relays for discovering another user's own kind-10050 inbox relay
// list, since it may live outside this session's own connected relays.
const INBOX_DISCOVERY_RELAYS = ['wss://purplepag.es', 'wss://relay.nostr.band', 'wss://nos.lol', 'wss://relay.damus.io', 'wss://relay.primal.net']
let relayConfig = DEFAULT_RELAYS
let lastKeyPackagePublication = null
let activeSignerPubkey = null

async function durableMarmotStorage() {
  if (!marmotStoragePromise) {
    marmotStoragePromise = (async () => {
      const area = new IndexedDbStorageArea()
      marmotStorage = area
      return area
    })().catch(error => {
      marmotStoragePromise = null
      throw error
    })
  }
  return marmotStoragePromise
}

async function prepareAccountStorage(pubkey, provider, storage) {
  const signer = bindSignerToAccount(provider, pubkey)
  const rawKey = await loadOrCreateAccountStorageKey(signer, pubkey)
  try {
    await storage.setAccountEncryptionKey(pubkey, rawKey)
    await storage.encryptAccountEntries(pubkey)
    await migrateMarmotStorage(chrome.storage.local, storage, pubkey)
    return rawKey
  } catch (error) {
    rawKey.fill(0)
    throw error
  }
}

async function loadMarmotWasmModule() {
  if (!marmotWasmModulePromise) {
    marmotWasmModulePromise = import(chrome.runtime.getURL('marmot-wasm/marmot_wasm.js'))
      .then(async module => {
        await module.default({ module_or_path: chrome.runtime.getURL('marmot-wasm/marmot_wasm_bg.wasm') })
        return module
      })
      .catch(error => {
        marmotWasmModulePromise = null
        throw error
      })
  }
  return marmotWasmModulePromise
}

function transportMessageEvent(message) {
  if (!Array.isArray(message?.payload)) throw new Error('The wasm engine returned an invalid Nostr transport payload.')
  let event
  try { event = JSON.parse(new TextDecoder().decode(Uint8Array.from(message.payload))) }
  catch { throw new Error('The wasm engine returned malformed Nostr event data.') }
  if (event.kind !== 445 || !verifyEvent(event)) throw new Error('The wasm engine returned an unauthenticated kind-445 event.')
  return event
}

function hexBytes(value) {
  if (typeof value !== 'string' || !/^(?:[0-9a-f]{2})+$/.test(value)) throw new Error('Malformed Nostr transport id.')
  return Array.from({ length: value.length / 2 }, (_, index) => Number.parseInt(value.slice(index * 2, index * 2 + 2), 16))
}

async function unsealWasmWelcome(event, engine, signer) {
  const transport = JSON.parse(await engine.transport_message_json(JSON.stringify(event)))
  const seal = JSON.parse(await signer.nip44.decrypt(event.pubkey, event.content))
  if (seal?.kind !== 13 || !verifyEvent(seal) || !Array.isArray(seal.tags) || seal.tags.length !== 0) {
    throw new Error('The account inbox gift wrap contains an invalid NIP-59 seal.')
  }
  const rumor = JSON.parse(await signer.nip44.decrypt(seal.pubkey, seal.content))
  if (rumor?.kind !== 444 || rumor.pubkey !== seal.pubkey || rumor.id !== getEventHash(rumor) || !Array.isArray(rumor.tags)) {
    throw new Error('The NIP-59 seal does not contain a valid Welcome rumor.')
  }
  const keyPackageTags = rumor.tags.filter(tag => tag[0] === 'e')
  const relayTags = rumor.tags.filter(tag => tag[0] === 'relays')
  if (keyPackageTags.length !== 1 || keyPackageTags[0].length !== 2 || relayTags.length !== 1 || relayTags[0].length < 2 || relayTags[0].length > 17) {
    throw new Error('The Welcome rumor is missing its key-package or relay routing metadata.')
  }
  const unsealed = {
    id: hexBytes(event.id),
    group_id: null,
    sender: hexBytes(seal.pubkey),
    content: {
      Welcome: {
        bytes: [...recoveryBytes(rumor.content)],
        created_at: rumor.created_at,
        key_package_event_id: hexBytes(keyPackageTags[0][1])
      }
    },
    origin: transport
  }
  return {
    transport,
    unsealed,
    rumorId: rumor.id,
    inviter: seal.pubkey,
    relays: relayTags[0].slice(1)
  }
}

function randomGiftWrapTime() {
  return Math.round(Date.now() / 1000 - Math.random() * 2 * 24 * 60 * 60)
}

async function sealWasmWelcome(welcome, signer) {
  const metadata = welcome?.metadata
  if (!metadata || !Array.isArray(metadata.relays) || metadata.relays.length < 1 || metadata.relays.length > 16) {
    throw new Error('The wasm engine returned a Welcome without valid relay metadata.')
  }
  if (!welcome.payload || welcome.payload.aad?.length || !Array.isArray(welcome.payload.ciphertext) || !welcome.payload.ciphertext.length) {
    throw new Error('The wasm engine returned an invalid encrypted Welcome payload.')
  }
  const recipient = [...(welcome.recipient || [])].map(byte => byte.toString(16).padStart(2, '0')).join('')
  const keyPackageEventId = [...(metadata.key_package_event_id || [])].map(byte => byte.toString(16).padStart(2, '0')).join('')
  if (!/^[0-9a-f]{64}$/.test(recipient) || !/^[0-9a-f]{64}$/.test(keyPackageEventId)) {
    throw new Error('The wasm engine returned invalid Welcome routing metadata.')
  }
  const relays = metadata.relays.map(endpoint => relayUrl(endpoint))
  const account = await signer.getPublicKey()
  const unsignedRumor = {
    pubkey: account,
    created_at: Math.floor(Date.now() / 1000),
    kind: 444,
    tags: [['e', keyPackageEventId], ['relays', ...relays]],
    content: recoveryBase64(Uint8Array.from(welcome.payload.ciphertext))
  }
  const rumor = JSON.stringify({ ...unsignedRumor, id: getEventHash(unsignedRumor) })
  const seal = await signer.signEvent({
    kind: 13,
    created_at: randomGiftWrapTime(),
    tags: [],
    content: await signer.nip44.encrypt(recipient, rumor)
  })
  if (!verifyEvent(seal) || seal.pubkey !== account) throw new Error('The account signer returned an invalid Welcome seal.')

  const ephemeralSecret = generateSecretKey()
  try {
    const conversationKey = nip44.v2.utils.getConversationKey(ephemeralSecret, recipient)
    const wrap = finalizeEvent({
      kind: 1059,
      created_at: randomGiftWrapTime(),
      tags: [['p', recipient]],
      content: nip44.v2.encrypt(JSON.stringify(seal), conversationKey)
    }, ephemeralSecret)
    if (!verifyEvent(wrap)) throw new Error('Could not authenticate the NIP-59 Welcome wrap.')
    return { event: wrap, relays }
  } finally {
    ephemeralSecret.fill(0)
  }
}

async function publishWasmWelcomes(welcomes, signer) {
  const results = []
  for (const welcome of welcomes || []) {
    const { event, relays } = await sealWasmWelcome(welcome, signer)
    const responses = await network.publish(relays, event)
    results.push({ recipient: [...welcome.recipient].map(byte => byte.toString(16).padStart(2, '0')).join(''), eventId: event.id, responses, accepted: Object.values(responses).some(response => response.ok) })
  }
  return results
}

async function publishWasmSendResult(engine, relays, resultJson, signer) {
  const result = typeof resultJson === 'string' ? JSON.parse(resultJson) : resultJson
  if (!result || typeof result !== 'object' || Array.isArray(result) || Object.keys(result).length !== 1) {
    throw new Error('The wasm engine returned an invalid SendResult.')
  }
  const [variant] = Object.keys(result)
  const value = result[variant]
  if (variant === 'NoChange' || variant === 'Queued' || variant === 'LeaveRequested' || variant === 'DisbandRequested') {
    return { variant, published: false, result: value }
  }
  if (variant === 'ApplicationMessage' || variant === 'Proposal' || variant === 'GroupEvolution') {
    const event = transportMessageEvent(value?.msg)
    const responses = await network.publish(relays, event)
    const accepted = Object.values(responses).some(response => response.ok)
    if (variant === 'GroupEvolution') {
      if (accepted) await engine.confirm_published_json(BigInt(value.pending))
      else await engine.publish_failed(BigInt(value.pending))
      const welcomes = accepted ? await publishWasmWelcomes(value.welcomes, signer) : []
      if (!accepted) throw new Error('No relay accepted the group commit; the wasm engine rolled it back.')
      return { variant, eventId: event.id, responses, confirmed: true, welcomes }
    }
    return { variant, eventId: event.id, responses, accepted }
  }
  if (variant === 'FoundingGroupCreated') {
    const welcomes = await publishWasmWelcomes(value.welcomes, signer)
    return { variant, welcomes, allAccepted: welcomes.every(item => item.accepted) }
  }
  if (variant === 'GroupCreated') {
    const welcomes = await publishWasmWelcomes(value.welcomes, signer)
    const allAccepted = welcomes.every(item => item.accepted)
    if (allAccepted) await engine.confirm_published_json(BigInt(value.pending))
    else await engine.publish_failed(BigInt(value.pending))
    if (!allAccepted) throw new Error('Not every legacy group Welcome reached a relay; the wasm engine rolled the group creation back.')
    return { variant, confirmed: true, welcomes }
  }
  throw new Error(`The wasm SendResult variant ${variant} is not supported by the browser publisher.`)
}

async function inviteSuppressionStore(client) {
  const pubkey = await client.signer.getPublicKey()
  return new ExtensionStore(`account:${pubkey}:invites`, await durableMarmotStorage())
}

const RECOVERY_FORMAT = 'ncc-white-noise-recovery'
const RECOVERY_LIMIT = 60 * 1024 * 1024
const RECOVERY_CHUNK = 5 * 1024 * 1024
const RECOVERY_CHUNKS_MAX = 12

async function recoveryDigest(bytes) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  return [...digest].map(byte => byte.toString(16).padStart(2, '0')).join('')
}

function recoveryBase64(bytes) {
  let binary = ''
  for (let index = 0; index < bytes.length; index += 0x8000) binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000))
  return btoa(binary)
}

function recoveryBytes(value) {
  const binary = atob(value)
  return Uint8Array.from(binary, character => character.charCodeAt(0))
}

async function transformBytes(bytes, stream, maxBytes = RECOVERY_LIMIT) {
  const writer = stream.writable.getWriter()
  const write = writer.write(bytes)
  const close = writer.close()
  const reader = stream.readable.getReader()
  const chunks = []
  let size = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > maxBytes) { await reader.cancel(); throw new Error('Recovery data exceeds the size limit.') }
    chunks.push(value)
  }
  await Promise.all([write, close])
  const result = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) { result.set(chunk, offset); offset += chunk.byteLength }
  return result
}

async function recoveryAuthorization(url, hash) {
  const now = Math.floor(Date.now() / 1000)
  const event = await ncc.nostr.signEvent({
    kind: 24242,
    created_at: now,
    tags: [['t', 'upload'], ['x', hash], ['expiration', String(now + 300)], ['server', new URL(url).hostname.toLowerCase()]],
    content: 'Upload White Noise recovery backup'
  })
  if (!verifyEvent(event) || event.pubkey !== activeSignerPubkey) throw new Error('The active NCC account changed during backup.')
  return `Nostr ${btoa(unescape(encodeURIComponent(JSON.stringify(event))))}`
}

async function uploadRecoveryChunk(server, bytes) {
  const hash = await recoveryDigest(bytes)
  const url = `${new URL(server).origin}/upload`
  const response = await ncc.blossom.backupRequest({
    url,
    method: 'PUT',
    headers: {
      'content-type': 'application/octet-stream',
      'x-sha-256': hash,
      authorization: await recoveryAuthorization(url, hash)
    },
    body: bytes
  })
  if (response.status < 200 || response.status >= 300) throw new Error(`Blossom server rejected a recovery backup (${response.status}).`)
  return { url: `${new URL(server).origin}/${hash}`, hash, size: bytes.byteLength }
}

async function downloadRecoveryChunk(chunk) {
  const response = await ncc.blossom.backupRequest({ url: chunk.url, method: 'GET', headers: {} })
  if (response.status !== 200 || !(response.body instanceof Uint8Array) || response.body.byteLength !== chunk.size || await recoveryDigest(response.body) !== chunk.hash) {
    throw new Error('A recovery backup part is missing or damaged. Your chats have not been changed.')
  }
  return response.body
}

async function createRecoveryBackup(pubkey, servers) {
  if (pubkey !== activeSignerPubkey) throw new Error('Connect the account whose chats you want to back up.')
  if (typeof CompressionStream !== 'function') throw new Error('This browser does not support encrypted chat backups.')
  const storage = await durableMarmotStorage()
  const prefix = `marmot:account:${pubkey}:`
  const entries = await storage.entries(prefix)
  if (!entries.length) throw new Error('There are no chat records to back up yet.')
  const snapshot = JSON.stringify({ format: RECOVERY_FORMAT, version: 1, pubkey, createdAt: Date.now(), entries })
  const raw = new TextEncoder().encode(snapshot)
  if (raw.byteLength > RECOVERY_LIMIT) throw new Error('This chat history is too large for one recovery backup (60 MB maximum).')
  const compressed = await transformBytes(raw, new CompressionStream('gzip'))
  const keyBytes = crypto.getRandomValues(new Uint8Array(32))
  const key = await crypto.subtle.importKey('raw', keyBytes, 'AES-GCM', false, ['encrypt'])
  const chunks = []
  for (let offset = 0; offset < compressed.byteLength; offset += RECOVERY_CHUNK) {
    if (chunks.length >= RECOVERY_CHUNKS_MAX) throw new Error('This chat history is too large for one recovery backup (60 MB maximum).')
    const iv = crypto.getRandomValues(new Uint8Array(12))
    const encrypted = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, compressed.subarray(offset, offset + RECOVERY_CHUNK)))
    chunks.push({ iv: recoveryBase64(iv), bytes: encrypted })
  }
  const candidates = [...new Set((Array.isArray(servers) ? servers : []).map(value => new URL(value).origin))].slice(0, 8)
  if (!candidates.length) throw new Error('No approved Blossom server is available for the backup.')
  let uploaded = null
  for (const server of candidates) {
    try {
      const records = []
      for (const chunk of chunks) records.push({ ...await uploadRecoveryChunk(server, chunk.bytes), iv: chunk.iv })
      uploaded = records
      break
    } catch (error) { console.warn('[white-noise] recovery upload server failed:', error) }
  }
  if (!uploaded) throw new Error('Could not upload the encrypted backup. Check your connection and try again.')
  const manifest = { format: RECOVERY_FORMAT, version: 1, pubkey, createdAt: Date.now(), compression: 'gzip', encryption: 'AES-GCM', chunks: uploaded }
  const keyText = recoveryBase64(keyBytes)
  await ncc.vault.setWhiteNoiseRecovery(pubkey, { key: keyText, manifest: JSON.stringify(manifest) })
  return { createdAt: manifest.createdAt, size: raw.byteLength, chunks: uploaded.length }
}

async function restoreRecoveryBackup(pubkey) {
  if (pubkey !== activeSignerPubkey) throw new Error('Connect the account whose chats you want to restore.')
  if (typeof DecompressionStream !== 'function') throw new Error('This browser does not support encrypted chat restore.')
  const record = await ncc.vault.getWhiteNoiseRecovery(pubkey)
  if (!record) throw new Error('No White Noise chat backup was found in this account’s NCC vault.')
  let manifest
  try { manifest = JSON.parse(record.manifest) } catch { throw new Error('The recovery record in your vault is not valid.') }
  if (manifest?.format !== RECOVERY_FORMAT || manifest.version !== 1 || manifest.pubkey !== pubkey || manifest.compression !== 'gzip' || manifest.encryption !== 'AES-GCM' || !Array.isArray(manifest.chunks) || manifest.chunks.length < 1 || manifest.chunks.length > RECOVERY_CHUNKS_MAX) throw new Error('The recovery record is invalid or belongs to another account.')
  const key = await crypto.subtle.importKey('raw', recoveryBytes(record.key), 'AES-GCM', false, ['decrypt'])
  const parts = []
  let total = 0
  for (const chunk of manifest.chunks) {
    if (!chunk || typeof chunk.url !== 'string' || !/^https:\/\//.test(chunk.url) || !/^[a-f0-9]{64}$/.test(chunk.hash) || !Number.isSafeInteger(chunk.size) || chunk.size < 16 || chunk.size > RECOVERY_CHUNK + 16) throw new Error('The recovery record contains an invalid backup part.')
    const encrypted = await downloadRecoveryChunk(chunk)
    let plain
    try { plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: recoveryBytes(chunk.iv) }, key, encrypted)) }
    catch { throw new Error('The recovery backup could not be decrypted. Your chats have not been changed.') }
    total += plain.byteLength
    if (total > RECOVERY_LIMIT) throw new Error('The recovery backup exceeds the 60 MB restore limit.')
    parts.push(plain)
  }
  const combined = new Uint8Array(total)
  let offset = 0
  for (const part of parts) { combined.set(part, offset); offset += part.byteLength }
  let snapshot
  try { snapshot = JSON.parse(new TextDecoder().decode(await transformBytes(combined, new DecompressionStream('gzip'), RECOVERY_LIMIT))) }
  catch { throw new Error('The recovery backup could not be opened. Your chats have not been changed.') }
  const prefix = `marmot:account:${pubkey}:`
  if (snapshot?.format !== RECOVERY_FORMAT || snapshot.version !== 1 || snapshot.pubkey !== pubkey || !Array.isArray(snapshot.entries) || snapshot.entries.length > 100_000 || snapshot.entries.some(entry => !Array.isArray(entry) || entry.length !== 2 || typeof entry[0] !== 'string' || !entry[0].startsWith(prefix))) throw new Error('The recovery backup is invalid or belongs to another account.')
  const storage = await durableMarmotStorage()
  await storage.close()
  marmotStorage = null
  marmotStoragePromise = null
  const fresh = await durableMarmotStorage()
  const provider = {
    getPublicKey: () => ncc.nostr.getPublicKey(),
    nip44: {
      encrypt: (peer, plaintext) => ncc.nostr.nip44.encrypt(peer, plaintext),
      decrypt: (peer, ciphertext) => ncc.nostr.nip44.decrypt(peer, ciphertext)
    }
  }
  const storageKey = await prepareAccountStorage(pubkey, provider, fresh)
  storageKey.fill(0)
  await fresh.replaceEntries(prefix, snapshot.entries)
  return { createdAt: manifest.createdAt, entries: snapshot.entries.length }
}
const DEFAULT_BLOSSOM_SERVERS = ['https://blossom.ditto.pub', 'https://blossom.primal.net']
const MEDIA_MAX_BYTES = 25 * 1024 * 1024

async function publishWithNip42(relay, event) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(relay)
    let authEventId = null
    let eventSent = false
    let settled = false
    const timer = setTimeout(() => finish(new Error(`Relay publish timed out: ${relay}`)), 12000)
    const finish = (error, result) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      try { socket.close() } catch {}
      error ? reject(error) : resolve(result)
    }
    const sendEvent = () => {
      if (eventSent || socket.readyState !== WebSocket.OPEN) return
      eventSent = true
      socket.send(JSON.stringify(['EVENT', event]))
    }
    socket.onopen = sendEvent
    socket.onerror = () => finish(new Error(`Relay connection failed: ${relay}`))
    socket.onclose = () => { if (!settled) finish(new Error(`Relay closed the connection: ${relay}`)) }
    socket.onmessage = async message => {
      let frame
      try { frame = JSON.parse(message.data) } catch { return }
      if (frame[0] === 'AUTH') {
        try {
          const now = Math.floor(Date.now() / 1000)
          const signed = await ncc.nostr.signEvent({ kind: 22242, created_at: now, tags: [['relay', relay], ['challenge', frame[1]], ['expiration', String(now + 600)]], content: '' })
          if (!verifyEvent(signed) || signed.pubkey !== activeSignerPubkey) throw new Error('The active NCC profile changed during relay authentication.')
          authEventId = signed.id
          eventSent = false
          socket.send(JSON.stringify(['AUTH', signed]))
        } catch (error) { finish(error instanceof Error ? error : new Error(String(error))) }
      } else if (frame[0] === 'OK' && frame[1] === authEventId) {
        if (frame[2]) sendEvent()
        else finish(new Error(`Relay AUTH rejected: ${frame[3] || relay}`))
      } else if (frame[0] === 'OK' && frame[1] === event.id) {
        if (frame[2]) finish(null, { from: relay, ok: true, message: frame[3] || 'accepted' })
        else finish(new Error(`Relay rejected the event: ${frame[3] || relay}`))
      } else if (frame[0] === 'NOTICE') finish(new Error(`Relay notice: ${frame[1]}`))
    }
  })
}

function relayRequest(url, filters, onEvent = () => {}, signal = null) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url)
    const events = new Map()
    const subId = crypto.randomUUID().replaceAll('-', '')
    let requestSent = false
    let authEventId = null
    let done = false
    const timer = setTimeout(() => finish(new Error(`Relay request timed out: ${url}`)), 12000)
    // The caller already has its answer from other relays.
    signal?.addEventListener('abort', () => finish(new Error(`Relay request cancelled: ${url}`)), { once: true })
    const finish = (error, value) => {
      if (done) return
      done = true
      clearTimeout(timer)
      try { if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(['CLOSE', subId])); socket.close() } catch {}
      error ? reject(error) : resolve(value)
    }
    const sendRequest = () => {
      if (requestSent || socket.readyState !== WebSocket.OPEN) return
      requestSent = true
      socket.send(JSON.stringify(['REQ', subId, ...filters]))
    }
    socket.onopen = sendRequest
    socket.onerror = () => finish(new Error(`Relay connection failed: ${url}`))
    socket.onmessage = event => {
      try {
        const message = JSON.parse(event.data)
        if (message[0] === 'AUTH') {
          void (async () => {
            try {
              const signed = await signRelayAuth(url, message[1])
              authEventId = signed.id
              requestSent = false
              socket.send(JSON.stringify(['AUTH', signed]))
            } catch (error) { finish(error instanceof Error ? error : new Error(String(error))) }
          })()
          return
        }
        if (message[0] === 'OK' && message[1] === authEventId) {
          if (message[2]) sendRequest()
          else finish(new Error(`Relay AUTH rejected: ${message[3] || url}`))
          return
        }
        if (message[0] === 'EVENT' && message[1] === subId) {
          events.set(message[2].id, message[2])
          onEvent(message[2])
        }
        if (message[0] === 'EOSE' && message[1] === subId) finish(null, [...events.values()])
        if (message[0] === 'CLOSED' && message[1] === subId) finish(new Error(`Relay refused request: ${message[2] || url}`))
      } catch (error) { finish(error) }
    }
  })
}

// Chat messages and invitations count as sent once one relay accepts them, which is all
// Marmot requires. Setup events wait for every relay so the panel can report each one.
const EARLY_PUBLISH_KINDS = new Set([445, 1059])
// Lookups of replaceable lists and key packages. Anything else waits for every relay.
const EARLY_LOOKUP_KINDS = new Set([10050, 10063, 30443])

// NCC returns URL.toString() keys with a trailing slash. Marmot's retained commit retry
// compares response keys to its canonical relay list without a slash, so the exact
// normalized relay identity is kept in the result map.
async function publishToOneRelay(relay, event) {
  let original
  try { original = Object.values(await ncc.nostr.publishEvent([relay], event))[0] }
  catch (error) { original = { ok: false, message: error instanceof Error ? error.message : String(error) } }
  if (original?.ok) return { ...original, from: relay }
  try { return await publishWithNip42(relay, event) }
  catch (error) { return { ...original, from: relay, ok: false, message: `${original?.message || 'publish failed'}; authenticated retry failed: ${error instanceof Error ? error.message : String(error)}` } }
}

const network = {
  async publish(relays, event) {
    const targets = [...new Set(relays.map(relayUrl))]
    const responses = await publishToRelays(targets, relay => publishToOneRelay(relay, event), { settleEarly: EARLY_PUBLISH_KINDS.has(event.kind) })
    if (event.kind === 30443) lastKeyPackagePublication = { eventId: event.id, responses }
    return responses
  },
  async request(relays, filters) {
    const filterList = Array.isArray(filters) ? filters : [filters]
    const settleEarly = filterList.every(filter => filter.kinds?.every(kind => EARLY_LOOKUP_KINDS.has(kind)))
    return gatherFromRelays(relays, (relay, onEvent, signal) => relayRequest(relay, filterList, onEvent, signal), { settleEarly })
  },
  subscription(relays, filters) {
    const filterList = Array.isArray(filters) ? filters : [filters]
    return { subscribe(observer) {
      const unsubscribe = liveRelays.subscribe(relays, filterList, observer)
      return { unsubscribe }
    } }
  },
  async getUserInboxRelays(pubkey) {
    // The invitee's kind-10050 event may not be on any relay this session happens
    // to be connected to, so widen the lookup with commonly-used discovery relays
    // rather than relying solely on the inviter's own relay choice.
    const lookupRelays = [...new Set([...relayConfig, ...INBOX_DISCOVERY_RELAYS])]
    const events = await this.request(lookupRelays, [{ kinds: [10050], authors: [pubkey], limit: 1 }])
    const latest = events.sort((a, b) => b.created_at - a.created_at)[0]
    return latest ? getInboxRelays(latest) : DEFAULT_RELAYS
  }
}

function formatPubkey(pubkey, { prefixLength = 12, suffixLength = 8 } = {}) {
  let npub
  try {
    npub = nip19.npubEncode(pubkey)
  } catch {
    return `${pubkey.slice(0, prefixLength)}…`
  }
  return suffixLength ? `${npub.slice(0, prefixLength)}…${npub.slice(-suffixLength)}` : `${npub.slice(0, prefixLength)}…`
}

function watchWasmEngine(engine, signer, pubkey, relays, observer, onPendingWelcome) {
  const targets = [...new Set(relays.map(relayUrl))]
  const timers = new Map()
  let active = true
  let queue = Promise.resolve()
  const enqueue = operation => {
    queue = queue.catch(() => {}).then(async () => {
      if (!active) return
      try { await operation() }
      catch (error) { observer.error?.(error instanceof Error ? error : new Error(String(error))) }
    })
  }
  const emitEngineEvents = async () => {
    const events = JSON.parse(await engine.drain_events_json())
    if (events.length) await observer.next?.({ type: 'engine-events', events })
  }
  const drainPublishWork = async () => {
    try {
      for (const publish of JSON.parse(await engine.drain_auto_publish_json())) {
        try { await publishWasmSendResult(engine, targets, JSON.stringify({ GroupEvolution: publish }), signer) }
        catch (error) { observer.error?.(error instanceof Error ? error : new Error(String(error))) }
      }
      for (const proposal of JSON.parse(await engine.drain_auto_proposals_json())) {
        const event = transportMessageEvent(proposal)
        const responses = await network.publish(targets, event)
        if (!Object.values(responses).some(response => response.ok)) observer.error?.(new Error('No relay accepted an engine-generated proposal.'))
      }
    } finally {
      await emitEngineEvents()
    }
  }
  const groupIdJson = groupId => JSON.stringify(groupId)
  let armPendingConvergence
  const armConvergence = async groupId => {
    const json = groupIdJson(groupId)
    const key = groupId.join(',')
    if (timers.has(key)) return
    const delay = JSON.parse(await engine.prepare_convergence_cutoff_delay_json(json))
    if (!Number.isFinite(delay) || delay < 0) return
    const timer = setTimeout(() => {
      timers.delete(key)
      enqueue(async () => {
        const results = JSON.parse(await engine.advance_convergence_json(json))
        for (const result of results) {
          try { await publishWasmSendResult(engine, targets, result, signer) }
          catch (error) { observer.error?.(error instanceof Error ? error : new Error(String(error))) }
        }
        await drainPublishWork()
        await armPendingConvergence()
      })
    }, Math.min(delay, 2_147_000_000))
    timers.set(key, timer)
  }
  armPendingConvergence = async () => {
    for (const groupId of JSON.parse(await engine.drain_pending_convergence_groups_json())) await armConvergence(groupId)
  }
  const processEvent = async event => {
    let outcome
    if (event.kind === 1059) {
      const prepared = await unsealWasmWelcome(event, engine, signer)
      if (prepared.unsealed.content?.Welcome) {
        await onPendingWelcome?.(prepared)
        outcome = 'PendingUserApproval'
      } else {
        const sealed = JSON.parse(await engine.ingest_nostr_event_json(JSON.stringify(event)))
        outcome = sealed === 'InboxSealed' || sealed?.InboxSealed !== undefined
          ? JSON.parse(await engine.ingest_unsealed_json(JSON.stringify(prepared.transport), JSON.stringify(prepared.unsealed)))
          : sealed
      }
    } else {
      try { outcome = JSON.parse(await engine.ingest_nostr_event_json(JSON.stringify(event))) }
      catch (error) {
        if (event.kind === 445 && isMalformedMarmotRelayEventError(error)) {
          observer.next?.({ type: 'transport-event-ignored', eventId: event.id, kind: event.kind })
          return
        }
        throw error
      }
    }
    await drainPublishWork()
    await armPendingConvergence()
    await observer.next?.({ type: 'transport-event', eventId: event.id, kind: event.kind, outcome })
  }
  const subscription = network.subscription(targets, [
    { kinds: [445] },
    { kinds: [1059], '#p': [pubkey] }
  ]).subscribe({
    next: event => enqueue(() => processEvent(event)),
    error: error => { if (active) observer.error?.(error) }
  })
  enqueue(async () => {
    await drainPublishWork()
    await armPendingConvergence()
  })
  return {
    unsubscribe() {
      if (!active) return
      active = false
      subscription.unsubscribe()
      for (const timer of timers.values()) clearTimeout(timer)
      timers.clear()
    }
  }
}

function wasmIdHex(value) {
  return [...value].map(byte => byte.toString(16).padStart(2, '0')).join('')
}

function createWasmGroupHistory(store, mediaSources) {
  const listeners = new Map()
  let cache = createHistoryCache(store, restoreStoredValue)
  const emit = (name, value) => { for (const listener of listeners.get(name) || []) listener(value) }
  const matches = (rumor, filter) => {
    if (filter.ids && !filter.ids.some(id => rumor.id.startsWith(id))) return false
    if (filter.authors && !filter.authors.includes(rumor.pubkey)) return false
    if (filter.kinds && !filter.kinds.includes(rumor.kind)) return false
    if (filter.since !== undefined && rumor.created_at < filter.since) return false
    if (filter.until !== undefined && rumor.created_at > filter.until) return false
    for (const [key, values] of Object.entries(filter)) {
      if (!key.startsWith('#') || !Array.isArray(values)) continue
      const tag = key.slice(1)
      if (!(rumor.tags || []).some(item => item[0] === tag && values.includes(item[1]))) return false
    }
    return true
  }
  return {
    on(name, listener) {
      const entries = listeners.get(name) || new Set()
      entries.add(listener)
      listeners.set(name, entries)
      return () => entries.delete(listener)
    },
    async saveRumor(rumor) {
      if (!rumor || !/^[a-f0-9]{64}$/.test(rumor.id)) throw new Error('Invalid rumor ID for group history.')
      await store.setItem(rumor.id, rumor)
      cache.forget(rumor.id)
      emit('rumor', rumor)
    },
    async removeMessage(rumorId) {
      if (!/^[a-f0-9]{64}$/.test(rumorId)) throw new Error('Invalid rumor ID for history removal.')
      await store.removeItem(rumorId)
      await mediaSources?.removeItem(rumorId)
      cache.forget(rumorId)
      emit('removed', rumorId)
    },
    async purgeMessages() {
      await store.clear()
      await mediaSources?.clear()
      cache = createHistoryCache(store, restoreStoredValue)
      emit('cleared')
    },
    async queryRumors(filters) {
      const filtersArray = Array.isArray(filters) ? filters : [filters || {}]
      const entries = await cache.load()
      const rumors = [...entries.values()].filter(rumor =>
        !filtersArray.length || filtersArray.some(filter => matches(rumor, filter || {})))
      rumors.sort((a, b) => b.created_at - a.created_at)
      const limit = Math.min(...filtersArray.map(filter => filter?.limit ?? Infinity))
      return Number.isFinite(limit) ? rumors.slice(0, Math.max(0, limit)) : rumors
    }
  }
}

function decodeWasmMediaPolicy(module, bytes) {
  const policy = JSON.parse(module.decode_encrypted_media_policy_v2_json(Uint8Array.from(bytes)))
  return {
    mediaFormat: policy.media_format,
    allowedLocatorKinds: policy.allowed_locator_kinds,
    defaultBlobEndpoints: policy.default_blob_endpoints.map(endpoint => ({ locatorKind: endpoint.locator_kind, baseUrl: endpoint.base_url }))
  }
}

function encodeWasmMediaPolicy(module, policy) {
  return module.encode_encrypted_media_policy_v2_json(JSON.stringify({
    media_format: policy.mediaFormat,
    allowed_locator_kinds: policy.allowedLocatorKinds,
    default_blob_endpoints: policy.defaultBlobEndpoints.map(endpoint => ({ locator_kind: endpoint.locatorKind, base_url: endpoint.baseUrl }))
  }))
}

function encodeWasmNostrRouting(module, routing) {
  return module.encode_nostr_routing_v1_json(JSON.stringify({
    nostrGroupId: Array.from(routing.nostrGroupId),
    relays: routing.relays
  }))
}

function encodeWasmComponentsList(module, componentIds) {
  return module.encode_components_list_json(JSON.stringify([...componentIds]))
}

function encodeWasmGroupProfile(module, profile) {
  return module.encode_group_profile_v1_json(JSON.stringify(profile))
}

function encodeWasmAdminPolicy(module, admins) {
  return module.encode_admin_policy_v1_json(JSON.stringify(admins))
}

function encodeWasmMessageRetention(module, seconds) {
  return module.encode_message_retention_v1_json(JSON.stringify(seconds))
}

function createWasmGroupHandle(record, history, mediaSources, module) {
  const id = Uint8Array.from(record.id)
  const idStr = wasmIdHex(id)
  const listeners = new Map()
  return {
    id,
    idStr,
    status: record.disbanded ? 'disbanded' : record.removed ? 'removed' : record.unrecoverable ? 'unrecoverable' : 'active',
    snapshot: {
      id,
      epoch: BigInt(record.epoch),
      members: (record.members || []).map(member => wasmIdHex(member.id)),
      groupData: {
        name: record.name || '', description: record.description || '',
        adminPubkeys: record.admin_pubkeys || [], relays: record.relays || [],
        nostrGroupId: record.nostr_group_id?.length === 32 ? Uint8Array.from(record.nostr_group_id) : null,
        messageRetention: BigInt(record.message_retention || 0),
        requiredComponents: record.required_components || [],
        encryptedMedia: record.encrypted_media_policy_data ? decodeWasmMediaPolicy(module, record.encrypted_media_policy_data) : null,
        groupImageData: record.group_image_data ? Uint8Array.from(record.group_image_data) : null
      }
    },
    history,
    mediaSources,
    on(name, listener) {
      const entries = listeners.get(name) || new Set()
      entries.add(listener)
      listeners.set(name, entries)
      return () => entries.delete(listener)
    },
    emit(name, value) { for (const listener of listeners.get(name) || []) listener(value) }
  }
}

function createWasmRumor(pubkey, kind, content, tags = []) {
  const rumor = { pubkey, created_at: Math.floor(Date.now() / 1000), kind, tags, content }
  return { ...rumor, id: getEventHash(rumor) }
}

async function sendWasmRumor(client, relays, groupId, rumor) {
  if (rumor.pubkey !== client.pubkey || rumor.id !== getEventHash(rumor)) throw new Error('The application message is not authored by the active account.')
  const payload = new TextEncoder().encode(JSON.stringify({
    id: rumor.id,
    pubkey: rumor.pubkey,
    created_at: rumor.created_at,
    kind: rumor.kind,
    tags: rumor.tags,
    content: rumor.content
  }))
  const intent = {
    AppMessage: {
      group_id: [...groupId],
      payload: [...payload],
      expected_epoch: null,
      only_to_members: null
    }
  }
  const delivery = await client.wasm.sendIntent(relays, intent)
  if (delivery.variant === 'ApplicationMessage' && !delivery.accepted) {
    throw new Error('No relay acknowledged this message. It was not added to local chat history.')
  }
  const group = await client.groups.get(groupId)
  await group.history.saveRumor(rumor)
  return rumor
}

async function updateWasmGroupComponents(client, groupId, updates, relays = client.relays) {
  const result = await client.wasm.sendIntent(relays, {
    UpdateAppComponents: { group_id: [...groupId], updates }
  })
  if (result.variant === 'Queued') {
    throw new Error('The group update was queued while this group converges. Reopen the group details after it completes.')
  }
  return client.groups.get(groupId)
}

const api = {
  quickReactions: QUICK_REACTIONS,
  reactionLabel,
  summarizeReactions,
  summarizeMarmotReactions,
  projectMarmotPoll,
  formatPubkey,
  createRecoveryBackup,
  restoreRecoveryBackup,
  async connectWasm(relaysOrExpectedPubkey, maybeExpectedPubkey, onProgress) {
    const relays = Array.isArray(relaysOrExpectedPubkey) ? relaysOrExpectedPubkey : DEFAULT_RELAYS
    const expectedPubkey = Array.isArray(relaysOrExpectedPubkey) ? maybeExpectedPubkey : relaysOrExpectedPubkey
    const reportProgress = stage => { if (typeof onProgress === 'function') onProgress(stage) }
    reportProgress('Checking active browser account…')
    const pubkey = await ncc.nostr.getPublicKey()
    if (expectedPubkey && pubkey !== expectedPubkey) throw new Error('The active NCC account has changed. Select the previous account to reopen its chats.')
    activeSignerPubkey = pubkey
    relayConfig = relays
    reportProgress('Loading secure messaging engine…')
    const module = await loadMarmotWasmModule()
    const storage = new module.MarmotStorageHandle(pubkey)
    const provider = {
      getPublicKey: () => ncc.nostr.getPublicKey(),
      signEvent: event => ncc.nostr.signEvent(event),
      nip44: {
        encrypt: (peer, plaintext) => ncc.nostr.nip44.encrypt(peer, plaintext),
        decrypt: (peer, ciphertext) => ncc.nostr.nip44.decrypt(peer, ciphertext)
      }
    }
    reportProgress('Opening encrypted local storage…')
    const durableStorage = await durableMarmotStorage()
    await migrateLegacyAccountData(pubkey, `account:${pubkey}:`)
    reportProgress('Protecting account data…')
    const accountStorageKey = await prepareAccountStorage(pubkey, provider, durableStorage)
    const vault = new ExtensionStore(`account:${pubkey}:mls-vault`, durableStorage)
    let engine
    reportProgress('Restoring encrypted messaging state…')
    try { engine = await buildAccountBoundWasmEngine(storage, provider, vault, pubkey, accountStorageKey) }
    finally { accountStorageKey.fill(0) }
    const marmotIdentity = engine.self_id_hex()
    const signer = bindSignerToAccount(provider, pubkey)
    const blossomReady = resolveBlossomServers(pubkey, relays)
    const mediaTransport = createWasmBlossomMediaTransport({ signer, fetch: blossomMediaFetch })
    const accountPrefix = `account:${pubkey}:`
    const histories = new Map()
    const keyPackageStore = new ExtensionStore(`${accountPrefix}keypackages`, durableStorage)
    const pendingWelcomeStore = new ExtensionStore(`${accountPrefix}wasm-invites`, durableStorage)
    const groupHandles = new Map()
    const mediaSourcesFor = groupId => new ExtensionStore(`${accountPrefix}media-sources:${wasmIdHex(groupId)}`, durableStorage)
    const historyFor = groupId => {
      const id = Uint8Array.from(groupId)
      const key = wasmIdHex(id)
      if (!histories.has(key)) histories.set(key, createWasmGroupHistory(new ExtensionStore(`${accountPrefix}history:${key}`, durableStorage), mediaSourcesFor(id)))
      return histories.get(key)
    }
    const loadWasmGroups = async () => {
      const records = JSON.parse(await engine.list_groups_json())
      return records.map(record => {
        const idStr = wasmIdHex(record.id)
        let group = groupHandles.get(idStr)
        if (!group) {
          group = createWasmGroupHandle(record, historyFor(record.id), mediaSourcesFor(record.id), module)
          groupHandles.set(idStr, group)
        } else {
          group.snapshot.epoch = BigInt(record.epoch)
          group.snapshot.members = (record.members || []).map(member => wasmIdHex(member.id))
          group.snapshot.groupData.name = record.name || ''
          group.snapshot.groupData.description = record.description || ''
          group.snapshot.groupData.adminPubkeys = record.admin_pubkeys || []
          group.snapshot.groupData.relays = record.relays || []
          group.snapshot.groupData.nostrGroupId = record.nostr_group_id?.length === 32 ? Uint8Array.from(record.nostr_group_id) : null
          group.snapshot.groupData.messageRetention = BigInt(record.message_retention || 0)
          group.snapshot.groupData.requiredComponents = record.required_components || []
          group.snapshot.groupData.encryptedMedia = record.encrypted_media_policy_data ? decodeWasmMediaPolicy(module, record.encrypted_media_policy_data) : null
          group.snapshot.groupData.groupImageData = record.group_image_data ? Uint8Array.from(record.group_image_data) : null
          group.status = record.disbanded ? 'disbanded' : record.removed ? 'removed' : record.unrecoverable ? 'unrecoverable' : 'active'
        }
        return group
      })
    }
    const client = {
      backend: 'marmot-wasm',
      pubkey,
      marmotIdentity,
      relays,
      network,
      signer,
      keyPackageStore,
      pendingWelcomeStore,
      wasm: {
        module,
        engine,
        sendIntent: async (targetRelays, intent) => {
          const json = typeof intent === 'string' ? intent : JSON.stringify(intent)
          const result = await engine.send_json(json)
          return publishWasmSendResult(engine, targetRelays, result, signer)
        },
        createGroup: async (targetRelays, request) => {
          const json = await engine.create_group_json(JSON.stringify(request))
          const created = JSON.parse(json)
          const delivery = await publishWasmSendResult(engine, targetRelays, JSON.stringify(created.send_result), signer)
          return { groupId: created.group_id, delivery }
        },
        currentMediaSecret: async groupId => Uint8Array.from(await engine.current_encrypted_media_secret(wasmIdHex(groupId))),
        retainedMediaSecret: async (groupId, epoch) => Uint8Array.from(await engine.retained_encrypted_media_secret(wasmIdHex(groupId), BigInt(epoch)))
      },
      groups: {
        loadAll: loadWasmGroups,
        async get(groupId) {
          const key = typeof groupId === 'string' ? groupId.toLowerCase() : wasmIdHex(groupId)
          const group = (await loadWasmGroups()).find(candidate => candidate.idStr === key)
          if (!group) throw new Error('The requested wasm group is unavailable.')
          return group
        }
      },
      invites: {
        on() { return () => {} },
        async getUnread() { return [] },
        async listen() { return { unsubscribe() {} } }
      },
      watch(observer) {
        return watchWasmEngine(engine, signer, pubkey, client.relays, {
          next: async update => {
            if (update.type === 'engine-events') {
              for (const item of update.events) {
                const event = item?.MessageReceived
                if (!event) continue
                const rumor = deserializeApplicationRumor(Uint8Array.from(event.payload))
                if (getMediaAttachments(rumor.tags || []).length) {
                  let secret = event.encrypted_media_secret ? Uint8Array.from(event.encrypted_media_secret) : null
                  if (!secret || secret.length !== 32) {
                    secret?.fill(0)
                    try { secret = await engine.retained_encrypted_media_secret(wasmIdHex(event.group_id), BigInt(event.epoch)) }
                    catch { secret = null }
                  }
                  if (secret?.length === 32) {
                    await mediaSourcesFor(event.group_id).setItem(rumor.id, { epoch: String(event.epoch), secret: [...secret] })
                  }
                  secret?.fill(0)
                }
                await historyFor(event.group_id).saveRumor(rumor)
              }
            }
            observer.next?.(update)
          },
          error: error => observer.error?.(error)
        }, async welcome => {
          const dismissedKey = `dismissed:${welcome.rumorId}`
          if (await pendingWelcomeStore.getItem(dismissedKey) || await pendingWelcomeStore.getItem(`joined:${welcome.rumorId}`)) return
          await pendingWelcomeStore.setItem(`pending:${welcome.rumorId}`, welcome)
          observer.next?.({ type: 'invite-received', inviteId: welcome.rumorId })
        })
      }
    }
    return {
      client,
      engine,
      pubkey,
      marmotIdentity,
      relays,
      blossomServers: DEFAULT_BLOSSOM_SERVERS,
      blossomReady,
      mediaTransport,
      backend: 'marmot-wasm',
      live: { unsubscribe() {} },
      publishResult: (targetRelays, result) => publishWasmSendResult(engine, targetRelays, result, signer),
      watch: observer => client.watch(observer),
      listGroups: loadWasmGroups,
      async history(group) { return group.history.queryRumors({ limit: 200 }) },
      async sendIntent(relays, intent) {
        const json = typeof intent === 'string' ? intent : JSON.stringify(intent)
        const result = await engine.send_json(json)
        return publishWasmSendResult(engine, relays, result, signer)
      },
      async createGroup(targetRelays, request) {
        return client.wasm.createGroup(targetRelays, request)
      }
    }
  },
  async connect(relays, expectedPubkey, fallbackRelays = relays) {
    relayConfig = relays
    // Chromium extension contexts do not expose crypto.randomUUID() on all supported builds.
    if (!crypto.randomUUID) crypto.randomUUID = () => [...crypto.getRandomValues(new Uint8Array(16))].map((byte, index) => `${[4, 6, 8, 10].includes(index) ? '-' : ''}${byte.toString(16).padStart(2, '0')}`).join('')
    const pubkey = await ncc.nostr.getPublicKey()
    if (expectedPubkey && pubkey !== expectedPubkey) throw new Error('The active NCC account has changed. Select the previous account to reopen its chats.')
    activeSignerPubkey = pubkey
    const signer = bindSignerToAccount({
      getPublicKey: () => ncc.nostr.getPublicKey(),
      signEvent: event => ncc.nostr.signEvent(event),
      nip44: {
        encrypt: (peer, plaintext) => ncc.nostr.nip44.encrypt(peer, plaintext),
        decrypt: (peer, ciphertext) => ncc.nostr.nip44.decrypt(peer, ciphertext)
      }
    }, pubkey)
    const accountPrefix = `account:${pubkey}:`
    // Nothing decrypted or signed in for a previous account may carry over.
    mediaCache.clear()
    liveRelays.reconnect()
    await removeStoredMedia()
    await migrateLegacyAccountData(pubkey, accountPrefix)
    const storage = await durableMarmotStorage()
    const accountStorageKey = await prepareAccountStorage(pubkey, signer, storage)
    accountStorageKey.fill(0)
    // Saved chats do not depend on the media server list, so don't hold them up for it.
    const blossomReady = resolveBlossomServers(pubkey, relays)
    const clientIdKey = `marmot:${accountPrefix}clientId`
    let clientId = (await storage.get(clientIdKey))[clientIdKey]
    if (!clientId) { clientId = [...crypto.getRandomValues(new Uint8Array(32))].map(byte => byte.toString(16).padStart(2, '0')).join(''); await storage.set({ [clientIdKey]: clientId }) }
    const keyStore = new ExtensionStore(`${accountPrefix}keypackages`, storage)
    const client = new MarmotClient({ signer, network, groupStateStore: new ExtensionStore(`${accountPrefix}groups`, storage), rewindStore: new ExtensionStore(`${accountPrefix}rewind`, storage), keyPackageStore: keyStore, clientId, historyFactory: historyFactory(accountPrefix), mediaFactory: groupId => mediaCache.storeFor(`${accountPrefix}media:${[...groupId].map(byte => byte.toString(16).padStart(2, '0')).join('')}`), getSignatureKeyPair: async ciphersuite => {
      const saved = await keyStore.getItem('local-signature-key')
      if (saved?.signKey && saved?.publicKey) return { signKey: saved.signKey, publicKey: saved.publicKey }
      const pair = await ciphersuite.signature.keygen()
      await keyStore.setItem('local-signature-key', pair)
      return pair
    }, inviteStore: new ExtensionStore(`${accountPrefix}invites`, storage), ingestStateStore: new ExtensionStore(`${accountPrefix}ingest`, storage) })
    reportProgress('Loading saved chats…')
    await client.groups.loadAll()
    reportProgress('Connecting to relays…')
    const live = client.groups.connectAll({ fallbackRelays })
    const inviteListener = await client.invites.listen(relays)
    const mediaTransport = createBlossomMediaTransport({ signer, fetch: blossomMediaFetch })
    return { client, live, inviteListener, pubkey, blossomServers: DEFAULT_BLOSSOM_SERVERS, blossomReady, mediaTransport, fallbackRelays }
  },
  // This is an explicit user action. ensurePublished() may reuse an old local
  // package without publishing it to the currently selected relays. Create a
  // fresh slot occupant instead; prior private packages stay available for any
  // delayed Welcome addressed to them.
  async createKeyPackage(client, relays) {
    if (client.backend === 'marmot-wasm') {
      const account = await client.signer.getPublicKey()
      const inboxKey = `marmot:account:${account}:inboxRelays`
      const savedInbox = (await chrome.storage.local.get(inboxKey))[inboxKey] || {}
      let inboxPublication = savedInbox.publication || null
      if (!sameRelayList(savedInbox.relays, relays)) {
        const inboxEvent = createInboxRelayListEvent({ pubkey: account, relays })
        inboxEvent.created_at = Math.max(inboxEvent.created_at, Number(savedInbox.createdAt || 0) + 1)
        const signedInbox = await client.signer.signEvent(inboxEvent)
        if (!verifyEvent(signedInbox) || signedInbox.pubkey !== account) throw new Error('The signed inbox relay list did not match the active NCC profile.')
        inboxPublication = await network.publish(relays, signedInbox)
        if (!Object.values(inboxPublication).some(result => result.ok)) throw new Error('No relay acknowledged the inbox relay list. Check the selected relays and retry.')
        await chrome.storage.local.set({ [inboxKey]: { relays: [...relays], createdAt: signedInbox.created_at, publication: inboxPublication } })
      }

      let slot = await client.keyPackageStore.getItem('wasm-publication-slot')
      if (!slot) {
        slot = wasmIdHex(crypto.getRandomValues(new Uint8Array(32)))
        await client.keyPackageStore.setItem('wasm-publication-slot', slot)
      }
      const keyPackage = JSON.parse(await client.wasm.engine.fresh_key_package_json())
      let published = false
      try {
        const binary = []
        for (let offset = 0; offset < keyPackage.bytes.length; offset += 0x8000) {
          binary.push(String.fromCharCode(...keyPackage.bytes.slice(offset, offset + 0x8000)))
        }
        const parsedKeyPackage = getKeyPackage({ kind: 30443, content: btoa(binary.join('')), tags: [] })
        const template = await createKeyPackageEvent({ keyPackage: parsedKeyPackage, identifier: slot, client: 'white-noise-companion' })
        if (globalThis.__NCC_WHITE_NOISE_KEY_PACKAGE_ENCODING__ === 'mdk08-raw') {
          const framed = Uint8Array.from(atob(template.content), character => character.charCodeAt(0))
          if (framed.length < 5 || framed[0] !== 0 || framed[1] !== 1 || framed[2] !== 0 || framed[3] !== 5) {
            throw new Error('Cannot convert framed KeyPackage to MDK/0.8 legacy content')
          }
          let raw = ''
          for (let offset = 4; offset < framed.length; offset += 0x8000) {
            raw += String.fromCharCode(...framed.subarray(offset, offset + 0x8000))
          }
          template.content = btoa(raw)
        }
        const signed = await client.signer.signEvent(template)
        if (!verifyEvent(signed) || signed.pubkey !== account) throw new Error('The signed KeyPackage did not match the active NCC profile.')
        const responses = await network.publish(relays, signed)
        if (!Object.values(responses).some(result => result.ok)) throw new Error('No relay acknowledged the KeyPackage. Check the selected relays and retry.')
        published = true
        return { keyPackage: parsedKeyPackage, publication: { eventId: signed.id, responses }, inboxPublication }
      } finally {
        if (!published) await client.wasm.engine.delete_key_package_json(JSON.stringify(keyPackage))
      }
    }
    lastKeyPackagePublication = null
    const inboxKey = `marmot:account:${await client.signer.getPublicKey()}:inboxRelays`
    const savedInbox = (await chrome.storage.local.get(inboxKey))[inboxKey] || {}
    let inboxPublication = savedInbox.publication || null
    if (!sameRelayList(savedInbox.relays, relays)) {
      const event = createInboxRelayListEvent({ pubkey: await client.signer.getPublicKey(), relays })
      event.created_at = Math.max(event.created_at, Number(savedInbox.createdAt || 0) + 1)
      const signed = await client.signer.signEvent(event)
      if (!verifyEvent(signed) || signed.pubkey !== await client.signer.getPublicKey()) throw new Error('The signed inbox relay list did not match the active NCC profile.')
      const responses = await client.network.publish(relays, signed)
      const accepted = Object.values(responses).some(response => response.ok)
      if (!accepted) throw new Error('No relay acknowledged the inbox relay list. Check the selected relays and retry.')
      inboxPublication = responses
      await chrome.storage.local.set({ [inboxKey]: { relays: [...relays], createdAt: signed.created_at, publication: responses } })
    }
    const keyPackage = await client.keyPackages.create({ relays })
    return { keyPackage, publication: lastKeyPackagePublication, inboxPublication }
  },
  async getInvites(client) {
    if (client.backend === 'marmot-wasm') {
      const entries = await client.pendingWelcomeStore.entries()
      return [...entries].flatMap(([key, welcome]) => key.startsWith('pending:') ? [{
        rumor: { id: welcome.rumorId, wasmPending: true },
        preview: { group: { name: 'Encrypted group invitation', relays: welcome.relays }, relays: welcome.relays, inviter: welcome.inviter },
        canJoin: true
      }] : [])
    }
    const suppressionStore = await inviteSuppressionStore(client)
    const invites = await discardInvitesForExistingGroups(client, await client.invites.getUnread(), suppressionStore)
    return Promise.all(invites.map(async rumor => ({
      rumor,
      preview: await client.previewWelcome(rumor),
      canJoin: await client.canJoinInvite(rumor)
    })))
  },
  async joinInvite(client, rumor) {
    if (client.backend === 'marmot-wasm') {
      const pendingKey = `pending:${rumor.id}`
      const welcome = await client.pendingWelcomeStore.getItem(pendingKey)
      if (!welcome) throw new Error('This invitation is no longer available. Refresh the invitation list and try again.')
      const joined = await client.wasm.engine.join_welcome_json(JSON.stringify(welcome.transport), JSON.stringify(welcome.unsealed))
      await client.pendingWelcomeStore.setItem(`joined:${rumor.id}`, true)
      await client.pendingWelcomeStore.removeItem(pendingKey)
      return JSON.parse(joined)
    }
    const result = await client.joinGroupFromWelcome({ welcomeRumor: rumor })
    await client.invites.markAsRead(rumor.id)
    return result.group
  },
  async dismissInvite(client, rumor) {
    if (client.backend === 'marmot-wasm') {
      await client.pendingWelcomeStore.setItem(`dismissed:${rumor.id}`, true)
      await client.pendingWelcomeStore.removeItem(`pending:${rumor.id}`)
      return
    }
    await persistInviteDismissal(client, await inviteSuppressionStore(client), rumor)
  },
  async createGroup(client, relays, name, description = '', messageRetention = 0, { seedNote = false } = {}) {
    if (client.backend === 'marmot-wasm') {
      const groupRelays = [...new Set(relays.map(relayUrl))]
      if (!groupRelays.length || groupRelays.length > 16) throw new Error('Choose between 1 and 16 group relays.')
      const mediaServers = await resolveBlossomServers(client.pubkey, groupRelays)
      const module = client.wasm.module
      const appComponents = [
        { component_id: 0x8002, data: [...emptyGroupImageData(module)] },
        {
          component_id: NOSTR_ROUTING_COMPONENT_ID,
          data: [...encodeWasmNostrRouting(module, { nostrGroupId: crypto.getRandomValues(new Uint8Array(32)), relays: groupRelays })]
        },
        {
          component_id: GROUP_ENCRYPTED_MEDIA_V2_COMPONENT_ID,
          data: [...encodeWasmMediaPolicy(module, encryptedMediaBlossomDefaultV2(mediaServers))]
        }
      ]
      if (Number.isSafeInteger(messageRetention) && messageRetention > 0) {
        appComponents.push({ component_id: GROUP_MESSAGE_RETENTION_COMPONENT_ID, data: [...encodeWasmMessageRetention(module, messageRetention)] })
      }
      const created = await client.wasm.createGroup(groupRelays, { name, description: description.trim(), app_components: appComponents })
      const group = await client.groups.get(created.groupId)
      if (seedNote) {
        await sendWasmRumor(client, groupRelays, group.snapshot.id, createWasmRumor(client.pubkey, 9, 'This is a private note to self.'))
      }
      return group
    }
    await client.keyPackages.ensurePublished({ relays })
    const servers = await resolveBlossomServers(await client.signer.getPublicKey(), relays)
    const group = await client.groups.create(name, { description: description.trim(), relays, adminPubkeys: [await client.signer.getPublicKey()], encryptedMedia: encryptedMediaBlossomDefaultV2(servers) })
    if (Number.isSafeInteger(messageRetention) && messageRetention > 0) {
      await group.propose(Proposals.proposeUpdateMetadata({ messageRetention }))
      await client.groups.commit(group.snapshot.id)
    }
    if (seedNote) {
      const sender = await client.signer.getPublicKey()
      const rumor = createChatRumor({ pubkey: sender, content: 'This is a private note to self.' })
      await client.groups.send(group.snapshot.id, createApplicationMessageIntent(rumor))
      await group.history.saveRumor(rumor)
    }
    return group
  },
  async updateGroupRelays(client, groupId, relays) {
    const group = await client.groups.get(groupId)
    if (client.backend === 'marmot-wasm') {
      const ownPubkey = await client.signer.getPublicKey()
      if (!(group.snapshot.groupData?.adminPubkeys || []).includes(ownPubkey)) throw new Error('Only a group admin can update its relay list.')
      const nostrGroupId = group.snapshot.groupData.nostrGroupId
      if (!(nostrGroupId instanceof Uint8Array) || nostrGroupId.length !== 32) throw new Error('This group has no valid Nostr routing id, so its relays cannot be changed safely.')
      const normalized = [...new Set(relays.map(relayUrl))]
      if (!normalized.length || normalized.length > 16) throw new Error('Choose between 1 and 16 group relays.')
      if (sameRelayList(group.snapshot.groupData.relays, normalized)) return group
      const updated = await updateWasmGroupComponents(client, group.snapshot.id, [
        { component_id: NOSTR_ROUTING_COMPONENT_ID, data: [...encodeWasmNostrRouting(client.wasm.module, { nostrGroupId, relays: normalized })] }
      ], [...new Set([...(group.snapshot.groupData.relays || []), ...normalized])])
      if (!sameRelayList(updated.snapshot.groupData.relays, normalized)) throw new Error('The group relay update was not applied.')
      return updated
    }
    await group.propose(Proposals.proposeUpdateMetadata({ relays }))
    return client.groups.commit(groupId)
  },
  planGroupRelayUpdates,
  async renameGroup(client, groupId, name) {
    if (client.backend === 'marmot-wasm') {
      return this.updateGroupMetadata(client, groupId, { name })
    }
    const group = await client.groups.get(groupId)
    await group.propose(Proposals.proposeUpdateMetadata({ name }))
    return client.groups.commit(groupId)
  },
  async updateGroupMetadata(client, groupId, metadata) {
    const group = await client.groups.get(groupId)
    const ownPubkey = await client.signer.getPublicKey()
    if (!(group.snapshot.groupData?.adminPubkeys || []).includes(ownPubkey)) {
      throw new Error('Only a group admin can edit group details.')
    }
    if (client.backend === 'marmot-wasm') {
      const name = typeof metadata.name === 'string' ? metadata.name.trim() : undefined
      const description = typeof metadata.description === 'string' ? metadata.description.trim() : undefined
      const groupData = group.snapshot.groupData || {}
      const changes = {}
      if (name !== undefined && name !== groupData.name) changes.name = name
      if (description !== undefined && description !== groupData.description) changes.description = description
      const retentionChanged = Number.isInteger(metadata.messageRetention) && metadata.messageRetention >= 0 && BigInt(metadata.messageRetention) !== BigInt(groupData.messageRetention ?? 0)
      if (!Object.keys(changes).length && !retentionChanged) return group
      const updates = []
      if (changes.name !== undefined || changes.description !== undefined) {
        updates.push({ component_id: GROUP_PROFILE_COMPONENT_ID, data: [...encodeWasmGroupProfile(client.wasm.module, {
          name: changes.name ?? groupData.name,
          description: changes.description ?? groupData.description
        })] })
      }
      if (retentionChanged) {
        updates.push({ component_id: GROUP_MESSAGE_RETENTION_COMPONENT_ID, data: [...encodeWasmMessageRetention(client.wasm.module, metadata.messageRetention)] })
      }
      const updated = await updateWasmGroupComponents(client, group.snapshot.id, updates)
      if ((name !== undefined && updated.snapshot.groupData.name !== name) ||
          (description !== undefined && updated.snapshot.groupData.description !== description) ||
          (Number.isInteger(metadata.messageRetention) && metadata.messageRetention >= 0 && updated.snapshot.groupData.messageRetention !== BigInt(metadata.messageRetention))) {
        throw new Error('The group details update was not applied.')
      }
      return updated
    }
    const update = {}
    if (typeof metadata.name === 'string') update.name = metadata.name.trim()
    if (typeof metadata.description === 'string') update.description = metadata.description.trim()
    if (Number.isInteger(metadata.messageRetention) && metadata.messageRetention >= 0) {
      update.messageRetention = metadata.messageRetention
    }
    if (!Object.keys(update).length) throw new Error('There are no group details to update.')
    await group.propose(Proposals.proposeUpdateMetadata(update))
    await client.groups.commit(groupId)
    const updated = await client.groups.get(groupId)
    const data = updated.snapshot.groupData
    if ((update.name !== undefined && data?.name !== update.name) ||
        (update.description !== undefined && data?.description !== update.description) ||
        (update.messageRetention !== undefined && data?.messageRetention !== BigInt(update.messageRetention))) {
      throw new Error('The group details update was not applied.')
    }
    return updated
  },
  async readGroupImage(client, groupId, endpoints) {
    const group = await client.groups.get(groupId)
    if (client.backend === 'marmot-wasm') return readGroupImageData(group.snapshot.groupData.groupImageData, endpoints, client.wasm.module)
    const result = await group.image.read({
      endpoints: normalizeBlossomServers(endpoints),
      transport: groupImageTransport,
      maxDownloadBytes: 5 * 1024 * 1024,
      maxEndpointCandidates: 8,
      contactPolicy: ({ url, method }) => method === 'GET' && normalizeBlossomServers(endpoints).some(endpoint => new URL(url).origin === new URL(endpoint).origin)
    })
    return result.kind === 'available' ? { kind: 'available', bytes: result.bytes, mediaType: result.mediaType } : result
  },
  async replaceGroupImage(client, groupId, bytes, mediaType, endpoints) {
    const group = await client.groups.get(groupId)
    const ownPubkey = await client.signer.getPublicKey()
    if (!(group.snapshot.groupData?.adminPubkeys || []).includes(ownPubkey)) throw new Error('Only a group admin can change the group photo.')
    if (!(bytes instanceof Uint8Array) || bytes.byteLength > 5 * 1024 * 1024) throw new Error('Choose an image smaller than 5 MB.')
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(mediaType)) throw new Error('Choose a JPEG, PNG or WebP image.')
    if (client.backend === 'marmot-wasm') {
      const data = await uploadGroupImageData(bytes, mediaType, endpoints, client.wasm.module)
      const updated = await updateWasmGroupComponents(client, group.snapshot.id, [{ component_id: 0x8002, data: [...data] }])
      if (!updated.snapshot.groupData.groupImageData?.length) throw new Error('The group photo update was not applied.')
      return { kind: 'published' }
    }
    const servers = normalizeBlossomServers(endpoints)
    const profile = { endpoints: servers, transport: groupImageTransport, maxUploadBytes: 5 * 1024 * 1024, maxEndpointCandidates: 8, contactPolicy: ({ url, method }) => method === 'PUT' && servers.some(endpoint => new URL(url).origin === new URL(endpoint).origin) }
    const result = await client.groups.replaceGroupImage(groupId, bytes, mediaType, profile)
    if (result.kind !== 'published') throw new Error(`Group photo could not be saved (${result.reason}).`)
    return result
  },
  async clearGroupImage(client, groupId) {
    const group = await client.groups.get(groupId)
    const ownPubkey = await client.signer.getPublicKey()
    if (!(group.snapshot.groupData?.adminPubkeys || []).includes(ownPubkey)) throw new Error('Only a group admin can change the group photo.')
    if (client.backend === 'marmot-wasm') {
      await updateWasmGroupComponents(client, group.snapshot.id, [{ component_id: 0x8002, data: [...emptyGroupImageData(client.wasm.module)] }])
      return { kind: 'published' }
    }
    const result = await client.groups.clearGroupImage(groupId)
    if (result.kind !== 'published') throw new Error(`Group photo could not be removed (${result.reason}).`)
    return result
  },
  async removeGroupMember(client, groupId, memberPubkey) {
    const group = await client.groups.get(groupId)
    const ownPubkey = await client.signer.getPublicKey()
    if (!(group.snapshot.groupData?.adminPubkeys || []).includes(ownPubkey)) {
      throw new Error('Only a group admin can remove members.')
    }
    if (memberPubkey === ownPubkey || !(group.snapshot.members || []).includes(memberPubkey)) {
      throw new Error('Choose another current member of this group.')
    }
    if (client.backend === 'marmot-wasm') {
      const result = await client.wasm.sendIntent(client.relays, {
        RemoveMembers: { group_id: [...group.snapshot.id], members: [hexBytes(memberPubkey)] }
      })
      if (result.variant === 'Queued') throw new Error('Member removal was queued while this group converges. Reopen the group details after the update completes.')
      const updated = await client.groups.get(groupId)
      if ((updated.snapshot.members || []).includes(memberPubkey)) throw new Error('The removal was not applied. The member is still in the group.')
      return updated
    }
    await group.propose(Proposals.proposeRemoveUser(memberPubkey))
    await client.groups.commit(groupId)
    const updated = await client.groups.get(groupId)
    if ((updated.snapshot.members || []).includes(memberPubkey)) {
      throw new Error('The removal was not applied. The member is still in the group.')
    }
    return updated
  },
  async enableGroupMedia(client, groupId, servers) {
    const group = await client.groups.get(groupId)
    const ownPubkey = await client.signer.getPublicKey()
    if (!(group.snapshot.groupData?.adminPubkeys || []).includes(ownPubkey)) throw new Error('Only a group admin can enable encrypted media.')
    if (client.backend === 'marmot-wasm') {
      const policy = encryptedMediaBlossomDefaultV2(normalizeBlossomServers(servers))
      const requiredComponents = new Set(group.snapshot.groupData.requiredComponents || [])
      requiredComponents.add(GROUP_ENCRYPTED_MEDIA_V2_COMPONENT_ID)
      return updateWasmGroupComponents(client, group.snapshot.id, [
        { component_id: APP_COMPONENTS_COMPONENT_ID, data: [...encodeWasmComponentsList(client.wasm.module, requiredComponents)] },
        { component_id: GROUP_ENCRYPTED_MEDIA_V2_COMPONENT_ID, data: [...encodeWasmMediaPolicy(client.wasm.module, policy)] }
      ])
    }
    await group.propose(Proposals.proposeSetEncryptedMediaPolicy(encryptedMediaBlossomDefaultV2(normalizeBlossomServers(servers)), true))
    await client.groups.commit(groupId)
    return client.groups.get(groupId)
  },
  async transferAdminAndLeave(client, groupId, successorPubkey) {
    const group = await client.groups.get(groupId)
    const ownPubkey = await client.signer.getPublicKey()
    const currentAdmins = group.snapshot.groupData?.adminPubkeys || []
    const members = group.snapshot.members || []
    if (!members.includes(successorPubkey) || successorPubkey === ownPubkey) {
      throw new Error('Choose another existing group member as the new admin.')
    }
    if (!currentAdmins.includes(ownPubkey)) throw new Error('You are no longer an admin of this group.')
    const nextAdmins = [...new Set([...currentAdmins.filter(pubkey => pubkey !== ownPubkey), successorPubkey])]
    if (!nextAdmins.length) throw new Error('The group must keep at least one admin.')
    if (client.backend === 'marmot-wasm') {
      const result = await client.wasm.sendIntent(client.relays, {
        UpdateAppComponents: {
          group_id: [...group.snapshot.id],
          updates: [{ component_id: GROUP_ADMIN_POLICY_COMPONENT_ID, data: [...encodeWasmAdminPolicy(client.wasm.module, nextAdmins)] }]
        }
      })
      if (result.variant === 'Queued') throw new Error('Admin transfer was queued while this group converges. Reopen the group details after the update completes.')
      const updated = await client.groups.get(groupId)
      if (!updated.snapshot.groupData?.adminPubkeys?.includes(successorPubkey)) {
        throw new Error('Admin transfer was not applied. The group was not left.')
      }
      return this.leaveGroup(client, groupId)
    }
    await group.propose(Proposals.proposeUpdateMetadata({ adminPubkeys: nextAdmins }))
    await client.groups.commit(groupId)
    const updated = await client.groups.get(groupId)
    if (!updated.snapshot.groupData?.adminPubkeys?.includes(successorPubkey)) {
      throw new Error('Admin transfer was not applied. The group was not left.')
    }
    return client.groups.leave(groupId)
  },
  async leaveGroup(client, groupId) {
    if (client.backend === 'marmot-wasm') {
      const group = await client.groups.get(groupId)
      const isAdmin = (group.snapshot.groupData?.adminPubkeys || []).includes(client.pubkey)
      return client.wasm.sendIntent(client.relays, {
        [isAdmin ? 'StepDownAndLeave' : 'Leave']: { group_id: [...group.snapshot.id] }
      })
    }
    return client.groups.leave(groupId)
  },
  async listGroups(client) { return client.groups.loadAll() },
  watchGroups(client, onChange, onError) {
    if (client.backend === 'marmot-wasm') return client.watch({ next: update => onChange(update), error: onError })
    return watchGroups(client.groups, onChange, onError)
  },
  async history(group) { return group.history.queryRumors({ limit: 200 }) },
  decodeContactNpub(value) {
    try {
      const decoded = nip19.decode(value)
      return decoded.type === 'npub' ? decoded.data.toLowerCase() : null
    } catch { return null }
  },
  encodeContactNpub(pubkey) {
    const value = String(pubkey || '').trim().toLowerCase()
    if (!/^[0-9a-f]{64}$/.test(value)) throw new Error('Enter a valid 64-character public key.')
    return nip19.npubEncode(value)
  },
  async shareContact(client, groupId, input) {
    const address = input.trim()
    let pubkey = address
    if (address.startsWith('npub1')) {
      const decoded = nip19.decode(address)
      if (decoded.type !== 'npub') throw new Error('Enter a public npub address.')
      pubkey = decoded.data
    }
    if (!/^[0-9a-f]{64}$/i.test(pubkey)) throw new Error('Enter a valid npub or 64-character public key.')
    pubkey = pubkey.toLowerCase()
    if (client.backend === 'marmot-wasm') {
      return sendWasmRumor(client, client.relays, groupId, createWasmRumor(client.pubkey, 9, `nostr:${nip19.npubEncode(pubkey)}`, [['p', pubkey]]))
    }
    const rumor = createRumor({
      pubkey: await client.signer.getPublicKey(),
      kind: 9,
      content: `nostr:${nip19.npubEncode(pubkey)}`,
      tags: [['p', pubkey]],
    })
    const group = await client.groups.get(groupId)
    await client.groups.send(groupId, createApplicationMessageIntent(rumor))
    await group.history.saveRumor(rumor)
    return rumor
  },
  async createPoll(client, groupId, question, options, pollType) {
    const normalizedQuestion = question.trim()
    if (!normalizedQuestion) throw new Error('Enter a poll question.')
    const normalizedOptions = options.map(option => option.trim())
    if (normalizedOptions.length < 2 || normalizedOptions.length > 10 || normalizedOptions.some(option => !option)) {
      throw new Error('A poll needs between 2 and 10 non-empty options.')
    }
    if (new Set(normalizedOptions.map(option => option.toLocaleLowerCase())).size !== normalizedOptions.length) {
      throw new Error('Poll options must be different.')
    }
    if (client.backend === 'marmot-wasm') {
      const wasmRumor = createWasmRumor(client.pubkey, 1068, normalizedQuestion, [...normalizedOptions.map((option, index) => ['option', String(index), option]), ['polltype', pollType === 'multiplechoice' ? 'multiplechoice' : 'singlechoice']])
      await sendWasmRumor(client, client.relays, groupId, wasmRumor)
      return wasmRumor
    }
    const rumor = createRumor({
      pubkey: await client.signer.getPublicKey(),
      kind: 1068,
      content: normalizedQuestion,
      tags: [...normalizedOptions.map((option, index) => ['option', String(index), option]), ['polltype', pollType === 'multiplechoice' ? 'multiplechoice' : 'singlechoice']],
    })
    const group = await client.groups.get(groupId)
    await client.groups.send(groupId, createApplicationMessageIntent(rumor))
    await group.history.saveRumor(rumor)
    return rumor
  },
  async votePoll(client, groupId, pollId, optionIds) {
    const ids = [...new Set(optionIds.map(String))]
    if (!ids.length) throw new Error('Select at least one poll option.')
    if (client.backend === 'marmot-wasm') {
      const wasmRumor = createWasmRumor(client.pubkey, 1018, '', [['e', pollId], ...ids.map(id => ['response', id])])
      await sendWasmRumor(client, client.relays, groupId, wasmRumor)
      return wasmRumor
    }
    const rumor = createRumor({
      pubkey: await client.signer.getPublicKey(),
      kind: 1018,
      content: '',
      tags: [['e', pollId], ...ids.map(id => ['response', id])],
    })
    const group = await client.groups.get(groupId)
    await client.groups.send(groupId, createApplicationMessageIntent(rumor))
    await group.history.saveRumor(rumor)
    return rumor
  },
  async react(client, groupId, target, emoji) {
    if (![9, 1068].includes(target?.kind)) throw new Error('Reactions are available on chat messages and polls.')
    const group = await client.groups.get(groupId)
    const existing = await group.history.queryRumors({ limit: 200 })
    if (!existing.some(rumor => rumor.id === target.id)) throw new Error('This message is no longer in the loaded chat history.')
    const pubkey = await client.signer.getPublicKey()
    if (client.backend === 'marmot-wasm') {
      const activeReactionIds = ownReactionEventIds(existing, target.id, emoji, pubkey)
      const reaction = activeReactionIds.length
        ? createReactionDeletionRumor({ pubkey, reactionIds: activeReactionIds })
        : createReactionRumor({ pubkey, target, emoji })
      const rumor = createWasmRumor(pubkey, reaction.kind, reaction.content, reaction.tags)
      await sendWasmRumor(client, client.relays, groupId, rumor)
      return { action: activeReactionIds.length ? 'removed' : 'added', rumor }
    }
    const activeReactionIds = ownReactionEventIds(existing, target.id, emoji, pubkey)
    const reaction = activeReactionIds.length
      ? createReactionDeletionRumor({ pubkey, reactionIds: activeReactionIds })
      : createReactionRumor({ pubkey, target, emoji })
    const rumor = createRumor(reaction)
    await client.groups.send(groupId, createApplicationMessageIntent(rumor))
    await group.history.saveRumor(rumor)
    return { action: activeReactionIds.length ? 'removed' : 'added', rumor }
  },
  // `onPrepared` gets the message ID before publishing. The library saves the message
  // to history before it reaches any relay.
  async send(client, groupId, text, replyTo = null, onPrepared = () => {}) {
    const pubkey = await client.signer.getPublicKey()
    if (client.backend === 'marmot-wasm') {
      const tags = replyTo?.id && replyTo?.pubkey ? [['q', replyTo.id, '', replyTo.pubkey]] : []
      const rumor = createWasmRumor(pubkey, 9, text, tags)
      onPrepared(rumor.id)
      await sendWasmRumor(client, client.relays, groupId, rumor)
      return rumor
    }
    let rumor
    if (replyTo?.id && replyTo?.pubkey) {
      // NIP-C7's q tag is the reply reference. The parent rumor is MLS-only,
      // so an inline nevent would invite public-relay link preview lookups that
      // cannot resolve it (and show a spurious "event not found" card).
      rumor = createRumor({ pubkey, kind: 9, content: text, tags: [['q', replyTo.id, '', replyTo.pubkey]] })
    } else {
      rumor = createChatRumor({ pubkey, content: text })
    }
    onPrepared(rumor.id)
    await client.groups.send(groupId, createApplicationMessageIntent(rumor))
    return rumor
  },
  async sendMedia(client, groupId, files, caption, transport, replyTo = null, onPrepared = () => {}) {
    if (client.backend === 'marmot-wasm') {
      const group = await client.groups.get(groupId)
      const policy = group.snapshot.groupData.encryptedMedia
      if (!policy) throw new Error('Encrypted media is not enabled for this group.')
      const sourceEpoch = group.snapshot.epoch
      const secret = await client.wasm.currentMediaSecret(group.snapshot.id)
      if (secret.length !== 32) throw new Error('The group media exporter is unavailable.')
      const signal = new AbortController().signal
      const tags = replyTo?.id && replyTo?.pubkey ? [['q', replyTo.id, '', replyTo.pubkey]] : []
      try {
        if (!files.length) throw new Error('Choose at least one attachment.')
        const endpoints = policy.defaultBlobEndpoints.filter(endpoint =>
          endpoint.locatorKind === 'blossom-v1' && policy.allowedLocatorKinds.includes(endpoint.locatorKind))
        if (!endpoints.length) throw new Error('This group has no permitted Blossom upload endpoint.')
        for (const { blob, metadata } of files) {
          signal.throwIfAborted()
          if (blob.size + 16 > MEDIA_MAX_BYTES) throw new Error('Media upload exceeds the 25 MB limit.')
          const plaintext = new Uint8Array(await blob.arrayBuffer())
          const fields = {
            plaintextSha256: bytesToHex(sha256(plaintext)),
            mediaType: canonicalizeMediaType(metadata.type || blob.type || 'application/octet-stream'),
            filename: metadata.filename
          }
          const fileKey = deriveMediaFileKey(secret, fields)
          let prepared
          try { prepared = encryptMediaFile(plaintext, fileKey, fields) }
          finally { fileKey.fill(0); plaintext.fill(0) }
          const uploads = await Promise.allSettled(endpoints.map(async endpoint => {
            const value = await transport.upload({
              baseUrl: endpoint.baseUrl,
              data: prepared.encrypted,
              ciphertextSha256: prepared.attachment.ciphertextSha256,
              signal,
              maxBytes: MEDIA_MAX_BYTES
            })
            return { kind: endpoint.locatorKind, value }
          }))
          const locators = uploads.flatMap(result => result.status === 'fulfilled' ? [result.value] : [])
          if (!locators.length) {
            const failure = uploads.find(result => result.status === 'rejected')
            throw failure?.reason || new Error('No permitted media endpoint accepted the encrypted file.')
          }
          tags.push(encodeMediaImetaTag({ ...prepared.attachment, locators }))
          prepared.encrypted.fill(0)
        }
        const latest = await client.groups.get(group.snapshot.id)
        if (latest.snapshot.epoch !== sourceEpoch) throw new Error('The group changed while the attachment was uploading. Retry the send.')
        if (JSON.stringify(latest.snapshot.groupData.encryptedMedia) !== JSON.stringify(policy)) throw new Error('The group media policy changed while the attachment was uploading. Retry the send.')
        if (await client.signer.getPublicKey() !== client.pubkey) throw new Error('The active account changed while the attachment was uploading.')
        const rumor = createWasmRumor(client.pubkey, 9, caption, tags)
        onPrepared(rumor.id)
        await group.mediaSources.setItem(rumor.id, { epoch: String(sourceEpoch), secret: [...secret] })
        try { await sendWasmRumor(client, client.relays, group.snapshot.id, rumor) }
        catch (error) { await group.mediaSources.removeItem(rumor.id); throw error }
        return rumor
      } finally { secret.fill(0) }
    }
    const group = await client.groups.get(groupId)
    const tags = replyTo?.id && replyTo?.pubkey ? [['q', replyTo.id, '', replyTo.pubkey]] : []
    const prepared = await prepareMediaMessage(group, files, { transport, maxBytes: MEDIA_MAX_BYTES, caption, tags })
    onPrepared(prepared.rumor.id)
    await client.groups.send(groupId, prepared.intent)
    await group.history.saveRumor(prepared.rumor)
    return prepared.rumor
  },
  async downloadMedia(client, groupId, rumor, transport) {
    if (client.backend === 'marmot-wasm') {
      const group = await client.groups.get(groupId)
      const attachments = getMediaAttachments(rumor.tags || [])
      if (!attachments.length) return []
      const policy = group.snapshot.groupData.encryptedMedia
      const source = await group.mediaSources.getItem(rumor.id)
      if (!source || !Array.isArray(source.secret) || source.secret.length !== 32) {
        throw new Error('The authenticated media source epoch is unavailable on this device.')
      }
      const secret = Uint8Array.from(source.secret)
      const signal = new AbortController().signal
      const allowedEndpoints = (policy?.defaultBlobEndpoints || []).filter(endpoint =>
        endpoint.locatorKind === 'blossom-v1' && policy.allowedLocatorKinds.includes(endpoint.locatorKind))
      try {
        return await Promise.all(attachments.map(async attachment => {
          try {
            if (!policy) throw new Error('Encrypted media is not enabled for this group.')
            const candidates = attachment.locators.filter(locator => {
              if (locator.kind !== 'blossom-v1' || !policy.allowedLocatorKinds.includes(locator.kind)) return false
              try {
                const url = new URL(locator.value)
                return url.protocol === 'https:' && allowedEndpoints.some(endpoint => new URL(endpoint.baseUrl).origin === url.origin)
              } catch { return false }
            })
            let lastError
            for (const locator of candidates) {
              try {
                const encrypted = await transport.fetch({ url: locator.value, signal, maxBytes: MEDIA_MAX_BYTES })
                const fileKey = deriveMediaFileKey(secret, attachment)
                let data
                try { data = decryptMediaFile(encrypted, fileKey, attachment) }
                finally { fileKey.fill(0); encrypted.fill(0) }
                return { status: 'ready', data, attachment }
              } catch (error) { lastError = error }
            }
            throw lastError || new Error('No permitted media locator is available.')
          } catch (error) { return { status: 'unavailable', attachment, error } }
        }))
      } finally { secret.fill(0) }
    }
    const group = await client.groups.get(groupId)
    const attachments = getMediaAttachments(rumor.tags || [])
    if (!attachments.length) return []
    const sourceParent = await group.session.mediaSourceForRumor(rumor.id)
    if (!sourceParent) throw new Error('The media encryption epoch for this message is unavailable on this device.')
    return downloadMessageMedia(group, rumor.tags, sourceParent, { transport, maxBytes: MEDIA_MAX_BYTES })
  },
  mediaAttachments(rumor) { return getMediaAttachments(rumor.tags || []) },
  mediaAttachmentOutcomes(rumor) { return getMediaAttachmentOutcomes(rumor.tags || []) },
  decodeContactNpub(address) {
    let pubkey = address.trim()
    if (pubkey.startsWith('npub1')) {
      const decoded = nip19.decode(pubkey)
      if (decoded.type !== 'npub') throw new Error('Enter a public npub address.')
      pubkey = decoded.data
    }
    if (!/^[0-9a-f]{64}$/i.test(pubkey)) throw new Error('Enter a valid npub or 64-character public key.')
    return pubkey.toLowerCase()
  },
  async inviteContact(client, groupId, address, relays, knownKeyPackage = null) {
    const pubkey = this.decodeContactNpub(address)
    const ownPubkey = await client.signer.getPublicKey()
    if (pubkey === ownPubkey) {
      throw new Error('This account is already in the group. Adding another device for the same account is not supported yet.')
    }
    const keyPackages = knownKeyPackage ? [knownKeyPackage] : await client.network.request(relays, [{ kinds: [30443], authors: [pubkey], limit: 10 }])
    const { intent } = await selectUsableKeyPackage(keyPackages, keyPackage => buildInviteIntent(client, keyPackage))
    if (client.backend === 'marmot-wasm') {
      const event = intent.welcomeRecipients[0].keyPackageEvent
      const parsed = getKeyPackage(event)
      validateKeyPackageAccountIdentityProof(parsed)
      let bytes = Uint8Array.from(atob(event.content), character => character.charCodeAt(0))
      if (bytes[0] !== 0 || bytes[1] !== 1 || bytes[2] !== 0 || bytes[3] !== 5) {
        const framed = new Uint8Array(bytes.length + 4)
        framed.set([0, 1, 0, 5])
        framed.set(bytes, 4)
        bytes = framed
      }
      const packageForEngine = {
        bytes: [...bytes],
        source: { event_id: hexBytes(event.id) },
        protocol_profile: 'current'
      }
      try {
        const delivery = await client.wasm.sendIntent(relays, {
          Invite: { group_id: [...groupId], key_packages: [packageForEngine], initial_admins: [] }
        })
        const welcomes = delivery.result?.welcomes || delivery.welcomes || []
        const outcomes = welcomes.map(welcome => welcome.accepted
          ? { kind: 'succeeded' }
          : { kind: 'failed', error: 'The group update was published, but no invitee inbox relay acknowledged the Welcome.' })
        if (!outcomes.length && delivery.variant === 'Queued') {
          outcomes.push({ kind: 'failed', error: 'The invite is queued while this group converges. Wait for the group update, then retry the invitation.' })
        }
        return { kind: 'attempted', outcomes }
      } catch (error) {
        if (error instanceof Error && error.message.includes('leaf carries no app_data_dictionary extension')) {
          throw new Error('This contact’s key package is not compatible with the current Marmot group. Ask them to update White Noise and publish a fresh key package.')
        }
        throw error
      }
    }
    try {
      const [result] = await client.groups.send(groupId, intent)
      return result.welcomeDelivery
    } catch (error) {
      if (error instanceof Error && error.message.includes('leaf carries no app_data_dictionary extension')) {
        throw new Error('This White Noise profile’s key package predates the account identity proof required by this Marmot v2 group. Update White Noise to a compatible release, then publish a fresh key package.')
      }
      throw error
    }
  },
  async createDirectChat(client, relays, address, name) {
    return createOrReuseDirectChat({
      client,
      relays,
      address,
      name: (name || '').trim(),
      decodeAddress: value => this.decodeContactNpub(value),
      createGroup: async (targetClient, targetRelays, groupName, options) => {
        const pubkey = this.decodeContactNpub(address)
        const keyPackages = await targetClient.network.request(targetRelays, [{ kinds: [30443], authors: [pubkey], limit: 10 }])
        const { keyPackage } = await selectUsableKeyPackage(keyPackages, candidate => buildInviteIntent(targetClient, candidate))
        const group = await this.createGroup(targetClient, targetRelays, groupName, '', 0, options)
        await this.inviteContact(targetClient, group.snapshot.id, pubkey, targetRelays, keyPackage)
        return group
      }
    })
  },
  decode: deserializeApplicationRumor
}

function normalizeBlossomServers(values) {
  const servers = [...new Set((Array.isArray(values) ? values : []).map(value => {
    const url = new URL(value)
    if (url.protocol !== 'https:' || !url.hostname || url.username || url.password || url.pathname !== '/' || url.search || url.hash) throw new Error(`Invalid Blossom server URL: ${value}`)
    return url.origin
  }))].slice(0, 8)
  if (!servers.length) throw new Error('Add at least one HTTPS Blossom server before enabling encrypted media.')
  return servers
}

async function resolveBlossomServers(pubkey, relays) {
  try {
    const events = await network.request(relays, [{ kinds: [10063], authors: [pubkey], limit: 10 }])
    const latest = events.sort((a, b) => b.created_at - a.created_at)[0]
    const advertised = (latest?.tags || []).filter(tag => tag[0] === 'server').map(tag => tag[1]).filter(Boolean)
    // An account with no Blossom list simply uses the public defaults. Treat that
    // as normal configuration instead of logging normalizeBlossomServers' empty-list
    // validation error as a lookup failure.
    if (!advertised.length) return DEFAULT_BLOSSOM_SERVERS
    return normalizeBlossomServers(advertised)
  } catch (error) { console.warn('[white-noise] Blossom server-list lookup failed; using the public default:', error) }
  return DEFAULT_BLOSSOM_SERVERS
}

async function removeStoredMedia() {
  const stale = legacyMediaKeys(Object.keys(await chrome.storage.local.get(null)))
  if (stale.length) await chrome.storage.local.remove(stale)
}

async function migrateLegacyAccountData(pubkey, accountPrefix) {
  const marker = `marmot:account-migrated:${pubkey}`
  if ((await chrome.storage.local.get(marker))[marker]) return
  const all = await chrome.storage.local.get(null)
  const migrated = planLegacyAccountMigration(all, pubkey, accountPrefix)
  if (migrated === null) return
  if (Object.keys(migrated).length) await chrome.storage.local.set(migrated)
  await chrome.storage.local.set({ [marker]: true })
}
function createRumor({ pubkey, kind, content, tags }) {
  const rumor = { id: '', pubkey, created_at: Math.floor(Date.now() / 1000), kind, tags, content }
  rumor.id = getEventHash(rumor)
  return rumor
}

window.MarmotCompanion = { ...api, coalesce, createOutbox, createKeyedList }
