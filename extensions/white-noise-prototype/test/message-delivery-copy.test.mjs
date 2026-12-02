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
  }), { text: 'Message accepted by MarmotApp; relay delivery is pending.', error: false })
})

test('unknown Rust text delivery asks the user to check before retrying even without an id', () => {
  assert.deepEqual(messageDeliveryCopy(rustTextEntry, {
    saved: false, acceptDisposition: 'completion_unknown', published: 0
  }), {
    text: 'MarmotApp could not confirm message delivery. Check the chat before retrying.',
    error: true
  })
})

test('attachment delivery uses the same pending and unknown distinctions', () => {
  assert.equal(messageDeliveryCopy(rustAttachmentEntry, {
    saved: false, acceptDisposition: 'accepted_pending'
  }).text, 'Attachment accepted by MarmotApp; relay delivery is pending.')
  assert.equal(messageDeliveryCopy(rustAttachmentEntry, {
    saved: false, acceptDisposition: 'completion_unknown'
  }).text, 'MarmotApp could not confirm attachment delivery. Check the chat before retrying.')
})

test('published attachment feedback reports the relay acceptance count', () => {
  assert.deepEqual(messageDeliveryCopy(rustAttachmentEntry, {
    saved: true, acceptDisposition: 'published', published: 2
  }), { text: 'Attachment sent; 2 relays accepted it.', error: false })
})

test('unknown Rust delivery dispositions never fall through to sent copy', () => {
  assert.deepEqual(messageDeliveryCopy(rustTextEntry, { saved: true }), {
    text: 'MarmotApp returned an unrecognized message delivery status. Check the chat before retrying.',
    error: true
  })
  assert.deepEqual(messageDeliveryCopy(rustAttachmentEntry, {
    saved: true, acceptDisposition: 'future_status'
  }), {
    text: 'MarmotApp returned an unrecognized attachment delivery status. Check the chat before retrying.',
    error: true
  })
})

test('published Rust sends without a message id ask for refresh instead of retry', () => {
  assert.deepEqual(messageDeliveryCopy(rustTextEntry, {
    saved: false, acceptDisposition: 'published', published: 1
  }), {
    text: 'MarmotApp confirmed message publication but returned no local message id. Refresh the chat before retrying.',
    error: true
  })
})

test('compatibility sends retain their existing confirmation copy without Rust dispositions', () => {
  assert.deepEqual(messageDeliveryCopy(textEntry, { saved: true }), { text: 'Message sent.', error: false })
})
