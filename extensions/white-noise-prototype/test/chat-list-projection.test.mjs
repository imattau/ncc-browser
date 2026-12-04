import test from 'node:test'
import assert from 'node:assert/strict'
import { hasOptimisticPendingSend, marmotChatPreview, marmotLatestMessageDeliveryByGroup, marmotPresentationTitle, pendingMarmotMessageIds, pendingSendForChat, projectCompatibilityChat, projectMarmotAppChat, rememberPendingSend } from '../chat-list-projection.js'

test('compatibility chat projection presents latest message, member count, and local state', () => {
  const group = {
    idStr: '01ab', status: 'active',
    snapshot: { id: new Uint8Array([1]), epoch: 12n, members: ['a', 'b'], groupData: { name: 'Room' } }
  }
  const history = [
    { id: 'poll', kind: 1068, content: 'Lunch?', created_at: 10 },
    { id: 'old', kind: 9, content: 'Earlier', created_at: 9 }
  ]
  const projection = projectCompatibilityChat(group, history, { pinned: true, folderId: 'friends' }, 4, 3600)
  assert.equal(projection.id, group.snapshot.id)
  assert.equal(projection.idStr, '01ab')
  assert.equal(projection.name, 'Room')
  assert.equal(projection.memberCount, 2)
  assert.equal(projection.epoch, '12')
  assert.equal(projection.last.id, 'poll')
  assert.equal(projection.last.content, 'Poll: Lunch?')
  assert.equal(projection.pinned, true)
  assert.equal(projection.folderId, 'friends')
  assert.equal(projection.order, 4)
  assert.equal(projection.retentionSeconds, 3600)
})

test('compatibility chat projection also hides Rust group-system wire JSON', () => {
  const systemEvent = JSON.stringify({ v: 1, system_type: 'member_added', text: 'Member added', data: {} })
  const projection = projectCompatibilityChat({
    idStr: '02',
    snapshot: { id: new Uint8Array([2]), members: [], groupData: { name: 'Room' } }
  }, [{ id: 'event', kind: 9, content: systemEvent }], {}, 0)
  assert.equal(projection.last.content, 'Member added')
})

test('MarmotApp projection maps presentation, lifecycle, preview, and Rust chat state', () => {
  const projection = projectMarmotAppChat({
    presentation: { title: { Literal: 'Shared room' }, peer_id: 'a'.repeat(64) },
    row: {
      group_id_hex: 'aa', conversation_kind: 'group', member_count: 3,
      pending_confirmation: false, disbanding: false, archived: true,
      pinned: false, muted: true, has_unread: true, unread_mention: true,
      last_message: { message_id_hex: 'message', plaintext: 'Secret text', timeline_at: 5, delivery_state: 'pending' }
    },
    preview: { kind: 'draft', text: 'draft text', attachment_count: 0 },
    derived: { pending_send: true }
  }, { order: 2 }, 9)
  assert.equal(projection.idStr, 'aa')
  assert.equal(projection.name, 'Shared room')
  assert.equal(projection.peerPubkey, 'a'.repeat(64))
  assert.equal(projection.memberCountStable, true)
  assert.equal(projection.last.content, 'Secret text')
  assert.equal(projection.last.deliveryState, 'pending')
  assert.equal(projection.archived, true)
  assert.equal(projection.muted, true)
  assert.equal(projection.unread, true)
  assert.equal(projection.unreadMentions, true)
  assert.equal(projection.hasDraft, true)
  assert.equal(projection.pendingSend, true)
  assert.equal(projection.runtimePendingSend, true)
  assert.equal(projection.order, 2)
  assert.equal(projection.instance, null)
  assert.equal(projection.accepted, true)
  assert.equal(projectMarmotAppChat({ row: { group_id_hex: 'bb', pending_invite: true } }, {}, 0).accepted, false)
  assert.equal(projectCompatibilityChat({ idStr: '02', status: 'left', snapshot: { id: new Uint8Array([2]), members: [] } }, [], {}, 0).accepted, false)
  assert.equal(projectMarmotAppChat({ row: {} }, {}, 0), null)
})

test('pending MarmotApp timeline markers follow current Rust delivery projections', () => {
  const chats = [
    { row: { group_id_hex: '01', last_message: { message_id_hex: 'AA', delivery_state: 'pending' } } },
    { row: { group_id_hex: '02', last_message: { message_id_hex: 'bb', delivery_state: 'delivered' } } },
    { row: { group_id_hex: '03', last_message: { message_id_hex: 'cc', delivery_state: 'failed' } } },
    { row: { group_id_hex: '04', last_message: { delivery_state: 'pending' } } },
  ]
  assert.deepEqual([...pendingMarmotMessageIds(chats)], ['aa'])
  assert.deepEqual(marmotLatestMessageDeliveryByGroup(chats).get('02'), {
    messageId: 'bb', deliveryState: 'delivered'
  })
  assert.deepEqual([...pendingMarmotMessageIds(null)], [])
})

test('pending-send folder state includes the live outbox without losing Rust delivery state', () => {
  const chat = { runtimePendingSend: false, pendingSend: false }
  assert.equal(pendingSendForChat(chat, 1), true)
  assert.equal(pendingSendForChat(chat, 0), false)
  assert.equal(pendingSendForChat({ runtimePendingSend: true }, 0), true)
})

test('optimistic pending-send state bridges Rust send acceptance to chat projection', () => {
  const pending = new Map()
  rememberPendingSend(pending, 'AA', 'MESSAGE')
  const stale = { idStr: 'aa', runtimePendingSend: false, last: { id: 'older' } }
  assert.equal(hasOptimisticPendingSend(pending, stale), true)

  const rustPending = { ...stale, runtimePendingSend: true }
  assert.equal(hasOptimisticPendingSend(pending, rustPending), false)
  assert.equal(pending.has('aa'), false)

  rememberPendingSend(pending, 'aa', 'message-2')
  assert.equal(hasOptimisticPendingSend(pending, { ...stale, last: { id: 'MESSAGE-2' } }), false)
  assert.equal(pending.has('aa'), false)
})

test('MarmotApp titles accept known structured Rust variants and safe fallbacks', () => {
  assert.equal(marmotPresentationTitle('Title'), 'Title')
  assert.equal(marmotPresentationTitle({ literal: 'lower' }), 'lower')
  assert.equal(marmotPresentationTitle({ UnnamedGroup: {} }), 'Group')
  assert.equal(marmotPresentationTitle({ unknown: true }), '')
})

test('MarmotApp chat previews show group-system text instead of its wire JSON', () => {
  const wire = JSON.stringify({ v: 1, system_type: 'member_added', text: 'Member added', data: {} })
  assert.equal(marmotChatPreview(wire), 'Member added')
  assert.equal(marmotChatPreview(JSON.stringify({ v: 1, system_type: 'group_disbanded', data: {} })), 'Group disbanded')
  assert.equal(marmotChatPreview('{"system_type":"unknown"}'), '{"system_type":"unknown"}')
  assert.equal(marmotChatPreview('A normal message'), 'A normal message')
})
