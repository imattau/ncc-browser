import assert from 'node:assert/strict'
import { before, test } from 'node:test'

class FakeWebSocket {
  static OPEN = 1

  constructor() {
    this.readyState = FakeWebSocket.OPEN
    queueMicrotask(() => this.onopen?.())
  }

  send(frame) {
    const request = JSON.parse(frame)
    if (request[0] === 'REQ') {
      queueMicrotask(() => this.onmessage?.({ data: JSON.stringify(['EOSE', request[1]]) }))
    }
  }

  close() { this.readyState = 3 }
}

before(async () => {
  globalThis.WebSocket = FakeWebSocket
  globalThis.window = {}
  globalThis.chrome = { storage: { local: { get: async () => ({}), set: async () => {}, remove: async () => {} } } }
  globalThis.ncc = { nostr: { getPublicKey: async () => 'a'.repeat(64), publishEvent: async () => ({}) } }
  await import('./marmot-entry.js')
})

function fakeClient() {
  const sent = []
  const saved = []
  const group = {
    snapshot: { id: new Uint8Array([1]) },
    history: { saveRumor: async rumor => saved.push(rumor) }
  }
  const client = {
    keyPackages: { ensurePublished: async () => {} },
    signer: { getPublicKey: async () => 'a'.repeat(64) },
    groups: {
      create: async () => group,
      send: async (_groupId, intent) => { sent.push(intent) }
    }
  }
  return { client, sent, saved }
}

test('ordinary group creation leaves the timeline empty', async () => {
  const { client, sent, saved } = fakeClient()

  await window.MarmotCompanion.createGroup(client, ['wss://relay.example'], 'Team chat')

  assert.equal(sent.length, 0)
  assert.equal(saved.length, 0)
})

test('the note-to-self seed remains available when explicitly requested', async () => {
  const { client, sent, saved } = fakeClient()

  await window.MarmotCompanion.createGroup(client, ['wss://relay.example'], 'Note to self', '', 0, { seedNote: true })

  assert.equal(sent.length, 1)
  assert.equal(saved.length, 1)
  assert.equal(saved[0].content, 'This is a private note to self.')
})
