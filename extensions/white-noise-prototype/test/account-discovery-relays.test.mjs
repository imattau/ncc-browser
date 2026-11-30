import assert from 'node:assert/strict'
import { test } from 'node:test'
import { resolveAccountDiscoveryRelays } from '../account-discovery-relays.js'

const fallback = ['wss://relay.eu.whitenoise.chat', 'wss://relay.us.whitenoise.chat']

test('account discovery uses responsive configured read relays for kind 0 and 3', async () => {
  const calls = []
  const nostr = {
    async getRelays() {
      return {
        'wss://relay.eu.whitenoise.chat': { read: true, write: true },
        'wss://relay.primal.net/': { read: true, write: false },
        'wss://write-only.example': { read: false, write: true },
        'wss://relay.damus.io': { read: true, write: false }
      }
    },
    async requestEvents(relays, filters) {
      calls.push({ relays, filters })
      if (relays[0] === 'wss://relay.damus.io') throw new Error('relay unreachable')
      return []
    }
  }

  const result = await resolveAccountDiscoveryRelays(nostr, 'a'.repeat(64), fallback)

  assert.deepEqual(result, ['wss://relay.eu.whitenoise.chat', 'wss://relay.primal.net'])
  assert.deepEqual(calls.map(call => call.relays[0]), [
    'wss://relay.eu.whitenoise.chat', 'wss://relay.primal.net', 'wss://relay.damus.io'
  ])
  assert.ok(calls.every(call => call.filters[0].kinds.join(',') === '0,3'))
  assert.ok(calls.every(call => call.filters[0].authors[0] === 'a'.repeat(64)))
})

test('account discovery falls back to chat relays when NCC has no readable relay', async () => {
  const result = await resolveAccountDiscoveryRelays({
    async getRelays() { return { 'wss://write-only.example': { read: false, write: true } } },
    async requestEvents() { throw new Error('must not query a write-only relay') }
  }, 'a'.repeat(64), fallback)

  assert.deepEqual(result, fallback)
})

test('account discovery retains candidates when every connectivity probe fails', async () => {
  const candidates = ['wss://relay.primal.net', 'wss://relay.damus.io']
  const result = await resolveAccountDiscoveryRelays({
    async getRelays() { return Object.fromEntries(candidates.map(relay => [relay, { read: true, write: true }])) },
    async requestEvents() { throw new Error('offline') }
  }, 'a'.repeat(64), fallback)

  assert.deepEqual(result, candidates)
})
