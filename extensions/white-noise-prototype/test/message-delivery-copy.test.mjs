import assert from 'node:assert/strict'
import test from 'node:test'
import { messageDeliveryCopy } from '../message-delivery-copy.js'

const textEntry = { attachments: [], group: { name: 'Team' }, reply: null }
const attachmentEntry = { ...textEntry, attachments: [{}] }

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
