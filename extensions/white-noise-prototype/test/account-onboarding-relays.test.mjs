import assert from 'node:assert/strict'
import { test } from 'node:test'
import { finalizeEvent, generateSecretKey, getPublicKey, verifyEvent } from 'nostr-tools'
import { resolveAccountOnboardingRelays } from '../account-onboarding-relays.js'

const defaults = ['wss://relay.eu.whitenoise.chat', 'wss://relay.us.whitenoise.chat']

test('account onboarding defaults messaging and inbox to White Noise relays when no lists exist', async () => {
  const nostr = {
    async getRelays() { return {} },
    async requestEventsReport() { return { events: [], answered: 1, asked: 1, unanswered: [] } }
  }

  const result = await resolveAccountOnboardingRelays(nostr, 'a'.repeat(64), defaults, defaults)

  assert.deepEqual(result, {
    relays: defaults,
    readRelays: defaults,
    writeRelays: defaults,
    inboxRelays: defaults,
    messagingKnown: false,
    inboxKnown: false
  })
})

test('unpublished account relay lists use White Noise defaults, not extension relay settings', async () => {
  const extensionRelays = ['wss://personal.example']
  const nostr = {
    async getRelays() { return {} },
    async requestEventsReport() { return { events: [], answered: 1, asked: 1, unanswered: [] } }
  }

  const result = await resolveAccountOnboardingRelays(nostr, 'a'.repeat(64), extensionRelays, defaults)

  assert.deepEqual(result.relays, defaults)
  assert.deepEqual(result.readRelays, defaults)
  assert.deepEqual(result.writeRelays, defaults)
  assert.deepEqual(result.inboxRelays, defaults)
  assert.equal(result.messagingKnown, false)
  assert.equal(result.inboxKnown, false)
})

test('relay discovery failure still falls back to White Noise defaults', async () => {
  const nostr = {
    async getRelays() { throw new Error('relay directory unavailable') },
    async requestEventsReport() { throw new Error('unreachable') }
  }

  const result = await resolveAccountOnboardingRelays(nostr, 'a'.repeat(64), ['wss://personal.example'], defaults)

  assert.deepEqual(result.relays, defaults)
  assert.deepEqual(result.inboxRelays, defaults)
  assert.equal(result.messagingKnown, false)
  assert.equal(result.inboxKnown, false)
})

test('failed account relay lookups do not block onboarding on White Noise defaults', async () => {
  const nostr = {
    async getRelays() { return {} },
    async requestEventsReport() { throw new Error('relay request timed out') }
  }

  const result = await resolveAccountOnboardingRelays(nostr, 'a'.repeat(64), ['wss://personal.example'], defaults)

  assert.deepEqual(result.relays, defaults)
  assert.deepEqual(result.readRelays, defaults)
  assert.deepEqual(result.writeRelays, defaults)
  assert.deepEqual(result.inboxRelays, defaults)
  assert.equal(result.messagingKnown, false)
  assert.equal(result.inboxKnown, false)
})

test('a relay directory that never responds falls back to White Noise defaults', async () => {
  const result = await resolveAccountOnboardingRelays({
    getRelays() { return new Promise(() => {}) },
    requestEventsReport() { throw new Error('must not query without a relay directory') }
  }, 'a'.repeat(64), ['wss://personal.example'], defaults, undefined, 5)

  assert.deepEqual(result.relays, defaults)
  assert.deepEqual(result.inboxRelays, defaults)
  assert.equal(result.messagingKnown, false)
  assert.equal(result.inboxKnown, false)
})

test('a relay metadata request that never responds falls back without holding login open', async () => {
  const result = await resolveAccountOnboardingRelays({
    async getRelays() { return {} },
    requestEventsReport() { return new Promise(() => {}) }
  }, 'a'.repeat(64), ['wss://personal.example'], defaults, undefined, 5)

  assert.deepEqual(result.relays, defaults)
  assert.deepEqual(result.inboxRelays, defaults)
  assert.equal(result.messagingKnown, false)
  assert.equal(result.inboxKnown, false)
})

test('account onboarding preserves verified NIP-65 roles and inbox relays', async () => {
  const secretKey = generateSecretKey()
  const pubkey = getPublicKey(secretKey)
  const messaging = finalizeEvent({
    kind: 10002,
    created_at: Math.floor(Date.now() / 1000),
    tags: [
      ['r', 'wss://read.example', 'read'],
      ['r', 'wss://write.example', 'write'],
      ['r', 'wss://both.example']
    ],
    content: ''
  }, secretKey)
  const inbox = finalizeEvent({
    kind: 10050,
    created_at: Math.floor(Date.now() / 1000),
    tags: [['relay', 'wss://inbox.example']],
    content: ''
  }, secretKey)
  const nostr = {
    async getRelays() { return {} },
    async requestEventsReport(_relays, filter) {
      return { events: filter.kinds[0] === 10002 ? [messaging] : [inbox], answered: 1, asked: 1, unanswered: [] }
    }
  }

  const result = await resolveAccountOnboardingRelays(nostr, pubkey, defaults, defaults, verifyEvent)

  assert.deepEqual(result, {
    relays: ['wss://read.example', 'wss://both.example', 'wss://write.example'],
    readRelays: ['wss://read.example', 'wss://both.example'],
    writeRelays: ['wss://write.example', 'wss://both.example'],
    inboxRelays: ['wss://inbox.example'],
    messagingKnown: true,
    inboxKnown: true
  })
})

test('missing inbox declaration uses White Noise defaults instead of messaging relays', async () => {
  const secretKey = generateSecretKey()
  const pubkey = getPublicKey(secretKey)
  const messaging = finalizeEvent({
    kind: 10002,
    created_at: Math.floor(Date.now() / 1000),
    tags: [['r', 'wss://personal.example']],
    content: ''
  }, secretKey)
  const nostr = {
    async getRelays() { return {} },
    async requestEventsReport(_relays, filter) {
      return { events: filter.kinds[0] === 10002 ? [messaging] : [], answered: 1, asked: 1, unanswered: [] }
    }
  }

  const result = await resolveAccountOnboardingRelays(nostr, pubkey, defaults, defaults, verifyEvent)

  assert.deepEqual(result.inboxRelays, defaults)
  assert.deepEqual(result.relays, ['wss://personal.example'])
  assert.equal(result.messagingKnown, true)
  assert.equal(result.inboxKnown, false)
})

test('invalid signed Inbox relay declarations use White Noise defaults', async () => {
  const secretKey = generateSecretKey()
  const pubkey = getPublicKey(secretKey)
  const inbox = finalizeEvent({
    kind: 10050,
    created_at: Math.floor(Date.now() / 1000),
    tags: [['relay', 'wss://user:secret@private.example']],
    content: ''
  }, secretKey)
  const nostr = {
    async getRelays() { return {} },
    async requestEventsReport() { return { events: [inbox], answered: 1, asked: 1, unanswered: [] } }
  }

  const result = await resolveAccountOnboardingRelays(nostr, pubkey, ['wss://configured.example'], defaults, verifyEvent)

  assert.deepEqual(result.inboxRelays, defaults)
  assert.equal(result.inboxKnown, false)
})

test('one-sided NIP-65 roles retain the declared role and default only the missing role', async () => {
  const secretKey = generateSecretKey()
  const pubkey = getPublicKey(secretKey)
  const scenarios = [
    {
      tag: ['r', 'wss://read-only.example', 'read'],
      read: ['wss://read-only.example'],
      write: defaults,
      all: ['wss://read-only.example', ...defaults]
    },
    {
      tag: ['r', 'wss://write-only.example', 'write'],
      read: defaults,
      write: ['wss://write-only.example'],
      all: [...defaults, 'wss://write-only.example']
    }
  ]

  for (const scenario of scenarios) {
    const messaging = finalizeEvent({
      kind: 10002,
      created_at: Math.floor(Date.now() / 1000),
      tags: [scenario.tag],
      content: ''
    }, secretKey)
    const nostr = {
      async getRelays() { return {} },
      async requestEventsReport(_relays, filter) {
        return { events: filter.kinds[0] === 10002 ? [messaging] : [], answered: 1, asked: 1, unanswered: [] }
      }
    }

    const result = await resolveAccountOnboardingRelays(nostr, pubkey, defaults, defaults, verifyEvent)

    assert.deepEqual(result.readRelays, scenario.read)
    assert.deepEqual(result.writeRelays, scenario.write)
    assert.deepEqual(result.relays, scenario.all)
    assert.deepEqual(result.inboxRelays, defaults)
  }
})

test('combined messaging relays retain the full role lists and missing-role defaults', async () => {
  const secretKey = generateSecretKey()
  const pubkey = getPublicKey(secretKey)
  const readRelays = Array.from({ length: 8 }, (_, index) => `wss://read-${index}.example`)
  const messaging = finalizeEvent({
    kind: 10002,
    created_at: Math.floor(Date.now() / 1000),
    tags: readRelays.map(relay => ['r', relay, 'read']),
    content: ''
  }, secretKey)
  const nostr = {
    async getRelays() { return {} },
    async requestEventsReport(_relays, filter) {
      return { events: filter.kinds[0] === 10002 ? [messaging] : [], answered: 1, asked: 1, unanswered: [] }
    }
  }

  const result = await resolveAccountOnboardingRelays(nostr, pubkey, defaults, defaults, verifyEvent)

  assert.deepEqual(result.readRelays, readRelays)
  assert.deepEqual(result.writeRelays, defaults)
  assert.deepEqual(result.relays, [...readRelays, ...defaults])
})

test('unknown NIP-65 role markers are ignored and trigger White Noise fallback', async () => {
  const secretKey = generateSecretKey()
  const pubkey = getPublicKey(secretKey)
  const messaging = finalizeEvent({
    kind: 10002,
    created_at: Math.floor(Date.now() / 1000),
    tags: [
      ['r', 'wss://unknown-role.example', 'both'],
      ['r', 'wss://empty-role.example', '']
    ],
    content: ''
  }, secretKey)
  const nostr = {
    async getRelays() { return {} },
    async requestEventsReport(_relays, filter) {
      return { events: filter.kinds[0] === 10002 ? [messaging] : [], answered: 1, asked: 1, unanswered: [] }
    }
  }

  const result = await resolveAccountOnboardingRelays(nostr, pubkey, defaults, defaults, verifyEvent)

  assert.deepEqual(result.relays, defaults)
  assert.deepEqual(result.readRelays, defaults)
  assert.deepEqual(result.writeRelays, defaults)
  assert.equal(result.messagingKnown, false)
})
