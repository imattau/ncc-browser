import assert from 'node:assert/strict'
import test from 'node:test'

import { renderMobilePollCard } from '../mobile-poll-card.js'

class Element {
  constructor(tag) {
    this.tag = tag
    this.children = []
    this.listeners = {}
    this.textContent = ''
    this.disabled = false
    this.hidden = false
    this.open = false
  }

  append(...children) { this.children.push(...children) }
  replaceChildren(...children) { this.children = [...children] }
  addEventListener(name, listener) { this.listeners[name] = listener }
  click() { return this.listeners.click?.() }
  toggle() { return this.listeners.toggle?.() }
}

const documentRef = { createElement: tag => new Element(tag) }
const poll = { content: 'Which option?', id: 'poll-id' }
const view = () => ({
  options: [{ id: 'tea', label: 'Tea' }, { id: 'coffee', label: 'Coffee' }],
  type: 'singlechoice', myVote: [], totals: new Map(), participants: 0,
  ended: false, paginatedVotes: true, latestVotes: new Map(),
})

test('mobile poll card loads voter pages on disclosure and advances the Rust cursor', async () => {
  const row = new Element('row')
  const requests = []
  renderMobilePollCard(row, poll, view(), {
    documentRef,
    pubkey: 'self',
    formatPubkey: pubkey => ({ alice: 'Alice', bob: 'Bob' })[pubkey] || pubkey,
    loadVotes: async cursor => {
      requests.push(cursor)
      return requests.length === 1
        ? {
            votes: [
              { voted_at: 10, voter: 'alice', option_ids: ['tea'] },
              { voted_at: 11, voter: 'self', option_ids: ['coffee'] },
            ],
            has_more_after: true,
          }
        : {
            votes: [{ voted_at: 12, voter: 'bob', option_ids: ['tea', 'coffee'] }],
            has_more_after: false,
          }
    }
  })

  const disclosure = row.children[3]
  const results = disclosure.children[1]
  const loadMore = disclosure.children[2]
  disclosure.open = true
  disclosure.toggle()
  await new Promise(resolve => setImmediate(resolve))

  assert.deepEqual(requests, [null])
  assert.deepEqual(results.children.map(line => line.textContent), [
    'Tea: Alice', 'Coffee: You'
  ])
  assert.equal(loadMore.textContent, 'Load more votes')
  assert.equal(loadMore.hidden, false)

  loadMore.click()
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(requests, [null, { voted_at: 11, voter: 'self' }])
  assert.deepEqual(results.children.map(line => line.textContent), [
    'Tea: Alice, Bob', 'Coffee: You, Bob'
  ])
  assert.equal(loadMore.textContent, 'All votes loaded')
  assert.equal(loadMore.hidden, true)
})

test('mobile poll card keeps voter pagination retryable after a read failure', async () => {
  const row = new Element('row')
  let attempts = 0
  const errors = []
  renderMobilePollCard(row, poll, view(), {
    documentRef,
    loadVotes: async () => {
      attempts += 1
      if (attempts === 1) throw new Error('relay unavailable')
      return { votes: [], has_more_after: false }
    },
    onError: error => errors.push(error),
  })

  const disclosure = row.children[3]
  const loadMore = disclosure.children[2]
  disclosure.open = true
  disclosure.toggle()
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(errors, ['relay unavailable'])
  assert.equal(loadMore.textContent, 'Retry loading votes')
  assert.equal(loadMore.disabled, false)

  loadMore.click()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(attempts, 2)
  assert.equal(loadMore.textContent, 'All votes loaded')
  assert.equal(loadMore.hidden, true)
})
