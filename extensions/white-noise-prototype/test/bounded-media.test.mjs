import assert from 'node:assert/strict'
import test from 'node:test'
import { decodeBoundedBase64 } from '../bounded-media.js'

test('bounded media decoder rejects oversized encoded data before decoding', () => {
  let called = false
  assert.throws(() => decodeBoundedBase64('A'.repeat(9), 6, () => { called = true }), /25 MB limit/)
  assert.equal(called, false)
})

test('bounded media decoder clears plaintext when decoded bytes exceed the limit', () => {
  const plaintext = new Uint8Array([1, 2, 3, 4, 5, 6])
  assert.throws(() => decodeBoundedBase64('AQIDBAUG', 5, () => plaintext), /25 MB limit/)
  assert.deepEqual(plaintext, new Uint8Array(6))
})

test('bounded media decoder accepts an exactly sized response', () => {
  const expected = new Uint8Array([1, 2, 3, 4, 5, 6])
  assert.equal(decodeBoundedBase64('AQIDBAUG', 6, () => expected), expected)
})
