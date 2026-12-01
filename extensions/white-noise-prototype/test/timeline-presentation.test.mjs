import assert from 'node:assert/strict'
import test from 'node:test'
import {
  localDayKey,
  messagesShareSenderRun,
  transcriptSenderDecoration,
  usesDirectTranscriptChrome
} from '../timeline-presentation.js'

test('sender runs follow the mobile 180 second, same-day rule', () => {
  const first = { pubkey: 'A'.repeat(64), created_at: 1_800_000_000 }
  assert.equal(messagesShareSenderRun(first, { ...first, pubkey: 'a'.repeat(64), created_at: first.created_at + 180 }), true)
  assert.equal(messagesShareSenderRun(first, { ...first, created_at: first.created_at + 181 }), false)
  assert.equal(messagesShareSenderRun(first, { ...first, created_at: first.created_at + 86_400 }), false)
  assert.equal(messagesShareSenderRun(first, { ...first, pubkey: 'b'.repeat(64) }), false)
})

test('sender name starts a received group run and avatar ends it', () => {
  assert.deepEqual(transcriptSenderDecoration({
    isDirect: false,
    mine: false,
    sameSenderAsOlder: false,
    sameSenderAsNewer: true
  }), { showName: true, showAvatar: false })
  assert.deepEqual(transcriptSenderDecoration({
    isDirect: false,
    mine: false,
    sameSenderAsOlder: true,
    sameSenderAsNewer: false
  }), { showName: false, showAvatar: true })
  assert.deepEqual(transcriptSenderDecoration({
    isDirect: false,
    mine: true,
    sameSenderAsOlder: false,
    sameSenderAsNewer: false
  }), { showName: false, showAvatar: false })
})

test('direct transcript chrome uses the MDK kind or a stable two-member roster', () => {
  assert.equal(usesDirectTranscriptChrome({ conversationKind: 'Direct' }), true)
  assert.equal(usesDirectTranscriptChrome({ conversationKind: 'Group', memberCount: 2, memberCountStable: true }), true)
  assert.equal(usesDirectTranscriptChrome({ conversationKind: 'Group', memberCount: 2, memberCountStable: false }), false)
  assert.equal(usesDirectTranscriptChrome({ conversationKind: 'Group', memberCount: 3, memberCountStable: true }), false)
})

test('local day keys use the rendered client calendar date', () => {
  const date = new Date(2026, 10, 30, 23, 59)
  assert.equal(localDayKey(date), '2026-11-30')
})
