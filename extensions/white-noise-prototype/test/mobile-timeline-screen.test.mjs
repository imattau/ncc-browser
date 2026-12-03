import test from 'node:test'
import assert from 'node:assert/strict'
import { projectMobileTimeline } from '../mobile-timeline-screen.js'

function message(id, pubkey, created_at, content, kind = 9, tags = []) {
  return { id, pubkey, created_at, content, kind, tags }
}

const createMessageItem = (rumor, _history, _group, decoration) => ({
  key: rumor.id,
  className: 'message-bubble',
  parts: [{ name: 'decoration', signature: JSON.stringify(decoration), render() {} }]
})

test('mobile timeline groups sender runs and inserts one day separator per local day', () => {
  const history = [
    message('older', 'a'.repeat(64), 1_700_000_000, 'one'),
    message('newer', 'a'.repeat(64), 1_700_000_060, 'two'),
    message('other', 'b'.repeat(64), 1_700_000_070, 'three')
  ]
  const { items, visibleHistory, orderedMatches } = projectMobileTimeline({
    allHistory: history,
    history,
    group: { conversationKind: 'Group' },
    selfPubkey: 'c'.repeat(64),
    createMessageItem
  })
  assert.equal(visibleHistory.length, 3)
  assert.deepEqual(orderedMatches.map(item => item.id), ['other', 'newer', 'older'])
  assert.equal(items.filter(item => item.className === 'message-day-separator').length, 1)
  assert.equal(items[1].key, 'other')
  assert.equal(items[2].key, 'newer')
  assert.equal(items[3].key, 'older')
  assert.deepEqual(JSON.parse(items[2].parts[0].signature), { showName: true, showAvatar: false, startsRun: true })
  assert.deepEqual(JSON.parse(items[3].parts[0].signature), { showName: false, showAvatar: true, startsRun: false })
})

test('mobile timeline preserves search, sending suppression, pending rows, and empty copy', () => {
  const history = [
    message('text', 'a'.repeat(64), 1_700_000_000, 'Needle here'),
    message('file', 'a'.repeat(64), 1_700_000_060, 'Attachment', 9, [['imeta', 'filename report.pdf']]),
    message('poll', 'b'.repeat(64), 1_700_000_070, 'Question', 1068, [['option', '1', 'Needle option']]),
    message('hidden', 'b'.repeat(64), 1_700_000_080, 'unrelated')
  ]
  const pending = [{ key: 'pending', text: 'Pending send', status: 'queued', attachments: [] }]
  const getMediaAttachments = tags => tags.some(tag => tag.includes('filename report.pdf')) ? [{ filename: 'report.pdf' }] : []
  const result = projectMobileTimeline({
    allHistory: history,
    history,
    group: { conversationKind: 'Direct' },
    selfPubkey: 'c'.repeat(64),
    query: 'needle',
    getMediaAttachments,
    sendingIds: new Set(['text']),
    pending,
    createMessageItem
  })
  assert.deepEqual(result.orderedMatches.map(item => item.id), ['poll', 'text'])
  assert.deepEqual(result.items.filter(item => item.className === 'message-bubble').map(item => item.key), ['poll', 'text'])

  const byFilename = projectMobileTimeline({
    allHistory: history,
    history,
    group: {},
    selfPubkey: 'c'.repeat(64),
    query: 'report.pdf',
    getMediaAttachments,
    createMessageItem
  })
  assert.deepEqual(byFilename.orderedMatches.map(item => item.id), ['file'])

  const queued = projectMobileTimeline({
    allHistory: [], history: [], group: {}, selfPubkey: 'c'.repeat(64), pending, createMessageItem
  })
  assert.deepEqual(queued.items.map(item => item.key), ['pending'])
  const noMatches = projectMobileTimeline({
    allHistory: history, history, group: {}, selfPubkey: 'c'.repeat(64), query: 'absent', createMessageItem
  })
  assert.equal(noMatches.items[0].className, 'message-empty')
  assert.equal(noMatches.items[0].parts[0].signature, 'No messages match this search.')
})

test('mobile timeline distinguishes expired history from a new conversation', () => {
  const expired = projectMobileTimeline({
    allHistory: [message('expired', 'a', 1_700_000_000, 'old')],
    history: [], group: {}, selfPubkey: 'b', isExpiredHistory: true, createMessageItem
  })
  const fresh = projectMobileTimeline({ allHistory: [], history: [], group: {}, selfPubkey: 'b', createMessageItem })
  assert.match(expired.items[0].parts[0].signature, /disappearing-message timer/)
  assert.match(fresh.items[0].parts[0].signature, /No messages yet/)
})
