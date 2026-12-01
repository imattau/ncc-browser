import test from 'node:test'
import assert from 'node:assert/strict'
import { nextPollClosingTime, projectPollView } from '../poll-projection.js'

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
