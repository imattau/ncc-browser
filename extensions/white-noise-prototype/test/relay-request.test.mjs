import assert from 'node:assert/strict'
import test from 'node:test'
import { createRelayRequester } from '../relay-request.js'

class FakeSocket {
  readyState = 0
  sent = []
  closeCount = 0

  send(raw) {
    this.sent.push(JSON.parse(raw))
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

test('an already-aborted query does not open a relay socket', async () => {
  let socketCount = 0
  const controller = new AbortController()
  controller.abort()
  const request = createRelayRequester({
    createSocket: () => { socketCount += 1; return new FakeSocket() },
    signAuth: async () => ({ id: 'auth-event' })
  })

  await assert.rejects(request('wss://relay.example', [], () => {}, controller.signal), /request cancelled/)
  assert.equal(socketCount, 0)
})

test('a query answers NIP-42 then delivers deduplicated results through EOSE', async () => {
  const socket = new FakeSocket()
  const signed = { id: 'auth-event', kind: 22242, tags: [['challenge', 'challenge-1']] }
  const authCalls = []
  const callbacks = []
  const request = createRelayRequester({
    createSocket: () => socket,
    signAuth: async (url, challenge) => {
      authCalls.push([url, challenge])
      return signed
    }
  })
  const result = request('wss://relay.example', [{ kinds: [10063] }], event => callbacks.push(event))

  socket.open()
  const [initialRequest] = socket.sent.filter(frame => frame[0] === 'REQ')
  socket.receive(['AUTH', 'challenge-1'])
  await Promise.resolve()
  assert.deepEqual(authCalls, [['wss://relay.example', 'challenge-1']])
  assert.deepEqual(socket.sent.find(frame => frame[0] === 'AUTH'), ['AUTH', signed])

  socket.receive(['OK', 'auth-event', true, 'authenticated'])
  const requests = socket.sent.filter(frame => frame[0] === 'REQ')
  assert.equal(requests.length, 2)
  assert.equal(requests[0][1], initialRequest[1])
  assert.equal(requests[1][1], initialRequest[1])

  const event = { id: 'event-id', kind: 10063 }
  socket.receive(['EVENT', initialRequest[1], event])
  socket.receive(['EVENT', initialRequest[1], event])
  socket.receive(['EOSE', initialRequest[1]])
  assert.deepEqual(await result, [event])
  assert.deepEqual(callbacks, [event, event])
  assert.equal(socket.sent.at(-1)[0], 'CLOSE')
  assert.equal(socket.closeCount, 1)
})

test('relay closure rejects a pending query immediately', async () => {
  const socket = new FakeSocket()
  const request = createRelayRequester({
    createSocket: () => socket,
    signAuth: async () => ({ id: 'auth-event' })
  })
  const result = request('wss://relay.example', [])
  socket.remoteClose()

  await assert.rejects(result, /Relay closed the connection/)
  assert.equal(socket.closeCount, 1)
})

test('cancellation closes an opened query once and detaches its abort handler', async () => {
  const socket = new FakeSocket()
  let abortHandler
  let removedHandler
  const signal = {
    aborted: false,
    addEventListener: (_type, handler) => { abortHandler = handler },
    removeEventListener: (_type, handler) => { removedHandler = handler }
  }
  const request = createRelayRequester({
    createSocket: () => socket,
    signAuth: async () => ({ id: 'auth-event' })
  })
  const result = request('wss://relay.example', [], () => {}, signal)

  socket.open()
  signal.aborted = true
  abortHandler()

  await assert.rejects(result, /request cancelled/)
  assert.equal(removedHandler, abortHandler)
  assert.equal(socket.sent.at(-1)[0], 'CLOSE')
  assert.equal(socket.closeCount, 1)
  abortHandler()
  assert.equal(socket.closeCount, 1)
})

test('NOTICE, CLOSED, and socket errors reject and clean up the request', async t => {
  for (const scenario of [
    { name: 'NOTICE', frame: ['NOTICE', 'relay maintenance'], expected: /Relay notice: relay maintenance/ },
    {
      name: 'CLOSED',
      frameFor: socket => ['CLOSED', socket.sent.find(frame => frame[0] === 'REQ')[1], 'restricted'],
      expected: /Relay refused request: restricted/
    },
    { name: 'socket error', error: true, expected: /Relay connection failed/ }
  ]) {
    await t.test(scenario.name, async () => {
      const socket = new FakeSocket()
      const request = createRelayRequester({
        createSocket: () => socket,
        signAuth: async () => ({ id: 'auth-event' }),
        timeout: 100
      })
      const result = request('wss://relay.example', [])
      socket.open()
      if (scenario.error) socket.onerror?.()
      else socket.receive(scenario.frameFor ? scenario.frameFor(socket) : scenario.frame)

      await assert.rejects(result, scenario.expected)
      assert.equal(socket.closeCount, 1)
    })
  }
})

test('a timeout rejects and closes a silent relay', async () => {
  const socket = new FakeSocket()
  const request = createRelayRequester({
    createSocket: () => socket,
    signAuth: async () => ({ id: 'auth-event' }),
    timeout: 5
  })

  await assert.rejects(request('wss://relay.example', []), /Relay request timed out/)
  assert.equal(socket.closeCount, 1)
})

test('failed NIP-42 signing rejects without resuming the query', async () => {
  const socket = new FakeSocket()
  const request = createRelayRequester({
    createSocket: () => socket,
    signAuth: async () => { throw new Error('signer denied') }
  })
  const result = request('wss://relay.example', [])
  socket.open()
  socket.receive(['AUTH', 'challenge-1'])

  await assert.rejects(result, /signer denied/)
  assert.equal(socket.sent.filter(frame => frame[0] === 'REQ').length, 1)
  assert.equal(socket.closeCount, 1)
})
