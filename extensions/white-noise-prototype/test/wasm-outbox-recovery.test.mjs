import assert from 'node:assert/strict'
import test from 'node:test'
import { drainQueuedWasmOutbound } from '../wasm-outbox-recovery.js'

test('reconnect drain advances active groups and publishes their regenerated messages', async () => {
  const groups = [
    { id: [1, 2] },
    { id: [3], removed: true },
    { id: [4], unrecoverable: true },
    { id: [5], disbanded: true },
    { id: [6] }
  ]
  const advanced = []
  const published = []
  const engine = {
    async list_groups_json() { return JSON.stringify(groups) },
    async advance_convergence_json(id) {
      advanced.push(JSON.parse(id))
      return JSON.stringify([{ ApplicationMessage: { group: JSON.parse(id), sequence: 1 } }])
    }
  }

  await drainQueuedWasmOutbound(engine, async result => published.push(result))

  assert.deepEqual(advanced, [[1, 2], [6]])
  assert.deepEqual(published, [
    { ApplicationMessage: { group: [1, 2], sequence: 1 } },
    { ApplicationMessage: { group: [6], sequence: 1 } }
  ])
})

test('reconnect drain stops before touching later groups after the session is disposed', async () => {
  let active = true
  const advanced = []
  const engine = {
    async list_groups_json() { return JSON.stringify([{ id: [1] }, { id: [2] }]) },
    async advance_convergence_json(id) {
      advanced.push(JSON.parse(id))
      active = false
      return '[]'
    }
  }

  await drainQueuedWasmOutbound(engine, async () => {}, () => active)
  assert.deepEqual(advanced, [[1]])
})
