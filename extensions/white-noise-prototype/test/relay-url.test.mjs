import assert from 'node:assert/strict'
import test from 'node:test'
import { normalizeRelayUrl } from '../relay-url.js'

test('accepts secure relay URLs on arbitrary hosts, ports, paths, and queries', () => {
  assert.equal(
    normalizeRelayUrl('wss://nostr-01.yakihonne.com:9443/custom/path?region=one'),
    'wss://nostr-01.yakihonne.com:9443/custom/path?region=one'
  )
})

test('normalizes host casing and removes the root slash', () => {
  assert.equal(normalizeRelayUrl('wss://NOS.LOL/'), 'wss://nos.lol')
})

test('rejects insecure URLs, credentials, and fragments', () => {
  for (const url of ['ws://relay.example', 'https://relay.example', 'wss://user@relay.example', 'wss://relay.example/#fragment']) {
    assert.throws(() => normalizeRelayUrl(url))
  }
})
