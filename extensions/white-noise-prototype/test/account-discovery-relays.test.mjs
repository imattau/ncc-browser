import assert from 'node:assert/strict'
import { test } from 'node:test'
import { resolveAccountDiscoveryRelays } from '../account-discovery-relays.js'

const fallback = ['wss://relay.eu.whitenoise.chat', 'wss://relay.us.whitenoise.chat']

test('account discovery uses responsive account and configured read relays for kind 0 and 3', async () => {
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
    async requestEventsReport(relays, filter) {
      calls.push({ relays, filter })
      if (relays[0] === 'wss://relay.damus.io') return { events: [], answered: 0, asked: 1, unanswered: relays }
      return { events: [], answered: 1, asked: 1, unanswered: [] }
    }
  }

  const result = await resolveAccountDiscoveryRelays(nostr, 'a'.repeat(64), fallback)

  assert.deepEqual(result, [
    'wss://relay.eu.whitenoise.chat', 'wss://relay.us.whitenoise.chat', 'wss://relay.primal.net'
  ])
  assert.deepEqual(calls.map(call => call.relays[0]), [
    'wss://relay.eu.whitenoise.chat', 'wss://relay.us.whitenoise.chat',
    'wss://relay.primal.net', 'wss://relay.damus.io'
  ])
  assert.ok(calls.every(call => call.filter.kinds.join(',') === '0,3'))
  assert.ok(calls.every(call => call.filter.authors[0] === 'a'.repeat(64)))
})

test('account discovery probes account relays that are not NCC-configured', async () => {
  const accountRelay = 'wss://account-relay.example'
  const calls = []
  const result = await resolveAccountDiscoveryRelays({
    async getRelays() { return { 'wss://write-only.example': { read: false, write: true } } },
    async requestEventsReport(relays, filter) {
      calls.push({ relays, filter })
      return { events: [], answered: 1, asked: 1, unanswered: [] }
    }
  }, 'a'.repeat(64), [accountRelay])

  assert.deepEqual(result, [accountRelay])
  assert.deepEqual(calls.map(call => call.relays), [[accountRelay]])
  assert.ok(calls.every(call => call.filter.kinds.join(',') === '0,3'))
})

test('account discovery falls back to chat relays when NCC has no readable relay', async () => {
  const result = await resolveAccountDiscoveryRelays({
    async getRelays() { return { 'wss://write-only.example': { read: false, write: true } } },
    async requestEventsReport() { throw new Error('must not query a write-only relay') }
  }, 'a'.repeat(64), fallback)

  assert.deepEqual(result, fallback)
})

test('account discovery falls back to chat relays when no configured relay answers', async () => {
  const candidates = ['wss://relay.primal.net', 'wss://relay.damus.io']
  const result = await resolveAccountDiscoveryRelays({
    async getRelays() { return Object.fromEntries(candidates.map(relay => [relay, { read: true, write: true }])) },
    async requestEventsReport(relays) { return { events: [], answered: 0, asked: 1, unanswered: relays } }
  }, 'a'.repeat(64), fallback)

  assert.deepEqual(result, fallback)
})

test('one relay discovery timeout does not discard another relay response', async () => {
  const result = await resolveAccountDiscoveryRelays({
    async getRelays() {
      return { 'wss://responsive.example': { read: true }, 'wss://stalled.example': { read: true } }
    },
    requestEventsReport([relay]) {
      if (relay === 'wss://stalled.example') return new Promise(() => {})
      return Promise.resolve({ events: [], answered: 1, asked: 1, unanswered: [] })
    }
  }, 'a'.repeat(64), fallback, 5)

  assert.deepEqual(result, [...fallback, 'wss://responsive.example'])
})

test('account discovery does not confuse an empty answered lookup with a failed relay', async () => {
  const result = await resolveAccountDiscoveryRelays({
    async getRelays() { return { 'wss://relay.eu.whitenoise.chat': { read: true, write: true } } },
    async requestEvents() { throw new Error('must use the answer report') },
    async requestEventsReport(relays) {
      const answered = relays[0] === 'wss://relay.eu.whitenoise.chat'
      return { events: [], answered: answered ? 1 : 0, asked: 1, unanswered: answered ? [] : relays }
    }
  }, 'a'.repeat(64), fallback)

  assert.deepEqual(result, ['wss://relay.eu.whitenoise.chat'])
})

test('account discovery falls back when the NCC host has no answer-report API', async () => {
  const result = await resolveAccountDiscoveryRelays({
    async getRelays() { return { 'wss://relay.damus.io': { read: true, write: true } } },
    async requestEvents() { return [] }
  }, 'a'.repeat(64), fallback)

  assert.deepEqual(result, fallback)
})
