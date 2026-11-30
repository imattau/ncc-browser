import assert from 'node:assert/strict'
import { test } from 'node:test'
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex } from '@noble/hashes/utils.js'
import { createBlossomMediaTransport } from '../blossom-media-transport.js'

const signal = new AbortController().signal

test('fetches bounded media with redirects, credentials, referrers, and caching disabled', async () => {
  const expected = Uint8Array.of(1, 2, 3, 4)
  let request
  const transport = createBlossomMediaTransport({ fetch: async (...args) => { request = args; return new Response(expected) } })
  assert.deepEqual(await transport.fetch({ url: 'https://media.example/blob', signal, maxBytes: 8 }), expected)
  assert.equal(request[1].redirect, 'error')
  assert.equal(request[1].credentials, 'omit')
  assert.equal(request[1].referrerPolicy, 'no-referrer')
  assert.equal(request[1].cache, 'no-store')
  await assert.rejects(transport.fetch({ url: 'http://127.0.0.1/blob', signal, maxBytes: 8 }), /contact denied/)
})

test('uploads signed BUD-01 authorization and validates the descriptor', async () => {
  const data = Uint8Array.of(10, 20, 30)
  const hash = bytesToHex(sha256(data))
  const signedEvent = { id: 'event-id', pubkey: 'pubkey', kind: 24242 }
  let signed
  let request
  const transport = createBlossomMediaTransport({
    signer: { signEvent: async event => { signed = event; return signedEvent } },
    fetch: async (...args) => {
      request = args
      return new Response(JSON.stringify({ url: `https://media.example/${hash}`, sha256: hash }))
    }
  })
  assert.equal(await transport.upload({ baseUrl: 'https://media.example/', data, ciphertextSha256: hash, signal, maxBytes: 64 }), `https://media.example/${hash}`)
  assert.equal(signed.kind, 24242)
  assert.deepEqual(signed.tags[0], ['t', 'upload'])
  assert.deepEqual(signed.tags[1], ['x', hash])
  assert.deepEqual(signed.tags[3], ['server', 'media.example'])
  assert.equal(signed.tags[2][0], 'expiration')
  assert.equal(Number(signed.tags[2][1]), signed.created_at + 600)
  assert.equal(request[0], 'https://media.example/upload')
  assert.equal(request[1].method, 'PUT')
  assert.equal(request[1].headers['x-sha-256'], hash)
  const authorization = request[1].headers.authorization.slice('Nostr '.length)
  assert.deepEqual(JSON.parse(Buffer.from(authorization, 'base64').toString()), signedEvent)
})

test('rejects unsafe endpoints, oversized uploads, and bad hashes before signing', async () => {
  let signCount = 0
  const transport = createBlossomMediaTransport({ signer: { signEvent: async () => { signCount++; return {} } }, fetch: async () => new Response('{}') })
  const data = Uint8Array.of(1, 2, 3)
  const hash = bytesToHex(sha256(data))
  await assert.rejects(transport.upload({ baseUrl: 'https://127.0.0.1', data, ciphertextSha256: hash, signal, maxBytes: 8 }), /contact denied/)
  await assert.rejects(transport.upload({ baseUrl: 'https://media.example', data, ciphertextSha256: hash, signal, maxBytes: 2 }), /byte limit/)
  await assert.rejects(transport.upload({ baseUrl: 'https://media.example', data, ciphertextSha256: '00'.repeat(32), signal, maxBytes: 8 }), /hash mismatch/)
  assert.equal(signCount, 0)
})

test('rejects overlong streamed responses even without content-length', async () => {
  const transport = createBlossomMediaTransport({ fetch: async () => new Response(new Uint8Array(9)) })
  await assert.rejects(transport.fetch({ url: 'https://media.example/blob', signal, maxBytes: 8 }), /exceeds byte limit/)
})
