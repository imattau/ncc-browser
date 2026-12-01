import assert from 'node:assert/strict'
import test from 'node:test'
import { createRelayRequester } from '../relay-request.js'

test('an already-aborted query does not call the NCC relay API', async () => {
  let requestCount = 0
  const controller = new AbortController()
  controller.abort()
  const request = createRelayRequester({ requestEvents: async () => { requestCount += 1; return [] } })

  await assert.rejects(request('wss://relay.example', [], () => {}, controller.signal), /request cancelled/)
  assert.equal(requestCount, 0)
})

test('routes one relay query through NCC and deduplicates the returned events', async () => {
  const events = [{ id: 'a', kind: 10063 }, { id: 'a', kind: 10063 }, { id: 'b', kind: 30443 }]
  const calls = []
  const callbacks = []
  const filters = [{ kinds: [10063, 30443], authors: ['ab'.repeat(32)] }]
  const request = createRelayRequester({
    requestEvents: async (...args) => { calls.push(args); return events }
  })

  assert.deepEqual(await request('wss://relay.example/', filters, event => callbacks.push(event)), [events[0], events[2]])
  assert.deepEqual(calls, [[['wss://relay.example/'], filters]])
  assert.deepEqual(callbacks, [events[0], events[2]])
})

test('an in-flight result is ignored after the fanout cancels it', async () => {
  let resolveRequest
  const request = createRelayRequester({
    requestEvents: () => new Promise(resolve => { resolveRequest = resolve })
  })
  const controller = new AbortController()
  const callbacks = []
  const pending = request('wss://relay.example', [], event => callbacks.push(event), controller.signal)
  controller.abort()
  resolveRequest([{ id: 'late-event' }])

  await assert.rejects(pending, /request cancelled/)
  assert.deepEqual(callbacks, [])
})

test('surfaces relay host failures to the fanout', async () => {
  const request = createRelayRequester({ requestEvents: async () => { throw new Error('host relay pool failed') } })
  await assert.rejects(request('wss://relay.example', []), /host relay pool failed/)
})
