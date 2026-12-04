import test from 'node:test'
import assert from 'node:assert/strict'
import { nextPollClosingTime, projectPollView } from '../poll-projection.js'
import { renderMobilePollCard } from '../mobile-poll-card.js'

class FakeElement {
  constructor(tag) { this.tag = tag; this.children = []; this.listeners = new Map(); this.hidden = false; this.open = false }
  append(...children) { this.children.push(...children) }
  replaceChildren(...children) { this.children = [...children] }
  addEventListener(type, callback) { this.listeners.set(type, callback) }
  dispatchEvent(event) { return this.listeners.get(event.type)?.(event) }
}

const fakeDocument = { createElement: tag => new FakeElement(tag) }

test('compatibility polls project latest votes, totals, local selection, and end time', () => {
  const poll = {
    id: 'poll', kind: 1068, content: 'Tea?',
    tags: [['option', '0', 'Tea'], ['option', '1', 'Coffee'], ['polltype', 'multiplechoice'], ['endsAt', '200']]
  }
  const history = [
    { id: 'vote-a1', kind: 1018, pubkey: 'a', created_at: 100, tags: [['e', 'poll'], ['response', '0']] },
    { id: 'vote-a2', kind: 1018, pubkey: 'a', created_at: 110, tags: [['e', 'poll'], ['response', '1'], ['response', '1']] },
    { id: 'vote-b', kind: 1018, pubkey: 'b', created_at: 120, tags: [['e', 'poll'], ['response', '0']] },
    { id: 'late', kind: 1018, pubkey: 'c', created_at: 201, tags: [['e', 'poll'], ['response', '1']] }
  ]
  const view = projectPollView(poll, history, 'a', 150)
  assert.deepEqual(view.options, [{ id: '0', label: 'Tea', votes: 0 }, { id: '1', label: 'Coffee', votes: 0 }])
  assert.equal(view.type, 'multiplechoice')
  assert.deepEqual(view.myVote, ['1'])
  assert.deepEqual([...view.totals], [['0', 1], ['1', 1]])
  assert.equal(view.participants, 2)
  assert.equal(view.ended, false)
  assert.equal(view.paginatedVotes, false)
})

test('MarmotApp polls project Rust totals, selection, participants, and lifecycle', () => {
  const view = projectPollView({ marmotPoll: {
    options: [{ id: '0', label: 'Tea', votes: 2 }, { id: '1', label: 'Coffee', votes: 3 }],
    poll_type: 'single_choice', participants: 4, local_selection: ['1'], open: false
  } }, [], 'pubkey')
  assert.deepEqual(view.options, [{ id: '0', label: 'Tea', votes: 2 }, { id: '1', label: 'Coffee', votes: 3 }])
  assert.deepEqual([...view.totals], [['0', 2], ['1', 3]])
  assert.deepEqual(view.myVote, ['1'])
  assert.equal(view.participants, 4)
  assert.equal(view.type, 'singlechoice')
  assert.equal(view.ended, true)
  assert.equal(view.paginatedVotes, true)
  assert.equal(view.latestVotes, null)
})

test('MarmotApp voter list loads cursor pages and combines voters by option', async () => {
  const row = fakeDocument.createElement('article')
  const calls = []
  const pages = [
    { votes: [{ voter: 'alice', option_ids: ['0'], voted_at: 10 }], has_more_after: true },
    { votes: [{ voter: 'bob', option_ids: ['0', '1'], voted_at: 11 }], has_more_after: false }
  ]
  renderMobilePollCard(row, { content: 'Tea?' }, {
    options: [{ id: '0', label: 'Tea' }, { id: '1', label: 'Coffee' }],
    type: 'singlechoice', myVote: [], totals: new Map([['0', 2], ['1', 1]]),
    participants: 2, ended: false, paginatedVotes: true
  }, {
    documentRef: fakeDocument, pubkey: 'self', formatPubkey: value => value,
    loadVotes: async cursor => { calls.push(cursor); return pages.shift() }
  })

  const details = row.children[3]
  const results = details.children[1]
  const loadMore = details.children[2]
  details.open = true
  const firstLoad = details.dispatchEvent({ type: 'toggle' })
  await firstLoad
  assert.equal(loadMore.hidden, false)
  assert.equal(results.children[0].textContent, 'Tea: alice')

  await loadMore.dispatchEvent({ type: 'click' })
  assert.deepEqual(calls, [null, { voted_at: 10, voter: 'alice' }])
  assert.equal(results.children[0].textContent, 'Tea: alice, bob')
  assert.equal(results.children[1].textContent, 'Coffee: bob')
  assert.equal(loadMore.hidden, true)
  assert.equal(loadMore.textContent, 'All votes loaded')
})

test('MarmotApp voter list can retry a failed page without advancing its cursor', async () => {
  const row = fakeDocument.createElement('article')
  const cursors = []
  let attempt = 0
  renderMobilePollCard(row, { content: 'Tea?' }, {
    options: [{ id: '0', label: 'Tea' }, { id: '1', label: 'Coffee' }],
    type: 'singlechoice', myVote: [], totals: new Map(), participants: 0,
    ended: false, paginatedVotes: true
  }, {
    documentRef: fakeDocument,
    loadVotes: async cursor => {
      cursors.push(cursor)
      if (attempt++ === 0) throw new Error('temporary failure')
      return { votes: [{ voter: 'alice', option_ids: ['0'], voted_at: 10 }], has_more_after: false }
    }
  })
  const details = row.children[3]
  const results = details.children[1]
  const loadMore = details.children[2]
  details.open = true
  await details.dispatchEvent({ type: 'toggle' })
  assert.equal(loadMore.textContent, 'Retry loading votes')
  await loadMore.dispatchEvent({ type: 'click' })
  assert.deepEqual(cursors, [null, null])
  assert.equal(results.children[0].textContent, 'Tea: alice')
  assert.equal(loadMore.textContent, 'All votes loaded')
})

test('unsupported Rust polls fall back to canonical compatibility tags', () => {
  const view = projectPollView({ id: 'p', tags: [['option', 'x', 'X']] }, [], 'nobody')
  assert.equal(view.paginatedVotes, false)
  assert.deepEqual(view.options, [{ id: 'x', label: 'X', votes: 0 }])
  assert.equal(view.participants, 0)
})

test('finds the next future poll close independently of message retention', () => {
  assert.equal(nextPollClosingTime([
    { kind: 1068, tags: [['endsAt', '99']] },
    { kind: 1068, tags: [['endsAt', '105']] },
    { kind: 9, tags: [['endsAt', '101']] },
    { kind: 1068, tags: [['endsAt', '110']] }
  ], 100), 105)
  assert.equal(nextPollClosingTime([{ kind: 1068, tags: [['endsAt', '100']] }], 100), Infinity)
})
