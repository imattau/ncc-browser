import test from 'node:test'
import assert from 'node:assert/strict'
import { createMarmotAppSession } from '../marmot-app-session.js'

test('an active MarmotApp account selects the Rust runtime without a compatibility client', () => {
  const session = createMarmotAppSession('nostr-pubkey', 'account-ref', 'marmot-identity')
  assert.equal(session.backend, 'marmot-app')
  assert.equal(session.pubkey, 'nostr-pubkey')
  assert.equal(session.marmotIdentity, 'marmot-identity')
  assert.equal(session.client, null)
  assert.equal(session.live, null)
})

test('an absent MarmotApp account leaves the compatibility runtime available', () => {
  assert.equal(createMarmotAppSession('nostr-pubkey', null), null)
  assert.equal(createMarmotAppSession('nostr-pubkey', '   '), null)
})
