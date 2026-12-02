import assert from 'node:assert/strict'
import test from 'node:test'

import { consumeMediaDownloadResults, createPhotoRequestGate } from '../media-download-lifecycle.js'

test('consumes current media results and clears every plaintext buffer', async () => {
  const first = new Uint8Array([1, 2])
  const second = new Uint8Array([3, 4])
  const ready = []
  const result = await consumeMediaDownloadResults([
    { status: 'ready', data: first },
    { status: 'ready', data: second },
    { status: 'unavailable' }
  ], { onReady: row => { ready.push(row); return row.data.length === 2 } })

  assert.deepEqual(result, { failed: 1, stale: false })
  assert.equal(ready.length, 2)
  assert.deepEqual([...first], [0, 0])
  assert.deepEqual([...second], [0, 0])
})

test('stale media results are not consumed and all plaintext buffers are cleared', async () => {
  const first = new Uint8Array([1, 2])
  const second = new Uint8Array([3, 4])
  let consumeCount = 0
  const result = await consumeMediaDownloadResults([
    { status: 'ready', data: first },
    { status: 'ready', data: second }
  ], { isCurrent: () => false, onReady: () => { consumeCount += 1 } })

  assert.deepEqual(result, { failed: 0, stale: true })
  assert.equal(consumeCount, 0)
  assert.deepEqual([...first], [0, 0])
  assert.deepEqual([...second], [0, 0])
})

test('clears all media buffers even when preview creation throws', async () => {
  const bytes = new Uint8Array([1, 2, 3])
  await assert.rejects(consumeMediaDownloadResults([{ status: 'ready', data: bytes }], {
    onReady: () => { throw new Error('preview failed') }
  }), /preview failed/)
  assert.deepEqual([...bytes], [0, 0, 0])
})

test('photo request gate fences older responses targeting the same image', () => {
  const gate = createPhotoRequestGate()
  const image = {}
  const oldRequestIsCurrent = gate.begin(image)
  const latestRequestIsCurrent = gate.begin(image)
  assert.equal(oldRequestIsCurrent(), false)
  assert.equal(latestRequestIsCurrent(), true)
  gate.invalidate(image)
  assert.equal(latestRequestIsCurrent(), false)
})
