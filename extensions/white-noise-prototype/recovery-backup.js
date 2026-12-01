import { IndexedDbStorageArea, migrateMarmotStorage } from './extension-store.js'
import { bindSignerToAccount, loadOrCreateAccountStorageKey } from './account-bound-signer.js'
import { verifyEvent } from 'nostr-tools'

const RECOVERY_FORMAT = 'ncc-white-noise-recovery'
const RECOVERY_LIMIT = 60 * 1024 * 1024
const RECOVERY_CHUNK = 5 * 1024 * 1024
const RECOVERY_CHUNKS_MAX = 12

async function recoveryDigest(bytes) {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(byte => byte.toString(16).padStart(2, '0')).join('')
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
async function signerFor(pubkey) {
  const provider = {
    getPublicKey: () => ncc.nostr.getPublicKey(),
    nip44: {
      encrypt: (peer, plaintext) => ncc.nostr.nip44.encrypt(peer, plaintext),
      decrypt: (peer, ciphertext) => ncc.nostr.nip44.decrypt(peer, ciphertext)
    }
  }
  return bindSignerToAccount(provider, pubkey)
}
async function openStorage(pubkey, signer) {
  const storage = new IndexedDbStorageArea()
  const rawKey = await loadOrCreateAccountStorageKey(signer, pubkey)
  try {
    await storage.setAccountEncryptionKey(pubkey, rawKey)
    await storage.encryptAccountEntries(pubkey)
    await migrateMarmotStorage(chrome.storage.local, storage, pubkey)
    return storage
  } catch (error) {
    await storage.close()
    throw error
  } finally { rawKey.fill(0) }
}
async function recoveryAuthorization(url, hash, signer, pubkey) {
  const now = Math.floor(Date.now() / 1000)
  const event = await signer.signEvent({
    kind: 24242, created_at: now,
    tags: [['t', 'upload'], ['x', hash], ['expiration', String(now + 300)], ['server', new URL(url).hostname.toLowerCase()]],
    content: 'Upload White Noise recovery backup'
  })
  if (!verifyEvent(event) || event.pubkey !== pubkey) throw new Error('The active NCC account changed during backup.')
  return `Nostr ${btoa(unescape(encodeURIComponent(JSON.stringify(event))))}`
}
async function uploadRecoveryChunk(server, bytes, signer, pubkey) {
  const hash = await recoveryDigest(bytes)
  const url = `${new URL(server).origin}/upload`
  const response = await ncc.blossom.backupRequest({
    url, method: 'PUT',
    headers: { 'content-type': 'application/octet-stream', 'x-sha-256': hash, authorization: await recoveryAuthorization(url, hash, signer, pubkey) },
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

export async function createRecoveryBackup(pubkey, servers) {
  const signer = await signerFor(pubkey)
  await signer.getPublicKey()
  if (typeof CompressionStream !== 'function') throw new Error('This browser does not support encrypted chat backups.')
  const storage = await openStorage(pubkey, signer)
  try {
    const prefix = `marmot:account:${pubkey}:`
    const entries = await storage.entries(prefix)
    if (!entries.length) throw new Error('There are no chat records to back up yet.')
    const raw = new TextEncoder().encode(JSON.stringify({ format: RECOVERY_FORMAT, version: 1, pubkey, createdAt: Date.now(), entries }))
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
        for (const chunk of chunks) records.push({ ...await uploadRecoveryChunk(server, chunk.bytes, signer, pubkey), iv: chunk.iv })
        uploaded = records
        break
      } catch (error) { console.warn('[white-noise] recovery upload server failed:', error) }
    }
    if (!uploaded) throw new Error('Could not upload the encrypted backup. Check your connection and try again.')
    const manifest = { format: RECOVERY_FORMAT, version: 1, pubkey, createdAt: Date.now(), compression: 'gzip', encryption: 'AES-GCM', chunks: uploaded }
    await ncc.vault.setWhiteNoiseRecovery(pubkey, { key: recoveryBase64(keyBytes), manifest: JSON.stringify(manifest) })
    keyBytes.fill(0)
    return { createdAt: manifest.createdAt, size: raw.byteLength, chunks: uploaded.length }
  } finally { await storage.close() }
}

export async function restoreRecoveryBackup(pubkey) {
  const signer = await signerFor(pubkey)
  await signer.getPublicKey()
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
  const storage = await openStorage(pubkey, signer)
  try { await storage.replaceEntries(prefix, snapshot.entries) }
  finally { await storage.close() }
  return { createdAt: manifest.createdAt, entries: snapshot.entries.length }
}
