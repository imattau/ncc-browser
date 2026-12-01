import test from 'node:test'
import assert from 'node:assert/strict'
import { attachmentLimitError, MAX_ATTACHMENT_BYTES, MAX_MESSAGE_ATTACHMENT_BYTES, selectAttachmentsWithinBudget } from '../attachment-limits.js'

const file = (name, size) => ({ name, size })

test('attachment picker enforces the shared count, per-file, and 25 MB message budgets', () => {
  const selected = selectAttachmentsWithinBudget([file('existing', 6 * 1024 * 1024)], [
    file('too much remaining', 20 * 1024 * 1024),
    file('fits remaining', 19 * 1024 * 1024),
    file('too large', MAX_ATTACHMENT_BYTES + 1)
  ])
  assert.deepEqual(selected.accepted.map(item => item.name), ['existing', 'fits remaining'])
  assert.deepEqual(selected.rejected.map(item => item.name), ['too much remaining', 'too large'])
  assert.equal(selected.totalBytes, 25 * 1024 * 1024)
  assert.equal(selected.totalBytes, MAX_MESSAGE_ATTACHMENT_BYTES)
  assert.match(attachmentLimitError(Array.from({ length: 11 }, () => file('small', 1))), /up to 10/)
  assert.match(attachmentLimitError([file('large', MAX_ATTACHMENT_BYTES + 1)]), /25 MB or smaller/)
  assert.match(attachmentLimitError([file('empty', 0)]), /Empty attachments/)
  assert.match(attachmentLimitError([file('one', 13 * 1024 * 1024), file('two', 13 * 1024 * 1024)]), /25 MB or less per message/)
})
