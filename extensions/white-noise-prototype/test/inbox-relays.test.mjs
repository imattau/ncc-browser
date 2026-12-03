import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  createInboxRelayListEvent as createReference,
  getInboxRelays as getReference
} from '@internet-privacy/marmot-ts/core'
import { createInboxRelayListEvent, getInboxRelays } from '../inbox-relays.js'
import { inboxRelayRepublishSuccessMessage } from '../mobile-account-settings.js'

test('relay declaration success copy does not imply every relay acknowledged it', () => {
  const message = inboxRelayRepublishSuccessMessage()
  assert.match(message, /at least one relay acknowledged/i)
  assert.doesNotMatch(message, /republished .* to .*relay/i)
})

test('creates a compatible inbox relay-list event with normalized valid relays', () => {
  const options = { pubkey: '11'.repeat(32), relays: ['wss://relay.example', 'ws://localhost:8080/path', 'https://not-a-relay.example', 'wss://relay.example'] }
  const start = Math.floor(Date.now() / 1000)
  const event = createInboxRelayListEvent(options)
  const reference = createReference(options)
  assert.equal(event.kind, reference.kind)
  assert.equal(event.pubkey, reference.pubkey)
  assert.equal(event.content, reference.content)
  assert.ok(event.created_at >= start && event.created_at <= Math.floor(Date.now() / 1000))
  assert.deepEqual(event.tags, reference.tags)
})

test('reads normalized inbox relays in event order and ignores invalid tags', () => {
  const event = {
    kind: 10050,
    tags: [
      ['relay', 'wss://relay.example'],
      ['relay', 'https://not-a-relay.example'],
      ['p', '22'.repeat(32)],
      ['relay', 'ws://localhost:8080/path'],
      ['relay', '']
    ]
  }
  assert.deepEqual(getInboxRelays(event), getReference(event))
})
