import assert from 'node:assert/strict'
import test from 'node:test'
import { anyRelayAccepted, publishToRelays } from '../relay-wait.js'

function fakeTimers() {
  const originalSetTimeout = globalThis.setTimeout
  const originalClearTimeout = globalThis.clearTimeout
  let clock = 0
  let nextId = 0
  const jobs = new Map()
  globalThis.setTimeout = (callback, delay = 0) => {
    const id = ++nextId
    jobs.set(id, { at: clock + Number(delay), callback })
    return id
  }
  globalThis.clearTimeout = id => jobs.delete(id)
  return {
    advance(ms) {
      const target = clock + ms
      while (true) {
        const next = [...jobs.entries()].filter(([, job]) => job.at <= target).sort((a, b) => a[1].at - b[1].at)[0]
        if (!next) break
        const [id, job] = next
        jobs.delete(id)
        clock = job.at
        job.callback()
      }
      clock = target
    },
    restore() {
      globalThis.setTimeout = originalSetTimeout
      globalThis.clearTimeout = originalClearTimeout
    }
  }
}

const flush = async () => { await Promise.resolve(); await Promise.resolve() }

test('relay acceptance requires a boolean true response', () => {
  assert.equal(anyRelayAccepted({ 'wss://relay.example': { ok: true } }), true)
  assert.equal(anyRelayAccepted({ 'wss://relay.example': { ok: 'false' } }), false)
  assert.equal(anyRelayAccepted({ 'wss://relay.example': { ok: 1 } }), false)
  assert.equal(anyRelayAccepted(null), false)
})

test('early publication reports unanswered relays as pending and updates them when they answer', async () => {
  const timers = fakeTimers()
  try {
    const resolve = new Map()
    const publication = publishToRelays(['relay-a', 'relay-b'], relay => new Promise(done => resolve.set(relay, done)), {
      settleEarly: true,
      grace: 25
    })
    await flush()
    resolve.get('relay-a')({ from: 'relay-a', ok: true, message: 'accepted' })
    await flush()
    timers.advance(25)
    const outcomes = await publication
    assert.deepEqual(outcomes['relay-a'], { from: 'relay-a', ok: true, message: 'accepted', pending: false })
    assert.deepEqual(outcomes['relay-b'], {
      from: 'relay-b', ok: null, pending: true,
      message: 'No reply yet; publication is still in progress.'
    })

    resolve.get('relay-b')({ from: 'relay-b', ok: true, message: 'accepted later' })
    await flush()
    assert.deepEqual(outcomes['relay-b'], { from: 'relay-b', ok: true, message: 'accepted later', pending: false })
  } finally {
    timers.restore()
  }
})

test('ordinary publication waits for every relay and records rejected outcomes', async () => {
  const resolve = new Map()
  const publication = publishToRelays(['relay-a', 'relay-b'], relay => new Promise(done => resolve.set(relay, done)))
  await flush()
  resolve.get('relay-a')({ from: 'relay-a', ok: true, message: 'accepted' })
  await flush()
  let completed = false
  void publication.then(() => { completed = true })
  await flush()
  assert.equal(completed, false)

  resolve.get('relay-b')({ from: 'relay-b', ok: false, message: 'blocked' })
  assert.deepEqual(await publication, {
    'relay-a': { from: 'relay-a', ok: true, message: 'accepted', pending: false },
    'relay-b': { from: 'relay-b', ok: false, message: 'blocked', pending: false }
  })
})
