import test from 'node:test'
import assert from 'node:assert/strict'
import { projectMarmotPoll, summarizeMarmotReactions } from '../marmot-reactions.js'
import { summarizeReactions } from '../message-reactions.js'

test('projects MarmotApp reaction counts and viewer state', () => {
  assert.deepEqual(summarizeMarmotReactions({
    by_emoji: { '😂': ['a'.repeat(64), 'b'.repeat(64)], '❤️': ['c'.repeat(64)], '🎉': [] }
  }, 'A'.repeat(64)), [
    { emoji: '❤️', count: 1, reacted: false, reactors: ['c'.repeat(64)] },
    { emoji: '😂', count: 2, reacted: true, reactors: ['a'.repeat(64), 'b'.repeat(64)] }
  ])
})

test('handles absent and malformed reaction summaries', () => {
  assert.deepEqual(summarizeMarmotReactions(null, 'a'.repeat(64)), [])
  assert.deepEqual(summarizeMarmotReactions({ by_emoji: { '👍': null } }, 'a'.repeat(64)), [])
})

test('compatibility reaction projection exposes unique reactor identities', () => {
  const targetId = 'f'.repeat(64)
  const alice = 'a'.repeat(64)
  const bob = 'b'.repeat(64)
  const history = [
    { id: '1'.repeat(64), pubkey: bob, kind: 7, content: '❤️', tags: [['e', targetId]] },
    { id: '2'.repeat(64), pubkey: alice, kind: 7, content: '❤️', tags: [['e', targetId]] },
    { id: '3'.repeat(64), pubkey: alice, kind: 7, content: '❤️', tags: [['e', targetId]] }
  ]
  assert.deepEqual(summarizeReactions(history, targetId, alice), [
    { emoji: '❤️', count: 2, reacted: true, reactors: [alice, bob] }
  ])
})

test('projects MDK poll results, local selection, and lifecycle state', () => {
  assert.deepEqual(projectMarmotPoll({
    options: [{ id: '0', label: 'Tea', votes: 3 }, { id: '1', label: 'Coffee', votes: 2 }],
    poll_type: 'multiple_choice',
    participants: 4,
    local_selection: ['1'],
    open: false
  }), {
    options: [{ id: '0', label: 'Tea', votes: 3 }, { id: '1', label: 'Coffee', votes: 2 }],
    type: 'multiplechoice',
    participants: 4,
    myVote: ['1'],
    open: false
  })
  assert.equal(projectMarmotPoll(null), null)
})
