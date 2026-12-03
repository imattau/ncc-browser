import test from 'node:test'
import assert from 'node:assert/strict'
import { isWithinMessageRetention, nextTimelineExpiry, retainTimelineRows } from './message-retention.js'

test('removes rows at and after their Rust-projected expiry', () => {
  const rows = [
    { message_id_hex: 'expired', retention_expires_at: 99 },
    { message_id_hex: 'now', retention_expires_at: 100 },
    { message_id_hex: 'future', retention_expires_at: 101 },
    { message_id_hex: 'unknown', retention_expires_at: null }
  ]
  assert.deepEqual(retainTimelineRows(rows, 100).map(row => row.message_id_hex), ['future', 'unknown'])
})

test('schedules the earliest future expiry and ignores expired or missing values', () => {
  assert.equal(nextTimelineExpiry([
    { retention_expires_at: 99 },
    { retention_expires_at: 105 },
    { retention_expires_at: 103 },
    { retention_expires_at: null }
  ], 100), 103)
  assert.equal(nextTimelineExpiry([{ retention_expires_at: 100 }], 100), Infinity)
})


test('applies the session-projected retention duration to a live message', () => {
  assert.equal(isWithinMessageRetention({ created_at: 100 }, 10, 109), true)
  assert.equal(isWithinMessageRetention({ created_at: 100 }, 10, 110), false)
  assert.equal(isWithinMessageRetention({ created_at: 100 }, 0, 110), true)
})
