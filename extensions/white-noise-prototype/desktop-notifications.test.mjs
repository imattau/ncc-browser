import assert from 'node:assert/strict'
import test from 'node:test'
import { saveDesktopNotifications } from './desktop-notifications.js'

test('saves the desktop notification preference as a boolean', async () => {
  const writes = []
  const storage = { async set(value) { writes.push(value) } }
  assert.equal(await saveDesktopNotifications(storage, 1), true)
  assert.equal(await saveDesktopNotifications(storage, 0), false)
  assert.deepEqual(writes, [{ desktopNotifications: true }, { desktopNotifications: false }])
})

test('does not report a saved preference when storage rejects it', async () => {
  const error = new Error('storage unavailable')
  await assert.rejects(saveDesktopNotifications({ async set() { throw error } }, true), error)
})
