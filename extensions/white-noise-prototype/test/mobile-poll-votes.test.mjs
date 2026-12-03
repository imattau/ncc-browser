import assert from 'node:assert/strict'
import test from 'node:test'

import { comparePollVoteCursor, createMobilePollVotesPager, mountMobilePollVotesDialog, renderMobilePollVotesContent } from '../mobile-poll-votes.js'

class Element {
  constructor(tag) { this.tag = tag; this.children = []; this.listeners = {}; this.dataset = {}; this.attributes = {}; this.isConnected = true }
  append(...children) { this.children.push(...children) }
  replaceChildren(...children) { this.children = [...children] }
  addEventListener(name, listener) { this.listeners[name] = listener }
  setAttribute(name, value) { this.attributes[name] = value }
  click() { return this.listeners.click?.() }
}
const documentRef = { createElement: tag => new Element(tag) }
const tick = () => new Promise(resolve => setImmediate(resolve))

test('mounts an accessible poll-votes dialog separate from timeline cards', () => {
  const root = new Element('root')
  const mounted = mountMobilePollVotesDialog(root, documentRef)
  assert.equal(root.children[0], mounted.backdrop)
  assert.equal(mounted.backdrop.id, 'pollVotesDialog')
  assert.equal(mounted.dialog.attributes.role, 'dialog')
  assert.equal(mounted.dialog.attributes['aria-modal'], 'true')
  assert.equal(mounted.content.attributes.role, 'region')
  assert.equal(mounted.content.attributes['aria-label'], 'Poll vote results')
  assert.equal(mounted.content.attributes['aria-live'], undefined)
  assert.equal(mounted.status.attributes.role, 'status')
  assert.equal(mounted.status.attributes['aria-live'], 'polite')
  assert.equal(mounted.close.id, 'closePollVotes')
})

test('announces poll paging state without making the voter list a live region', () => {
  const root = new Element('root')
  const status = new Element('p')
  renderMobilePollVotesContent(root, {
    phase: 'loading_more', hasMore: true,
    votes: [{ voter: 'alice', voted_at: 1, option_ids: ['tea'] }]
  }, [{ id: 'tea', label: 'Tea' }], { documentRef, statusElement: status })
  assert.equal(status.textContent, 'Loading more poll votes. 1 loaded.')
  assert.equal(root.children[0].dataset.voter, 'alice')
  assert.equal(root.children.at(-1).textContent, 'Loading more votes…')

  renderMobilePollVotesContent(root, {
    phase: 'ready', hasMore: false,
    votes: [{ voter: 'alice', voted_at: 1, option_ids: ['tea'] }, { voter: 'bob', voted_at: 2, option_ids: ['tea'] }]
  }, [{ id: 'tea', label: 'Tea' }], { documentRef, statusElement: status })
  assert.equal(status.textContent, '2 poll votes loaded.')
  assert.equal(root.children.length, 2)
})

test('poll vote cursors use deterministic code-point order for equal timestamps', () => {
  const sameTime = { voted_at: 10 }
  assert.equal(comparePollVoteCursor({ ...sameTime, voter: 'a' }, { ...sameTime, voter: 'B' }), 1)
  assert.equal(comparePollVoteCursor({ voted_at: 9, voter: 'z' }, { ...sameTime, voter: 'a' }), -1)
  assert.equal(comparePollVoteCursor({ ...sameTime, voter: 'a' }, { ...sameTime, voter: 'a' }), 0)
})

test('pages Rust voter rows by the last cursor and replaces repeated voters', async () => {
  const requests = []
  const pager = createMobilePollVotesPager({ read: async (cursor, limit) => {
    requests.push({ cursor, limit })
    return requests.length === 1
      ? { votes: [{ voter: 'alice', voted_at: 1, option_ids: ['tea'] }, { voter: 'bob', voted_at: 2, option_ids: ['coffee'] }], has_more_after: true }
      : { votes: [{ voter: 'bob', voted_at: 3, option_ids: ['tea'] }, { voter: 'carol', voted_at: 4, option_ids: ['coffee'] }], has_more_after: false }
  } })
  await pager.refresh()
  await pager.loadMore()
  assert.deepEqual(requests, [
    { cursor: null, limit: 100 },
    { cursor: { voted_at: 2, voter: 'bob' }, limit: 100 }
  ])
  assert.deepEqual(pager.snapshot().votes.map(vote => vote.voter), ['alice', 'bob', 'carol'])
  assert.deepEqual(pager.snapshot().votes[1].option_ids, ['tea'])
  assert.equal(pager.snapshot().hasMore, false)
})

test('retries a failed initial page and a failed next page', async () => {
  let calls = 0
  const pager = createMobilePollVotesPager({ read: async cursor => {
    calls++
    if (calls === 1 || calls === 3) throw new Error('relay unavailable')
    return cursor
      ? { votes: [{ voter: 'bob', voted_at: 2, option_ids: ['b'] }], has_more_after: false }
      : { votes: [{ voter: 'alice', voted_at: 1, option_ids: ['a'] }], has_more_after: true }
  } })
  await pager.retry()
  assert.equal(pager.snapshot().phase, 'failed')
  await pager.retry()
  assert.equal(pager.snapshot().phase, 'ready')
  await pager.loadMore()
  assert.equal(pager.snapshot().phase, 'more_failed')
  await pager.retry()
  assert.deepEqual(pager.snapshot().votes.map(vote => vote.voter), ['alice', 'bob'])
  assert.equal(pager.snapshot().phase, 'ready')
})

test('times out a stalled voter page and ignores its late response after retry', async () => {
  let resolveStalled
  let calls = 0
  const pager = createMobilePollVotesPager({
    requestTimeoutMs: 5,
    read: () => {
      calls++
      if (calls === 1) return new Promise(resolve => { resolveStalled = resolve })
      return Promise.resolve({ votes: [{ voter: 'current', voted_at: 2, option_ids: ['b'] }], has_more_after: false })
    }
  })

  await pager.refresh()
  assert.equal(pager.snapshot().phase, 'failed')
  assert.match(pager.snapshot().error, /timed out/)
  await pager.retry()
  resolveStalled({ votes: [{ voter: 'stale', voted_at: 1, option_ids: ['a'] }], has_more_after: false })
  await tick()
  assert.deepEqual(pager.snapshot().votes.map(vote => vote.voter), ['current'])
  assert.equal(pager.snapshot().phase, 'ready')
})

test('turns malformed Rust pages into retryable errors without discarding loaded votes', async () => {
  let calls = 0
  const pager = createMobilePollVotesPager({ read: async cursor => {
    calls++
    if (calls === 1) return { votes: [{ voter: 'alice', voted_at: 1, option_ids: ['a'] }], has_more_after: true }
    if (calls === 2) return { votes: [{ voter: 'bob', voted_at: '2', option_ids: ['b'] }], has_more_after: false }
    if (calls === 3) return { votes: [{ voter: 'bob', voted_at: 2, option_ids: ['b'] }], has_more_after: false }
    return cursor ? { votes: [], has_more_after: false } : { votes: null, has_more_after: true }
  } })

  await pager.refresh()
  await pager.loadMore()
  assert.equal(pager.snapshot().phase, 'more_failed')
  assert.match(pager.snapshot().error, /invalid voter entry/)
  assert.deepEqual(pager.snapshot().votes.map(vote => vote.voter), ['alice'])
  await pager.retry()
  assert.deepEqual(pager.snapshot().votes.map(vote => vote.voter), ['alice', 'bob'])

  await pager.refresh()
  assert.equal(pager.snapshot().phase, 'refresh_failed')
  assert.match(pager.snapshot().error, /invalid response/)
  assert.deepEqual(pager.snapshot().votes.map(vote => vote.voter), ['alice', 'bob'])
})

test('rejects unordered, repeated, oversized, or non-advancing voter pages', async () => {
  let calls = 0
  const pager = createMobilePollVotesPager({ read: async cursor => {
    calls++
    if (calls === 1) return {
      votes: [{ voter: 'bob', voted_at: 1, option_ids: [] }, { voter: 'alice', voted_at: 1, option_ids: [] }],
      has_more_after: false
    }
    if (calls === 2) return {
      votes: Array.from({ length: 101 }, (_, index) => ({
        voter: `voter-${index}`,
        voted_at: index,
        option_ids: []
      })),
      has_more_after: true
    }
    if (!cursor) return {
      votes: [{ voter: 'alice', voted_at: 1, option_ids: [] }],
      has_more_after: true
    }
    return {
      votes: [{ voter: 'alice', voted_at: 1, option_ids: [] }],
      has_more_after: false
    }
  } })

  await pager.refresh()
  assert.equal(pager.snapshot().phase, 'failed')
  assert.match(pager.snapshot().error, /cursor order/)

  await pager.retry()
  assert.equal(pager.snapshot().phase, 'failed')
  assert.match(pager.snapshot().error, /page boundary/)

  await pager.retry()
  await pager.loadMore()
  assert.equal(pager.snapshot().phase, 'more_failed')
  assert.match(pager.snapshot().error, /cursor order/)
  assert.deepEqual(pager.snapshot().votes.map(vote => vote.voter), ['alice'])
})

test('rejects an empty page that claims another page follows', async () => {
  const pager = createMobilePollVotesPager({ read: async () => ({ votes: [], has_more_after: true }) })
  await pager.refresh()
  assert.equal(pager.snapshot().phase, 'failed')
  assert.match(pager.snapshot().error, /page boundary/)
})

test('retains loaded voters and exposes retry when a later refresh fails', async () => {
  let calls = 0
  const pager = createMobilePollVotesPager({ read: async () => {
    calls++
    if (calls === 1) return { votes: [{ voter: 'alice', voted_at: 1, option_ids: ['a'] }], has_more_after: false }
    throw new Error('relay unavailable')
  } })
  await pager.refresh()
  await pager.refresh()
  const state = pager.snapshot()
  assert.equal(state.phase, 'refresh_failed')
  assert.deepEqual(state.votes.map(vote => vote.voter), ['alice'])

  const root = new Element('root')
  renderMobilePollVotesContent(root, state, [{ id: 'a', label: 'Option A' }], {
    documentRef,
    onRetry: () => {}
  })
  assert.equal(root.children[0].children[1].children[1].textContent, 'Option A')
  assert.equal(root.children[1].children[0].textContent, 'Couldn’t refresh votes.')
  assert.equal(root.children[1].children[1].textContent, 'Retry')
})

test('ignores a page that completes after the voter sheet is disposed', async () => {
  let resolve
  const changes = []
  const pager = createMobilePollVotesPager({
    read: () => new Promise(done => { resolve = done }),
    onChange: state => changes.push(state.phase)
  })
  const request = pager.refresh()
  pager.dispose()
  resolve({ votes: [{ voter: 'alice', voted_at: 1, option_ids: ['tea'] }], has_more_after: false })
  await request
  assert.deepEqual(pager.snapshot().votes, [])
  assert.deepEqual(changes, ['loading'])
})

test('a refresh supersedes an older in-flight page without allowing stale replacement', async () => {
  const resolves = []
  const pager = createMobilePollVotesPager({
    read: () => new Promise(resolve => resolves.push(resolve))
  })
  const first = pager.refresh()
  const second = pager.refresh()
  resolves[0]({ votes: [{ voter: 'stale', voted_at: 1, option_ids: [] }], has_more_after: false })
  await first
  resolves[1]({ votes: [{ voter: 'current', voted_at: 2, option_ids: [] }], has_more_after: false })
  await second
  assert.deepEqual(pager.snapshot().votes.map(vote => vote.voter), ['current'])
})

test('releases a stale read so the pager can resume if its view becomes current again', async () => {
  let current = true
  let finishStaleRead
  let calls = 0
  const pager = createMobilePollVotesPager({
    isCurrent: () => current,
    read: () => {
      calls++
      if (calls === 1) return new Promise(resolve => { finishStaleRead = resolve })
      return Promise.resolve({ votes: [{ voter: 'current', voted_at: 2, option_ids: [] }], has_more_after: false })
    }
  })

  const staleRefresh = pager.refresh()
  current = false
  finishStaleRead({ votes: [{ voter: 'stale', voted_at: 1, option_ids: [] }], has_more_after: true })
  await staleRefresh
  assert.deepEqual(pager.snapshot().votes, [])

  current = true
  await pager.refresh()
  assert.deepEqual(pager.snapshot().votes.map(vote => vote.voter), ['current'])
})

test('renders retry, empty, and voter choice rows', async () => {
  const root = new Element('root')
  const base = { documentRef, onRetry: () => {}, onLoadMore: () => {} }
  renderMobilePollVotesContent(root, { phase: 'failed', votes: [] }, [], base)
  assert.equal(root.children[0].children[1].textContent, 'Retry')
  renderMobilePollVotesContent(root, { phase: 'ready', votes: [] }, [], base)
  assert.equal(root.children[0].textContent, 'No votes yet.')
  renderMobilePollVotesContent(root, {
    phase: 'ready', hasMore: true,
    votes: [{ voter: 'alice', voted_at: 1, option_ids: ['tea'] }]
  }, [{ id: 'tea', label: 'Tea' }], {
    ...base,
    formatPubkey: () => 'Alice',
    profileFor: async () => null
  })
  assert.equal(root.children[0].children[1].children[0].textContent, 'Alice')
  assert.equal(root.children[0].children[1].children[1].textContent, 'Tea')
  assert.equal(root.children[1].textContent, 'Load more votes')
  root.children[1].click()
  await tick()
})

test('renders distinct voters and each voter’s selected choices', () => {
  const root = new Element('root')
  renderMobilePollVotesContent(root, {
    phase: 'ready',
    votes: [
      { voter: 'alice', voted_at: 1, option_ids: ['tea'] },
      { voter: 'bob', voted_at: 2, option_ids: ['coffee', 'tea'] }
    ]
  }, [{ id: 'tea', label: 'Tea' }, { id: 'coffee', label: 'Coffee' }], {
    documentRef,
    pubkey: 'alice',
    formatPubkey: voter => voter === 'bob' ? 'Bob' : 'Alice'
  })

  assert.equal(root.children.length, 2)
  assert.deepEqual(root.children.map(row => row.dataset.voter), ['alice', 'bob'])
  assert.deepEqual(root.children.map(row => row.children[1].children[0].textContent), ['You', 'Bob'])
  assert.deepEqual(root.children.map(row => row.children[1].children[1].textContent), ['Tea', 'Coffee, Tea'])
})
