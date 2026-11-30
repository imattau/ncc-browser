import { chacha20poly1305 } from '@noble/ciphers/chacha.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, concatBytes, randomBytes } from '@noble/hashes/utils.js'
import { finalizeEvent, generateSecretKey } from 'nostr-tools'

const MAX_IMAGE_BYTES = 5 * 1024 * 1024
const MAX_PLAINTEXT_BYTES = MAX_IMAGE_BYTES - 16
const DOMAIN = new TextEncoder().encode('marmot-group-image-v1\0')

function encodeMetadata(metadata, wasm) {
  const image = metadata.kind === 'empty' ? {
    imageHash: new Uint8Array(), imageKey: new Uint8Array(), imageNonce: new Uint8Array(),
    imageUploadKey: new Uint8Array(), mediaType: ''
  } : metadata
  return wasm.encode_group_blossom_image_v1_json(JSON.stringify({
    image_hash: Array.from(image.imageHash), image_key: Array.from(image.imageKey),
    image_nonce: Array.from(image.imageNonce), image_upload_key: Array.from(image.imageUploadKey),
    media_type: metadata.kind === 'empty' ? '' : normalizeMediaType(image.mediaType)
  }))
}

function decodeMetadata(data, wasm) {
  const image = JSON.parse(wasm.decode_group_blossom_image_v1_json(data))
  if (!image.is_present) return { kind: 'empty' }
  return {
    kind: 'present', imageHash: Uint8Array.from(image.image_hash), imageKey: Uint8Array.from(image.image_key),
    imageNonce: Uint8Array.from(image.image_nonce), imageUploadKey: Uint8Array.from(image.image_upload_key),
    mediaType: image.media_type
  }
}

function normalizeMediaType(value) {
  const mime = String(value).split(';', 1)[0].replace(/^[\t\n\f\r ]+|[\t\n\f\r ]+$/g, '')
  const parts = mime.split('/')
  const token = /^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/
  if (parts.length !== 2 || parts.some(part => !part || part.length > 64 || !token.test(part)) || mime.length > 128) {
    throw new Error('Choose a valid JPEG, PNG or WebP image.')
  }
  const canonical = mime.toLowerCase()
  if (!['image/jpeg', 'image/jpg', 'image/png', 'image/webp'].includes(canonical)) {
    throw new Error('Choose a JPEG, PNG or WebP image.')
  }
  return canonical === 'image/jpg' ? 'image/jpeg' : canonical
}

function encryptImage(bytes, mediaType) {
  if (!(bytes instanceof Uint8Array) || bytes.length > MAX_PLAINTEXT_BYTES) throw new Error('Choose an image smaller than 5 MB.')
  const key = randomBytes(32)
  const nonce = randomBytes(12)
  const uploadKey = generateSecretKey()
  const canonicalType = normalizeMediaType(mediaType)
  const ciphertext = chacha20poly1305(key, nonce, concatBytes(DOMAIN, new TextEncoder().encode(canonicalType))).encrypt(bytes)
  return { ciphertext, metadata: { kind: 'present', imageHash: sha256(ciphertext), imageKey: key, imageNonce: nonce, imageUploadKey: uploadKey, mediaType: canonicalType } }
}

function decryptImage(ciphertext, metadata) {
  if (bytesToHex(sha256(ciphertext)) !== bytesToHex(metadata.imageHash)) throw new Error('Group photo integrity check failed.')
  return chacha20poly1305(metadata.imageKey, metadata.imageNonce, concatBytes(DOMAIN, new TextEncoder().encode(metadata.mediaType))).decrypt(ciphertext)
}

function normalizeServers(endpoints) {
  const servers = [...new Set((Array.isArray(endpoints) ? endpoints : []).map(value => {
    const url = new URL(value)
    if (url.protocol !== 'https:' || !url.hostname || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
      throw new Error(`Invalid Blossom server URL: ${value}`)
    }
    return url.origin
  }))].slice(0, 8)
  if (!servers.length) throw new Error('Add at least one HTTPS Blossom server before setting a group photo.')
  return servers
}

function uploadAuthorization(endpoint, metadata) {
  const now = Math.floor(Date.now() / 1000)
  const event = finalizeEvent({
    kind: 24242,
    created_at: now - 1,
    content: 'Upload Blob',
    tags: [['t', 'upload'], ['expiration', String(now + 600)], ['x', bytesToHex(metadata.imageHash)], ['server', new URL(endpoint).hostname.toLowerCase()]]
  }, metadata.imageUploadKey)
  return `Nostr ${btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(event)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}`
}

async function request(url, method, headers, body, maxBytes) {
  const result = await ncc.blossom.groupImageRequest({ url, method, headers, body, maxBytes })
  if (!(result.body instanceof Uint8Array) || result.body.length > maxBytes) throw new Error('The Blossom server returned an invalid or oversized response.')
  return result
}

export async function readGroupImageData(data, endpoints, wasm) {
  if (!(data instanceof Uint8Array)) return { kind: 'unavailable', reason: 'no-image' }
  const metadata = decodeMetadata(data, wasm)
  if (metadata.kind === 'empty') return { kind: 'unavailable', reason: 'no-image' }
  const servers = normalizeServers(endpoints)
  let lastError
  for (const endpoint of servers) {
    try {
      const response = await request(`${endpoint}/${bytesToHex(metadata.imageHash)}`, 'GET', {}, undefined, MAX_IMAGE_BYTES)
      if (response.status !== 200) throw new Error(`Blossom returned HTTP ${response.status}.`)
      const bytes = decryptImage(response.body, metadata)
      if (bytes.length > MAX_PLAINTEXT_BYTES) throw new Error('The group photo is too large.')
      return { kind: 'available', bytes, mediaType: metadata.mediaType }
    } catch (error) { lastError = error }
  }
  if (lastError) throw lastError
  return { kind: 'unavailable', reason: 'no-image' }
}

export async function uploadGroupImageData(bytes, mediaType, endpoints, wasm) {
  const servers = normalizeServers(endpoints)
  const { ciphertext, metadata } = encryptImage(bytes, mediaType)
  const hash = bytesToHex(metadata.imageHash)
  const results = await Promise.allSettled(servers.map(async endpoint => {
    const response = await request(`${endpoint}/upload`, 'PUT', {
      'Content-Type': 'application/octet-stream',
      'X-SHA-256': hash,
      Authorization: uploadAuthorization(endpoint, metadata)
    }, ciphertext, MAX_IMAGE_BYTES)
    if (![200, 201].includes(response.status)) throw new Error(`Blossom upload failed with HTTP ${response.status}.`)
    const descriptor = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(response.body))
    const url = new URL(descriptor.url)
    if (descriptor.sha256 !== hash || descriptor.size !== ciphertext.length || descriptor.type !== 'application/octet-stream' ||
        !Number.isSafeInteger(descriptor.uploaded) || descriptor.uploaded < 0 || url.protocol !== 'https:' || url.origin !== endpoint ||
        !new RegExp(`^/${hash}(?:\\.[A-Za-z0-9]+)?$`).test(url.pathname) || url.search || url.hash || url.username || url.password) {
      throw new Error('Blossom returned an invalid group photo descriptor.')
    }
    return endpoint
  }))
  if (!results.some(result => result.status === 'fulfilled')) {
    const failure = results.find(result => result.status === 'rejected')
    keyWipe(metadata)
    ciphertext.fill(0)
    throw failure?.reason || new Error('No permitted Blossom server accepted the group photo.')
  }
  ciphertext.fill(0)
  const data = encodeMetadata(metadata, wasm)
  keyWipe(metadata)
  return data
}

export function emptyGroupImageData(wasm) { return encodeMetadata({ kind: 'empty' }, wasm) }

function keyWipe(metadata) {
  metadata.imageKey.fill(0)
  metadata.imageUploadKey.fill(0)
}
