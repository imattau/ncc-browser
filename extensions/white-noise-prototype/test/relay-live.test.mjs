import assert from 'node:assert/strict'
import test from 'node:test'
import { createLiveRelays, resumeFilters } from '../relay-live.js'

class FakeSocket {
  readyState = 0
  sent = []
  closeCount = 0

  send(frame) {
    this.sent.push(JSON.parse(frame))
  }

  close() {
    this.readyState = 3
    this.closeCount += 1
  }

  open() {
    this.readyState = 1
    this.onopen?.()
  }

  receive(frame) {
    this.onmessage?.({ data: JSON.stringify(frame) })
  }

  remoteClose() {
    this.readyState = 3
    this.onclose?.()
  }
}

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

test('resume filters rewind ordinary events by one hour and gift wraps by three days', () => {
  const aliveAt = 1_700_000_000_000
  assert.deepEqual(resumeFilters([
    { kinds: [445], since: 1 },
    { kinds: [1059], since: 1 },
    { authors: ['pubkey'] }
  ], aliveAt), [
    { kinds: [445], since: 1_699_996_400 },
    { kinds: [1059], since: 1_699_740_800 },
    { authors: ['pubkey'], since: 1_699_740_800 }
  ])
  const filters = [{ kinds: [445] }]
  assert.equal(resumeFilters(filters, null), filters)
})

test('reconnects a dropped relay subscription and resumes from its last live time', () => {
  const timers = fakeTimers()
  try {
    let now = 1_700_000_000_000
    const sockets = []
    const errors = []
    const live = createLiveRelays({
      createSocket: url => {
        assert.equal(url, 'wss://relay.example')
        const socket = new FakeSocket()
        sockets.push(socket)
        return socket
      },
      now: () => now
    })
    const filters = [{ kinds: [445], since: 1 }, { kinds: [1059], since: 1 }]
    const unsubscribe = live.subscribe(['wss://relay.example'], filters, { error: error => errors.push(error.message) })

    sockets[0].open()
    const firstRequest = sockets[0].sent.find(frame => frame[0] === 'REQ')
    assert.deepEqual(firstRequest.slice(2), filters)
    sockets[0].receive(['EOSE', firstRequest[1]])

    now += 120_000
    sockets[0].remoteClose()
    assert.equal(live.connections, 0)
    assert.equal(errors.length, 1)
    timers.advance(1000)

    assert.equal(sockets.length, 2)
    sockets[1].open()
    const resumed = sockets[1].sent.find(frame => frame[0] === 'REQ')
    assert.deepEqual(resumed.slice(2), [
      { kinds: [445], since: 1_699_996_400 },
      { kinds: [1059], since: 1_699_740_800 }
    ])
    unsubscribe()
    assert.equal(live.connections, 0)
  } finally {
    timers.restore()
  }
})

test('backs off repeated relay failures and recovers the subscription when available', () => {
  const timers = fakeTimers()
  try {
    const sockets = []
    const errors = []
    const live = createLiveRelays({
      createSocket: () => {
        const socket = new FakeSocket()
        sockets.push(socket)
        return socket
      }
    })
    const unsubscribe = live.subscribe(['wss://relay.example'], [{ kinds: [445] }], {
      error: error => errors.push(error.message)
    })

    sockets[0].remoteClose()
    assert.equal(errors.length, 1)
    timers.advance(999)
    assert.equal(sockets.length, 1)
    timers.advance(1)
    assert.equal(sockets.length, 2)

    sockets[1].remoteClose()
    assert.equal(errors.length, 2)
    timers.advance(1999)
    assert.equal(sockets.length, 2)
    timers.advance(1)
    assert.equal(sockets.length, 3)

    sockets[2].open()
    const request = sockets[2].sent.find(frame => frame[0] === 'REQ')
    assert.ok(request)
    sockets[2].receive(['EOSE', request[1]])
    assert.equal(live.connections, 1)
    unsubscribe()
    assert.equal(live.connections, 0)
  } finally {
    timers.restore()
  }
})

test('ignores queued callbacks from a socket replaced by reconnect', () => {
  const sockets = []
  const events = []
  const errors = []
  const live = createLiveRelays({
    createSocket: () => {
      const socket = new FakeSocket()
      sockets.push(socket)
      return socket
    },
    signAuth: async () => { throw new Error('not used') }
  })
  const unsubscribe = live.subscribe(['wss://relay.example'], [{ kinds: [445] }], {
    next: event => events.push(event),
    error: error => errors.push(error.message)
  })

  sockets[0].open()
  const request = sockets[0].sent.find(frame => frame[0] === 'REQ')
  sockets[0].receive(['EOSE', request[1]])
  const lateMessage = sockets[0].onmessage
  const lateError = sockets[0].onerror
  const lateClose = sockets[0].onclose

  live.reconnect()
  assert.equal(sockets.length, 2)
  lateMessage({ data: JSON.stringify(['EVENT', request[1], { id: 'stale-event' }]) })
  lateError()
  lateClose()

  assert.equal(live.connections, 1)
  assert.deepEqual(events, [])
  assert.deepEqual(errors, [])
  sockets[1].open()
  assert.equal(sockets[1].sent.filter(frame => frame[0] === 'REQ').length, 1)
  unsubscribe()
})

test('answers NIP-42 challenges with the signed AUTH event and resumes subscriptions', async () => {
  const socket = new FakeSocket()
  const signed = { id: 'auth-event', kind: 22242, tags: [['challenge', 'challenge-1']] }
  const signedChallenges = []
  const live = createLiveRelays({
    createSocket: () => socket,
    signAuth: async (url, challenge) => {
      signedChallenges.push([url, challenge])
      return signed
    }
  })
  const unsubscribe = live.subscribe(['wss://relay.example'], [{ kinds: [445] }], {})
  socket.open()
  const request = socket.sent.find(frame => frame[0] === 'REQ')
  socket.receive(['AUTH', 'challenge-1'])
  await Promise.resolve()

  assert.deepEqual(signedChallenges, [['wss://relay.example', 'challenge-1']])
  assert.deepEqual(socket.sent.find(frame => frame[0] === 'AUTH'), ['AUTH', signed])
  socket.receive(['OK', 'auth-event', true, 'authenticated'])
  assert.equal(socket.sent.filter(frame => frame[0] === 'REQ' && frame[1] === request[1]).length, 2)
  unsubscribe()
})
