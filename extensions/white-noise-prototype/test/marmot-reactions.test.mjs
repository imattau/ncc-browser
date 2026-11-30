import test from 'node:test'
import assert from 'node:assert/strict'
import { summarizeMarmotReactions } from '../marmot-reactions.js'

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
