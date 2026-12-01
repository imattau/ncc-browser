import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex } from '@noble/hashes/utils.js'
import { rejectNonRoutableMediaHost } from './media-host-safety.js'

function defaultDestination(url) {
  if (url.protocol !== 'https:') return false
  try { rejectNonRoutableMediaHost(url.hostname); return true }
  catch { return false }
}

function encodeBase64(bytes) {
  let binary = ''
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000))
  }
  return btoa(binary)
}

/** Bounded BUD-01/02 transport. NCC supplies the scoped network request bridge. */
export function createBlossomMediaTransport(options) {
  const fetcher = options.fetch ?? globalThis.fetch
  const allow = options.allowDestination ?? defaultDestination
  function destinationFor(value) {
    const parsed = new URL(value)
    if (!['http:', 'https:'].includes(parsed.protocol) || !parsed.hostname || parsed.username || parsed.password || parsed.href.includes('#') || !allow(new URL(parsed.href))) {
      throw new Error('Media destination contact denied')
    }
    return parsed
  }

  async function request(url, signal, maxBytes, init = {}) {
    if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0) throw new Error('Invalid media byte limit')
    destinationFor(url)
    signal.throwIfAborted()
    const response = await fetcher(url, {
      ...init,
      signal,
      redirect: 'error',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      cache: 'no-store'
    })
    if (!response.ok || response.redirected || !response.body) {
      void response.body?.cancel().catch(() => undefined)
      throw new Error('Media HTTP request failed')
    }
    const reader = response.body.getReader()
    try {
      const length = response.headers.get('content-length')
      if (length !== null && (!/^\d+$/.test(length) || Number(length) > maxBytes)) throw new Error('Media response exceeds byte limit')
      let size = 0
      let bytes = new Uint8Array(Math.min(maxBytes, 65536))
      for (;;) {
        signal.throwIfAborted()
        const { done, value } = await reader.read()
        signal.throwIfAborted()
        if (done) break
        if (value.length > maxBytes - size) throw new Error('Media response exceeds byte limit')
        if (size + value.length > bytes.length) {
          const grown = new Uint8Array(Math.min(maxBytes, Math.max(size + value.length, bytes.length * 2)))
          grown.set(bytes.subarray(0, size))
          bytes = grown
        }
        bytes.set(value, size)
        size += value.length
      }
      return bytes.slice(0, size)
    } finally {
      void reader.cancel().catch(() => undefined)
      reader.releaseLock()
    }
  }

  return {
    async fetch({ url, signal, maxBytes }) {
      return request(url, signal, maxBytes)
    },
    async upload({ baseUrl, data, ciphertextSha256, signal, maxBytes }) {
      if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0 || data.byteLength > maxBytes) throw new Error('Media upload exceeds byte limit')
      signal.throwIfAborted()
      const endpoint = destinationFor(baseUrl)
      if (endpoint.href.includes('?') || endpoint.href.includes('#')) throw new Error('Invalid Blossom upload endpoint')
      const url = baseUrl.replace(/\/+$/, '') + '/upload'
      const destination = destinationFor(url)
      const uploadData = data.slice()
      const hash = bytesToHex(sha256(uploadData))
      if (ciphertextSha256.toLowerCase() !== hash) throw new Error('Media upload ciphertext hash mismatch')

      const now = Math.floor(Date.now() / 1000)
      const event = await options.signer.signEvent({
        kind: 24242,
        content: 'Upload encrypted media',
        created_at: now,
        tags: [['t', 'upload'], ['x', hash], ['expiration', String(now + 600)], ['server', destination.hostname]]
      })
      const result = await request(url, signal, 16 * 1024, {
        method: 'PUT',
        headers: {
          'content-type': 'application/octet-stream',
          'x-sha-256': hash,
          authorization: `Nostr ${encodeBase64(new TextEncoder().encode(JSON.stringify(event)))}`
        },
        body: uploadData
      })
      const descriptor = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(result))
      if (!descriptor || typeof descriptor !== 'object' || Array.isArray(descriptor)) throw new Error('Invalid Blossom upload descriptor')
      if ('sha256' in descriptor && (typeof descriptor.sha256 !== 'string' || descriptor.sha256.toLowerCase() !== hash)) throw new Error('Blossom upload descriptor hash mismatch')
      const value = 'url' in descriptor ? descriptor.url : undefined
      if (value === undefined || value === '') return baseUrl.replace(/\/+$/, '') + '/' + hash
      if (typeof value !== 'string' || !URL.canParse(value)) throw new Error('Invalid Blossom upload descriptor URL')
      const locator = new URL(value)
      if (!['http:', 'https:'].includes(locator.protocol)) throw new Error('Invalid Blossom upload descriptor URL')
      const encodedHash = locator.pathname.match(/(?<![a-fA-F0-9])[a-fA-F0-9]{64}(?![a-fA-F0-9])/g)?.at(-1)
      if (encodedHash && encodedHash.toLowerCase() !== hash) throw new Error('Blossom upload descriptor URL hash mismatch')
      return value
    }
  }
}
