import assert from 'node:assert/strict'
import test from 'node:test'
import { normalizeMarmotAcceptDisposition } from '../marmot-accept-disposition.js'

test('preserves the pinned Rust send dispositions', () => {
  for (const disposition of ['published', 'accepted_pending', 'completion_unknown']) {
    assert.equal(normalizeMarmotAcceptDisposition(disposition), disposition)
  }
})

test('treats absent and future Rust dispositions as unresolved', () => {
  for (const disposition of [undefined, null, 'complete', 'future_status']) {
    assert.equal(normalizeMarmotAcceptDisposition(disposition), 'completion_unknown')
  }
})
