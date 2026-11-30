import assert from 'node:assert/strict'
import { test } from 'node:test'
import { getEventHash } from 'nostr-tools'
import { classifyInboxRumor } from '../inbox-welcome.js'

const pubkey = 'ab'.repeat(32)

function rumor(kind, tags = []) {
  const event = { pubkey, created_at: 1_764_528_000, kind, tags, content: 'sealed payload' }
  event.id = getEventHash(event)
  return event
}

test('classifies a valid kind-444 rumor and extracts Welcome routing', () => {
  assert.deepEqual(classifyInboxRumor(rumor(444, [
    ['e', 'cd'.repeat(32)],
    ['relays', 'wss://relay.example']
  ]), pubkey), {
    kind: 'welcome',
    keyPackageEventId: 'cd'.repeat(32),
    relays: ['wss://relay.example']
  })
})

test('ignores valid non-Welcome inbox rumors for MarmotApp to process', () => {
  assert.deepEqual(classifyInboxRumor(rumor(14), pubkey), {
    kind: 'unsupported',
    rumorKind: 14
  })
})

test('rejects malformed or misaddressed rumors instead of treating them as other kinds', () => {
  const invalidHash = rumor(14)
  invalidHash.content = 'tampered'
  assert.throws(() => classifyInboxRumor(invalidHash, pubkey), /invalid rumor/)
  assert.throws(() => classifyInboxRumor(rumor(14), 'ef'.repeat(32)), /invalid rumor/)
})

test('rejects kind-444 rumors without package and relay routing metadata', () => {
  assert.throws(() => classifyInboxRumor(rumor(444), pubkey), /routing metadata/)
})
