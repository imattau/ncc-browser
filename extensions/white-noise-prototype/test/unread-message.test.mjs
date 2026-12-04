import test from 'node:test'
import assert from 'node:assert/strict'
import { isReceivedMessage } from '../unread-message.js'

test('only messages authored by another account count as received', () => {
  const current = 'a'.repeat(64)
  assert.equal(isReceivedMessage({ pubkey: 'b'.repeat(64) }, current), true)
  assert.equal(isReceivedMessage({ pubkey: current.toUpperCase() }, current), false)
  assert.equal(isReceivedMessage({ pubkey: current }, current), false)
  assert.equal(isReceivedMessage({}, current), false)
})
