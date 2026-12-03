import assert from 'node:assert/strict'
import test from 'node:test'
import { createAccountInboxRelayPublisher, createInboxRelayRetry } from '../inbox-relay-retry.js'

function fakeTimers() {
  const queue = []
  return {
    schedule(fn, delay) { const item = { fn, delay, cancelled: false }; queue.push(item); return item },
    unschedule(item) { item.cancelled = true },
    async next() { const item = queue.shift(); assert.ok(item); if (!item.cancelled) await item.fn(); return item },
    queue
  }
}

test('Inbox retry backs off, caps delay and stops after bounded attempts', async () => {
  const clock = fakeTimers()
  const delays = []
  let attempts = 0
  let exhausted = 0
  const retry = createInboxRelayRetry({
    publish: async () => { attempts++; throw Error('offline') }, isCurrent: () => true,
    onReady() {}, onFailure() {}, onExhausted() { exhausted++ },
    schedule: (fn, ms) => { delays.push(ms); return clock.schedule(fn, ms) }, unschedule: clock.unschedule,
    initialDelayMs: 10, maxDelayMs: 25, maxAttempts: 5
  })
  retry.start({})
  for (let i = 0; i < 5; i++) await clock.next()
  assert.equal(attempts, 5)
  assert.equal(exhausted, 1)
  assert.deepEqual(delays, [10, 10, 20, 25, 25])
  assert.equal(clock.queue.length, 0)
})

test('Inbox retry fences a result after cancellation', async () => {
  const clock = fakeTimers()
  let resolvePublish
  let ready = 0
  const retry = createInboxRelayRetry({
    publish: () => new Promise(resolve => { resolvePublish = resolve }), isCurrent: () => true,
    onReady() { ready++ }, onFailure() {}, onExhausted() {}, schedule: clock.schedule, unschedule: clock.unschedule, initialDelayMs: 1
  })
  retry.start({})
  const running = clock.next()
  await Promise.resolve()
  retry.cancel()
  resolvePublish()
  await running
  assert.equal(ready, 0)
})

test('Inbox declaration publication is single-flight per account', async () => {
  const publishOnce = createAccountInboxRelayPublisher()
  let release
  let calls = 0
  const operations = { republishAccountInboxRelays() { calls++; return new Promise(resolve => { release = resolve }) } }
  const account = {}
  const first = publishOnce(account, operations)
  const second = publishOnce(account, operations)
  await Promise.resolve()
  assert.equal(calls, 1)
  release('ok')
  assert.equal(await first, 'ok')
  assert.equal(await second, 'ok')
})
