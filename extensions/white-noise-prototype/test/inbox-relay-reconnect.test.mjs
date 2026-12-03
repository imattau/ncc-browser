import assert from 'node:assert/strict'
import test from 'node:test'
import { summarizeInboxRelayReconnect } from '../inbox-relay-reconnect.js'

test('relay reconnect summary counts non-connected fulfilled responses as unavailable', () => {
  assert.equal(summarizeInboxRelayReconnect([
    { status: 'fulfilled', value: { status: 'Connected' } },
    { status: 'fulfilled', value: { status: 'Offline' } },
    { status: 'rejected', reason: Error('socket unavailable') }
  ]), '1 of 3 unavailable inbox relays connected after retry; 1 remain unavailable and 1 reconnect request failed. Check invitation inbox relays again for a fresh status.')
})

test('relay reconnect summary reports full success without false failures', () => {
  assert.equal(summarizeInboxRelayReconnect([
    { status: 'fulfilled', value: { status: 'Connected' } },
    { status: 'fulfilled', value: { status: 'Connected' } }
  ]), '2 of 2 unavailable inbox relays connected after retry; 0 remain unavailable and 0 reconnect requests failed. Check invitation inbox relays again for a fresh status.')
})
