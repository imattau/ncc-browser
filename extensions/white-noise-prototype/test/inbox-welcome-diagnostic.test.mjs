import test from 'node:test'
import assert from 'node:assert/strict'
import { summarizeInboxGiftWraps } from '../inbox-welcome-diagnostic.js'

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
