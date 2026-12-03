import assert from 'node:assert/strict'
import test from 'node:test'
import { messageDeliveryCopy } from '../message-delivery-copy.js'

const textEntry = { attachments: [], group: { name: 'Team' }, reply: null }
const attachmentEntry = { ...textEntry, attachments: [{}] }
const rustTextEntry = { ...textEntry, group: { ...textEntry.group, marmotApp: true } }
const rustAttachmentEntry = { ...attachmentEntry, group: { ...attachmentEntry.group, marmotApp: true } }

test('pending Rust text is reported from its disposition even without a message id', () => {
  assert.deepEqual(messageDeliveryCopy(rustTextEntry, {
    saved: false, acceptDisposition: 'accepted_pending', published: 0
  }), { text: 'Message queued; delivery is pending.', error: false })
})

test('unknown Rust text delivery asks the user to check before retrying even without an id', () => {
  assert.deepEqual(messageDeliveryCopy(rustTextEntry, {
    saved: false, acceptDisposition: 'completion_unknown', published: 0
  }), {
    text: 'Couldn’t confirm message delivery. Check the chat before retrying.',
    error: true
  })
})

test('attachment delivery uses the same pending and unknown distinctions', () => {
  assert.equal(messageDeliveryCopy(rustAttachmentEntry, {
    saved: false, acceptDisposition: 'accepted_pending'
  }).text, 'Attachment queued; delivery is pending.')
  assert.equal(messageDeliveryCopy(rustAttachmentEntry, {
    saved: false, acceptDisposition: 'completion_unknown'
  }).text, 'Couldn’t confirm attachment delivery. Check the chat before retrying.')
})

test('published attachment feedback reports the relay acceptance count', () => {
  assert.deepEqual(messageDeliveryCopy(rustAttachmentEntry, {
    saved: true, acceptDisposition: 'published', published: 2
  }), { text: 'Attachment sent; 2 relays accepted it.', error: false })
})

test('unknown Rust delivery dispositions never fall through to sent copy', () => {
  assert.deepEqual(messageDeliveryCopy(rustTextEntry, { saved: true }), {
    text: 'Delivery status is unavailable. Check the chat before retrying.',
    error: true
  })
  assert.deepEqual(messageDeliveryCopy(rustAttachmentEntry, {
    saved: true, acceptDisposition: 'future_status'
  }), {
    text: 'Delivery status is unavailable. Check the chat before retrying.',
    error: true
  })
})

test('published Rust sends without a message id ask for refresh instead of retry', () => {
  assert.deepEqual(messageDeliveryCopy(rustTextEntry, {
    saved: false, acceptDisposition: 'published', published: 1
  }), {
    text: 'Message was sent but could not be saved on this device. Refresh the chat before retrying.',
    error: true
  })
})

test('compatibility sends retain their existing confirmation copy without Rust dispositions', () => {
  assert.deepEqual(messageDeliveryCopy(textEntry, { saved: true }), { text: 'Message sent.', error: false })
})

test('account-backed delivery copy describes outcomes without naming the runtime', () => {
  const outcomes = [
    [rustTextEntry, { queuedDelivery: { accepted: false }, id: 'queued' }],
    [null, { saved: false, acceptDisposition: 'accepted_pending' }],
    [null, { saved: false, acceptDisposition: 'completion_unknown' }],
    [null, { saved: true, acceptDisposition: 'future_status' }],
    [null, { saved: false, acceptDisposition: 'published', published: 1 }],
    [null, { saved: true, acceptDisposition: 'published', published: 1 }]
  ]
  for (const [entry, result] of outcomes) {
    const copy = messageDeliveryCopy(entry || rustTextEntry, result)
    assert.equal(copy.text.includes('MarmotApp'), false, copy.text)
  }
})
