import assert from 'node:assert/strict'
import test from 'node:test'
import { drainQueuedWasmOutbound, publishWasmApplicationMessage } from '../wasm-outbox-recovery.js'

test('reconnect drain advances active groups and publishes their regenerated messages', async () => {
  const groups = [
    { id: [1, 2] },
    { id: [3], removed: true },
    { id: [4], unrecoverable: true },
    { id: [5], disbanded: true },
    { id: [6] }
  ]
  const advanced = []
  const published = []
  const engine = {
    async list_groups_json() { return JSON.stringify(groups) },
    async advance_convergence_json(id) {
      advanced.push(JSON.parse(id))
      return JSON.stringify([{ ApplicationMessage: { group: JSON.parse(id), sequence: 1 } }])
    }
  }

  await drainQueuedWasmOutbound(engine, async result => published.push(result))

  assert.deepEqual(advanced, [[1, 2], [6]])
  assert.deepEqual(published, [
    { ApplicationMessage: { group: [1, 2], sequence: 1 } },
    { ApplicationMessage: { group: [6], sequence: 1 } }
  ])
})

test('reconnect drain stops before touching later groups after the session is disposed', async () => {
  let active = true
  const advanced = []
  const engine = {
    async list_groups_json() { return JSON.stringify([{ id: [1] }, { id: [2] }]) },
    async advance_convergence_json(id) {
      advanced.push(JSON.parse(id))
      active = false
      return '[]'
    }
  }

  await drainQueuedWasmOutbound(engine, async () => {}, () => active)
  assert.deepEqual(advanced, [[1]])
})

test('partial relay acceptance confirms the regenerated durable application intent', async () => {
  const calls = []
  const event = { id: 'nostr-event' }
  const result = await publishWasmApplicationMessage({
    async regenerated_queued_intent_for_message_json(messageId) {
      calls.push(['lookup', JSON.parse(messageId)])
      return JSON.stringify([[1, 2], 'intent-id'])
    },
    async confirm_queued_outbound_intent_json(intentId) { calls.push(['confirm', JSON.parse(intentId)]) },
    async retry_queued_outbound_intent_json(...args) { calls.push(['retry', ...args]) }
  }, 'rumor-id', 'app-event-id', event, async published => {
    assert.equal(published, event)
    return {
      'wss://relay-one.example': { ok: true },
      'wss://relay-two.example': { ok: false }
    }
  })

  assert.equal(result.accepted, true)
  assert.deepEqual(result.queuedDelivery, { appEventId: 'app-event-id', accepted: true })
  assert.deepEqual(calls, [['lookup', 'rumor-id'], ['confirm', 'intent-id']])
})

test('total relay failure re-arms the durable application intent for reconnect', async () => {
  const calls = []
  const result = await publishWasmApplicationMessage({
    async regenerated_queued_intent_for_message_json() { return JSON.stringify([[3, 4], 'intent-id']) },
    async confirm_queued_outbound_intent_json(intentId) { calls.push(['confirm', JSON.parse(intentId)]) },
    async retry_queued_outbound_intent_json(groupId, intentId) {
      calls.push(['retry', JSON.parse(groupId), JSON.parse(intentId)])
    }
  }, 'rumor-id', 'app-event-id', { id: 'nostr-event' }, async () => ({
    'wss://relay-one.example': { ok: false },
    'wss://relay-two.example': { ok: false }
  }))

  assert.equal(result.accepted, false)
  assert.deepEqual(result.queuedDelivery, { appEventId: 'app-event-id', accepted: false })
  assert.deepEqual(calls, [['retry', [3, 4], 'intent-id']])
})

test('malformed truthy relay results do not confirm a durable application intent', async () => {
  const calls = []
  const result = await publishWasmApplicationMessage({
    async regenerated_queued_intent_for_message_json() { return JSON.stringify([[5, 6], 'intent-id']) },
    async confirm_queued_outbound_intent_json(intentId) { calls.push(['confirm', JSON.parse(intentId)]) },
    async retry_queued_outbound_intent_json(groupId, intentId) {
      calls.push(['retry', JSON.parse(groupId), JSON.parse(intentId)])
    }
  }, 'rumor-id', 'app-event-id', { id: 'nostr-event' }, async () => ({
    'wss://relay-one.example': { ok: 'false' },
    'wss://relay-two.example': { ok: 1 }
  }))

  assert.equal(result.accepted, false)
  assert.deepEqual(result.queuedDelivery, { appEventId: 'app-event-id', accepted: false })
  assert.deepEqual(calls, [['retry', [5, 6], 'intent-id']])
})
