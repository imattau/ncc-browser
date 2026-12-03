import assert from 'node:assert/strict'
import test from 'node:test'
import { createOutbox } from '../outbox.js'

const tick = () => new Promise(resolve => setImmediate(resolve))

test('a chat queue waits for asynchronous failed-send recovery before settling', async () => {
  let finishRecovery
  let firstSettled = false
  const deliveries = []
  const recovery = new Promise(resolve => { finishRecovery = resolve })
  const outbox = createOutbox({
    deliver: async entry => {
      deliveries.push(entry.text)
      if (entry.text === 'first') throw new Error('relay unavailable')
      return { saved: true }
    },
    onFailed: async entry => {
      assert.equal(entry.status, 'failed')
      await recovery
    }
  })

  const first = outbox.submit('group', { text: 'first', attachments: [] })
  const second = outbox.submit('group', { text: 'second', attachments: [] })
  void first.settled.then(() => { firstSettled = true })
  await tick()
  assert.deepEqual(deliveries, ['first'])
  assert.equal(firstSettled, false)

  finishRecovery()
  await Promise.all([first.settled, second.settled])
  assert.equal(firstSettled, true)
  assert.deepEqual(deliveries, ['first', 'second'])
  assert.deepEqual(outbox.pending('group').map(entry => [entry.text, entry.status]), [['first', 'failed']])
})

test('discarding a queued send prevents delivery when its turn arrives', async () => {
  let finishFirst
  const firstGate = new Promise(resolve => { finishFirst = resolve })
  const deliveries = []
  const outbox = createOutbox({
    deliver: async entry => {
      deliveries.push(entry.text)
      if (entry.text === 'first') await firstGate
      return { saved: true }
    }
  })
  const first = outbox.submit('group', { text: 'first', attachments: [] })
  const discarded = outbox.submit('group', { text: 'discarded', attachments: [] })
  outbox.discard(discarded.entry.key)
  finishFirst()
  await Promise.all([first.settled, discarded.settled])
  assert.deepEqual(deliveries, ['first'])
})
