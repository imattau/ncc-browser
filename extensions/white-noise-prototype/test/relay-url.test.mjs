import assert from 'node:assert/strict'
import test from 'node:test'
import { normalizeRelayUrl } from '../relay-url.js'

test('accepts secure user-selected relays across hosts, ports, and paths', () => {
  assert.equal(normalizeRelayUrl('wss://nostr-01.yakihonne.com'), 'wss://nostr-01.yakihonne.com')
  assert.equal(normalizeRelayUrl('wss://relay.custom.example:8443/nostr'), 'wss://relay.custom.example:8443/nostr')
})

test('rejects insecure URLs, malformed addresses, credentials, and fragments', () => {
  for (const value of [
    'ws://relay.example',
    'https://relay.example',
    'not a relay url',
    'wss://user:secret@relay.example',
    'wss://relay.example/#fragment'
  ]) assert.throws(() => normalizeRelayUrl(value))
})
