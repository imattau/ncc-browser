import assert from 'node:assert/strict'
import test from 'node:test'
import { messageDeliveryCopy } from '../message-delivery-copy.js'

const textEntry = { attachments: [], group: { name: 'Team' }, reply: null }
const attachmentEntry = { ...textEntry, attachments: [{}] }
const rustTextEntry = { ...textEntry, group: { ...textEntry.group, marmotApp: true } }
const rustAttachmentEntry = { ...attachmentEntry, group: { ...attachmentEntry.group, marmotApp: true } }

test('plain text accepted while relay delivery is pending is not reported as sent', () => {
  assert.deepEqual(messageDeliveryCopy(textEntry, {
    saved: true, acceptDisposition: 'accepted_pending', published: 0
  }), { text: 'Message saved; relay delivery is pending.', error: false })
})

test('unknown plain text delivery asks the user to check before retrying', () => {
  assert.deepEqual(messageDeliveryCopy(textEntry, {
    saved: true, acceptDisposition: 'completion_unknown', published: 0
  }), {
    text: 'MarmotApp could not confirm message delivery. Check the chat before retrying.',
    error: true
  })
})

test('attachment delivery uses the same pending and unknown distinctions', () => {
  assert.equal(messageDeliveryCopy(attachmentEntry, {
    saved: true, acceptDisposition: 'accepted_pending'
  }).text, 'Attachment saved; relay delivery is pending.')
  assert.equal(messageDeliveryCopy(attachmentEntry, {
    saved: true, acceptDisposition: 'completion_unknown'
  }).text, 'MarmotApp could not confirm attachment delivery. Check the chat before retrying.')
})

test('published attachment feedback reports the relay acceptance count', () => {
  assert.deepEqual(messageDeliveryCopy(attachmentEntry, {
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

test('compatibility sends retain their existing confirmation copy without Rust dispositions', () => {
  assert.deepEqual(messageDeliveryCopy(textEntry, { saved: true }), { text: 'Message sent.', error: false })
})
