import test from 'node:test'
import assert from 'node:assert/strict'
import { projectMarmotPoll, summarizeMarmotReactions } from '../marmot-reactions.js'

test('projects MarmotApp reaction counts and viewer state', () => {
  assert.deepEqual(summarizeMarmotReactions({
    by_emoji: { '😂': ['a'.repeat(64), 'b'.repeat(64)], '❤️': ['c'.repeat(64)], '🎉': [] }
  }, 'A'.repeat(64)), [
    { emoji: '❤️', count: 1, reacted: false },
    { emoji: '😂', count: 2, reacted: true }
  ])
})

test('handles absent and malformed reaction summaries', () => {
  assert.deepEqual(summarizeMarmotReactions(null, 'a'.repeat(64)), [])
  assert.deepEqual(summarizeMarmotReactions({ by_emoji: { '👍': null } }, 'a'.repeat(64)), [])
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
