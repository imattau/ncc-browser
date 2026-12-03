import test from 'node:test'
import assert from 'node:assert/strict'
import { canCheckInboxRelays, inboxCheckAvailabilityMessage, queryInboxGiftWrapSummary, summarizeInboxGiftWraps } from '../inbox-welcome-diagnostic.js'

const recipient = 'a'.repeat(64)

test('gift-wrap diagnostics count only addressed kind-1059 events and expose no event payloads', () => {
  const events = [
    { kind: 1059, created_at: 10, tags: [['p', recipient.toUpperCase()]], content: 'secret welcome' },
    { kind: 1059, created_at: 14, tags: [['p', recipient]], content: 'secret message' },
    { kind: 1059, created_at: 99, tags: [['p', 'b'.repeat(64)]], content: 'other account' },
    { kind: 1, created_at: 100, tags: [['p', recipient]], content: 'public note' },
    { kind: 1059, created_at: Number.MAX_SAFE_INTEGER + 1, tags: [['p', recipient]], content: 'invalid timestamp' }
  ]

  const summary = summarizeInboxGiftWraps(events, recipient)
  assert.deepEqual(summary, { count: 2, latestCreatedAt: 14 })
  assert.equal(JSON.stringify(summary).includes('secret'), false)
  assert.deepEqual(summarizeInboxGiftWraps(events, 'invalid-key'), { count: 0, latestCreatedAt: null })
})

test('inbox query keeps partial relay answers and reports only gift-wrap metadata', async () => {
  const calls = []
  const result = await queryInboxGiftWrapSummary({
    async requestEventsReport(relays, filter) {
      calls.push({ relays, filter })
      return {
        events: [{ kind: 1059, created_at: 25, tags: [['p', recipient]], content: 'secret' }],
        asked: 2,
        answered: 1,
        unanswered: ['wss://offline.example'],
        failures: [{ url: 'wss://offline.example', reason: 'timeout' }]
      }
    },
    async requestEvents() { throw new Error('should prefer per-relay answer reporting') }
  }, ['wss://online.example', 'wss://offline.example'], recipient, 7)

  assert.deepEqual(calls, [{
    relays: ['wss://online.example', 'wss://offline.example'],
    filter: { kinds: [1059], '#p': [recipient], since: 7, limit: 100 }
  }])
  assert.deepEqual(result, {
    count: 1,
    latestCreatedAt: 25,
    relayReport: {
      asked: 2,
      answered: 1,
      unanswered: 1,
      unansweredRelays: ['wss://offline.example'],
      failures: [{ url: 'wss://offline.example', reason: 'timeout' }]
    }
  })
  assert.equal(JSON.stringify(result).includes('secret'), false)
})

test('inbox query falls back when per-relay answer reporting is unavailable', async () => {
  const result = await queryInboxGiftWrapSummary({
    async requestEvents(relays, filters) {
      assert.deepEqual(relays, ['wss://inbox.example'])
      assert.equal(filters[0].limit, 100)
      return []
    }
  }, ['wss://inbox.example'], recipient, 7)

  assert.deepEqual(result, { count: 0, latestCreatedAt: null, relayReport: null })
})

test('inbox query reports total transport failure as unanswered relays without leaking error text', async () => {
  const relays = ['wss://one.example', 'wss://two.example']
  const result = await queryInboxGiftWrapSummary({
    async requestEventsReport() { throw Object.assign(new Error('private socket detail'), { code: 'connection_timeout' }) }
  }, relays, recipient, 7)

  assert.deepEqual(result, {
    count: 0,
    latestCreatedAt: null,
    relayReport: {
      asked: 2,
      answered: 0,
      unanswered: 2,
      unansweredRelays: relays,
      failures: relays.map(url => ({ url, reason: 'connection_timeout' }))
    }
  })
  assert.equal(JSON.stringify(result).includes('private socket detail'), false)
})

test('legacy inbox query failures are represented as unknown relay response, not an empty inbox', async () => {
  const result = await queryInboxGiftWrapSummary({
    async requestEvents() { throw new Error('private socket detail') }
  }, ['wss://one.example'], recipient, 7)

  assert.equal(result.count, 0)
  assert.equal(result.relayReport.answered, 0)
  assert.equal(result.relayReport.unanswered, 1)
  assert.equal(JSON.stringify(result).includes('private socket detail'), false)
})

test('inbox relay checks are enabled only for a connected account outside connection attempts', () => {
  assert.equal(canCheckInboxRelays({ accountRef: null, session: {}, connectionAttempt: false }), false)
  assert.equal(canCheckInboxRelays({ accountRef: 'account', session: null, connectionAttempt: false }), false)
  assert.equal(canCheckInboxRelays({ accountRef: 'account', session: {}, connectionAttempt: true }), false)
  assert.equal(canCheckInboxRelays({ accountRef: 'account', session: {}, connectionAttempt: false }), true)
})

test('inbox check hint follows session readiness and clears stale pre-connection copy', () => {
  assert.equal(inboxCheckAvailabilityMessage({ accountRef: null, session: null, connectionAttempt: false }), 'Connect an account to check its invitation inbox relays.')
  assert.equal(inboxCheckAvailabilityMessage({ accountRef: 'account', session: null, connectionAttempt: false }), 'Finish account setup and connect before checking inbox relay delivery.')
  assert.equal(inboxCheckAvailabilityMessage({ accountRef: 'account', session: {}, connectionAttempt: true }), 'Wait for account connection to finish before checking inbox relays.')
  assert.equal(inboxCheckAvailabilityMessage({
    accountRef: 'account',
    session: {},
    connectionAttempt: false,
    currentMessage: 'Finish account setup and connect before checking inbox relay delivery.'
  }), 'Check recent delivery to this account’s invitation inbox relays.')
  assert.equal(inboxCheckAvailabilityMessage({
    accountRef: 'account',
    session: {},
    connectionAttempt: false,
    currentMessage: 'Last query: 0 of 1 Inbox relays answered.'
  }), null)
})
