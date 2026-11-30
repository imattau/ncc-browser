import { chacha20poly1305 } from '@noble/ciphers/chacha.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, concatBytes, randomBytes } from '@noble/hashes/utils.js'
import { finalizeEvent, generateSecretKey } from 'nostr-tools'

const MAX_IMAGE_BYTES = 5 * 1024 * 1024
const MAX_PLAINTEXT_BYTES = MAX_IMAGE_BYTES - 16
const DOMAIN = new TextEncoder().encode('marmot-group-image-v1\0')

function opaque(bytes) {
  if (bytes.length >= 16384) throw new Error('Group photo metadata is too large.')
  const length = bytes.length < 64
    ? Uint8Array.of(bytes.length)
    : Uint8Array.of(0x40 | (bytes.length >> 8), bytes.length & 0xff)
  return concatBytes(length, bytes)
}

function readOpaque(data, offset, expectedLength) {
  if (offset >= data.length) throw new Error('Group photo metadata is truncated.')
  const prefixBits = data[offset] >> 6
  const prefixLength = 1 << prefixBits
  if (offset + prefixLength > data.length) throw new Error('Group photo metadata is truncated.')
  let length = data[offset] & 0x3f
  for (let index = 1; index < prefixLength; index++) length = length * 256 + data[offset + index]
  const minimum = [0, 64, 16384, 1073741824][prefixBits]
  if (length < minimum || !Number.isSafeInteger(length)) throw new Error('Group photo metadata has a non-canonical length.')
  const start = offset + prefixLength
  const end = start + length
  if (end > data.length || (expectedLength !== null && length !== expectedLength)) {
    throw new Error('Group photo metadata has an invalid field length.')
  }
  return [data.slice(start, end), end]
}

function encodeMetadata(metadata) {
  if (metadata.kind === 'empty') return new Uint8Array(5)
  const mime = normalizeMediaType(metadata.mediaType)
  return concatBytes(
    opaque(metadata.imageHash), opaque(metadata.imageKey), opaque(metadata.imageNonce),
    opaque(metadata.imageUploadKey), opaque(new TextEncoder().encode(mime))
  )
}

function decodeMetadata(data) {
  let offset = 0
  const fields = []
  for (const size of [32, 32, 12, 32, null]) {
    const [field, next] = readOpaque(data, offset, size)
    fields.push(field)
    offset = next
  }
  if (offset !== data.length) throw new Error('Group photo metadata has trailing bytes.')
  if (fields.every(field => field.length === 0)) return { kind: 'empty' }
  if (fields[0].length !== 32 || fields[1].length !== 32 || fields[2].length !== 12 || fields[3].length !== 32 || !fields[4].length) {
    throw new Error('Group photo metadata has an invalid partial state.')
  }
  const mediaType = new TextDecoder('utf-8', { fatal: true }).decode(fields[4])
  if (normalizeMediaType(mediaType) !== mediaType) throw new Error('Group photo media type is not canonical.')
  return { kind: 'present', imageHash: fields[0], imageKey: fields[1], imageNonce: fields[2], imageUploadKey: fields[3], mediaType }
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

export async function readGroupImageData(data, endpoints) {
  if (!(data instanceof Uint8Array)) return { kind: 'unavailable', reason: 'no-image' }
  const metadata = decodeMetadata(data)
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

export async function uploadGroupImageData(bytes, mediaType, endpoints) {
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
  const data = encodeMetadata(metadata)
  keyWipe(metadata)
  return data
}

export function emptyGroupImageData() { return encodeMetadata({ kind: 'empty' }) }

function keyWipe(metadata) {
  metadata.imageKey.fill(0)
  metadata.imageUploadKey.fill(0)
}
