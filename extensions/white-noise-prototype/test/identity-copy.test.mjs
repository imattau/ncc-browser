import assert from 'node:assert/strict'
import test from 'node:test'

import { copyIdentityValue } from '../identity-copy.js'

test('copies the exact public identity value after trimming surrounding whitespace', async () => {
  const writes = []
  await copyIdentityValue({ writeText: async value => writes.push(value) }, '  abc123  ')
  assert.deepEqual(writes, ['abc123'])
})

test('reports unavailable identity values and clipboard access', async () => {
  await assert.rejects(copyIdentityValue({ writeText() {} }, ''), /identity value is unavailable/)
  await assert.rejects(copyIdentityValue(null, 'abc123'), /Clipboard access is unavailable/)
})
