import test from 'node:test'
import assert from 'node:assert/strict'
import { projectMarmotTimelineRow } from '../marmot-timeline-projection.js'

test('timeline rows preserve the common conversation and media message shape', () => {
  const row = {
    message_id_hex: '01ab', sender: 'pubkey', kind: 1068, plaintext: 'Lunch?',
    tags: [['option', '0', 'Soup']], timeline_at: 123, source_epoch: 7,
    retention_expires_at: 456, deleted: false, invalidation_status: null,
    reactions: { by_emoji: { '👍': ['pubkey'] } }, poll: { participants: 1 }
  }
  assert.deepEqual(projectMarmotTimelineRow(row), {
    id: '01ab', pubkey: 'pubkey', kind: 1068, content: 'Lunch?',
    tags: [['option', '0', 'Soup']], created_at: 123, source_epoch: 7,
    retention_expires_at: 456, sticker: null, deleted: false, invalidated: false,
    invalidationStatus: null,
    marmotReactions: { by_emoji: { '👍': ['pubkey'] } }, marmotPoll: { participants: 1 }
  })
})

test('timeline rows default optional tags, reactions, and poll projections', () => {
  assert.deepEqual(projectMarmotTimelineRow({
    message_id_hex: '02', sender: 'pubkey', kind: 9, plaintext: 'Hi', sticker: '👋', timeline_at: 10
  }), {
    id: '02', pubkey: 'pubkey', kind: 9, content: 'Hi', tags: [],
    created_at: 10, source_epoch: undefined, sticker: '👋', retention_expires_at: undefined,
    deleted: undefined, invalidated: false, invalidationStatus: null, marmotReactions: null, marmotPoll: null
  })
})

test('timeline projection preserves local failed-publish status for its recovery action', () => {
  const projected = projectMarmotTimelineRow({
    message_id_hex: 'failed', sender: 'pubkey', kind: 9, plaintext: 'Not sent', timeline_at: 10,
    invalidation_status: 'local_publish_failed'
  })
  assert.equal(projected.invalidated, true)
  assert.equal(projected.invalidationStatus, 'local_publish_failed')
})
