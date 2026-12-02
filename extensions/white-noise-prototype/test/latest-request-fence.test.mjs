import assert from 'node:assert/strict'
import test from 'node:test'
import { createLatestRequestFence } from '../latest-request-fence.js'

test('only the newest request for a target remains current', () => {
  const fence = createLatestRequestFence()
  const target = {}
  const older = fence.begin(target)
  const newer = fence.begin(target)
  assert.equal(fence.isCurrent(target, older), false)
  assert.equal(fence.isCurrent(target, newer), true)
})

test('request generations are independent per target and can be invalidated', () => {
  const fence = createLatestRequestFence()
  const firstTarget = {}
  const secondTarget = {}
  const first = fence.begin(firstTarget)
  const second = fence.begin(secondTarget)
  assert.equal(fence.isCurrent(firstTarget, first), true)
  assert.equal(fence.isCurrent(secondTarget, second), true)
  fence.invalidate(firstTarget)
  assert.equal(fence.isCurrent(firstTarget, first), false)
  assert.equal(fence.isCurrent(secondTarget, second), true)
})
