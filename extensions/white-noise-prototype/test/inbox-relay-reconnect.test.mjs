import assert from 'node:assert/strict'
import test from 'node:test'
import { canReconnectInboxRelays, shouldOfferInboxRelayReconnect, summarizeInboxRelayReconnect } from '../inbox-relay-reconnect.js'

test('relay reconnect availability follows the current connected account state', () => {
  const ready = { accountRef: 'account', operations: {}, session: {}, connectionAttempt: false }
  assert.equal(canReconnectInboxRelays(ready), true)
  assert.equal(canReconnectInboxRelays({ ...ready, accountRef: null }), false)
  assert.equal(canReconnectInboxRelays({ ...ready, operations: null }), false)
  assert.equal(canReconnectInboxRelays({ ...ready, session: null }), false)
  assert.equal(canReconnectInboxRelays({ ...ready, connectionAttempt: true }), false)
})

test('relay reconnect summary counts non-connected fulfilled responses as unavailable', () => {
  assert.equal(summarizeInboxRelayReconnect([
    { status: 'fulfilled', value: { status: 'Connected' } },
    { status: 'fulfilled', value: { status: 'Offline' } },
    { status: 'rejected', reason: Error('socket unavailable') }
  ]), '1 of 3 unavailable inbox relays connected after retry; 1 remain unavailable and 1 reconnect request failed. Check invitation inbox relays again for a fresh status.')
})

test('relay reconnect is offered for either Rust-offline or host-query-unanswered inbox relays', () => {
  assert.equal(shouldOfferInboxRelayReconnect({
    rows: [{ roles: ['Inbox'], liveness: 'Online' }],
    relayReport: { unanswered: 1 }
  }), true)
  assert.equal(shouldOfferInboxRelayReconnect({
    rows: [{ roles: ['Inbox'], liveness: 'Offline' }],
    relayReport: { unanswered: 0 }
  }), true)
  assert.equal(shouldOfferInboxRelayReconnect({
    rows: [{ roles: ['Inbox'], liveness: 'Online' }],
    relayReport: { unanswered: 0 }
  }), false)
  assert.equal(shouldOfferInboxRelayReconnect({
    rows: [{ roles: ['Messaging'], liveness: 'Offline' }],
    relayReport: null
  }), false)
})

test('relay reconnect summary reports full success without false failures', () => {
  assert.equal(summarizeInboxRelayReconnect([
    { status: 'fulfilled', value: { status: 'Connected' } },
    { status: 'fulfilled', value: { status: 'Connected' } }
  ]), '2 of 2 unavailable inbox relays connected after retry; 0 remain unavailable and 0 reconnect requests failed. Check invitation inbox relays again for a fresh status.')
})
