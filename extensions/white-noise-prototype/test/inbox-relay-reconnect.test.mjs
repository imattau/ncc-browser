import assert from 'node:assert/strict'
import test from 'node:test'
import { canReconnectInboxRelays, isCurrentInboxRelayOperation, loadInboxRelayCheck, selectUnavailableInboxRelays, shouldOfferInboxRelayReconnect, summarizeInboxRelayReconnect } from '../inbox-relay-reconnect.js'

test('optional invite and declaration reads do not hide the relay-health result', async () => {
  const health = { rows: [{ url: 'wss://inbox.example', roles: ['Inbox'] }] }
  const result = await loadInboxRelayCheck({
    getHealth: async () => health,
    getOverview: () => { throw new Error('overview unavailable') },
    getInboxRelays: async () => ['wss://inbox.example']
  })

  assert.equal(result.health, health)
  assert.equal(result.overviewAvailable, false)
  assert.equal(result.overview, null)
  assert.equal(result.persistedInboxRelaysAvailable, true)
  assert.deepEqual(result.persistedInboxRelays, ['wss://inbox.example'])

  const noDeclaration = await loadInboxRelayCheck({
    getHealth: async () => health,
    getOverview: async () => ({ chats: [] }),
    getInboxRelays: () => { throw new Error('declaration unavailable') }
  })
  assert.equal(noDeclaration.health, health)
  assert.equal(noDeclaration.overviewAvailable, true)
  assert.equal(noDeclaration.persistedInboxRelaysAvailable, false)
  assert.equal(noDeclaration.persistedInboxRelays, null)
})

test('relay-health failure still fails the Inbox check', async () => {
  await assert.rejects(loadInboxRelayCheck({
    getHealth: async () => { throw new Error('relay health unavailable') },
    getOverview: async () => ({}),
    getInboxRelays: async () => []
  }), /relay health unavailable/)
})

test('a stalled optional Inbox read times out without holding relay health', async () => {
  const health = { rows: [{ url: 'wss://inbox.example', roles: ['Inbox'] }] }
  const result = await loadInboxRelayCheck({
    getHealth: async () => health,
    getOverview: () => new Promise(() => {}),
    getInboxRelays: async () => ['wss://inbox.example'],
    optionalReadTimeoutMs: 10
  })

  assert.equal(result.health, health)
  assert.equal(result.overviewAvailable, false)
  assert.equal(result.persistedInboxRelaysAvailable, true)
})

test('a stalled required relay-health read reports a retryable timeout', async () => {
  await assert.rejects(loadInboxRelayCheck({
    getHealth: () => new Promise(() => {}),
    getOverview: async () => ({}),
    getInboxRelays: async () => [],
    healthTimeoutMs: 10
  }), /Inbox relay health check timed out/)
})

test('relay mutation result is fenced to the exact account session and operations facade', () => {
  const accountRef = { id: 'account' }
  const operations = { reconnectAccountRelay() {} }
  const session = { id: 'session' }
  const current = {
    accountRef,
    operations,
    session,
    currentAccountRef: accountRef,
    currentOperations: operations,
    currentSession: session
  }

  assert.equal(isCurrentInboxRelayOperation(current), true)
  assert.equal(isCurrentInboxRelayOperation({ ...current, currentOperations: {} }), false)
  assert.equal(isCurrentInboxRelayOperation({ ...current, currentAccountRef: {} }), false)
  assert.equal(isCurrentInboxRelayOperation({ ...current, currentSession: {} }), false)
  assert.equal(isCurrentInboxRelayOperation({ ...current, session: null }), false)
})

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
    rows: [{ url: 'wss://online.example', roles: ['Inbox'], liveness: 'Online' }],
    relayReport: { unanswered: 1, unansweredRelays: ['wss://online.example'] }
  }), true)
  assert.equal(shouldOfferInboxRelayReconnect({
    rows: [{ url: 'wss://offline.example', roles: ['Inbox'], liveness: 'Offline' }],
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
  assert.equal(shouldOfferInboxRelayReconnect({
    rows: [{ roles: ['Inbox'], url: 'wss://inbox.example', liveness: 'Online' }],
    relayReport: { unanswered: 1 }
  }), false)
})

test('reconnect targets include unanswered host relays even when Rust liveness says Online', () => {
  const rows = [
    { url: 'wss://online.example', roles: ['Inbox'], liveness: 'Online' },
    { url: 'wss://offline.example', roles: ['Inbox'], liveness: 'Offline' },
    { url: 'wss://read.example', roles: ['Messaging'], liveness: 'Offline' }
  ]
  assert.deepEqual(selectUnavailableInboxRelays(rows, {
    unansweredRelays: ['wss://online.example']
  }), rows.slice(0, 2))
  assert.deepEqual(selectUnavailableInboxRelays(rows, null), [rows[1]])
})

test('relay reconnect summary reports full success without false failures', () => {
  assert.equal(summarizeInboxRelayReconnect([
    { status: 'fulfilled', value: { status: 'Connected' } },
    { status: 'fulfilled', value: { status: 'Connected' } }
  ]), '2 of 2 unavailable inbox relays connected after retry; 0 remain unavailable and 0 reconnect requests failed. Check invitation inbox relays again for a fresh status.')
})
