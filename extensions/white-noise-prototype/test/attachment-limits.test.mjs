import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { attachmentLimitError, attachmentSelectionNotice, isAttachmentSelectionNotice, isValidAttachmentFileName, MAX_ATTACHMENT_BYTES, MAX_COMPATIBILITY_ATTACHMENT_BYTES, MAX_COMPATIBILITY_ENCRYPTED_ATTACHMENT_BYTES, MAX_MESSAGE_ATTACHMENT_BYTES, MEDIA_ENCRYPTION_OVERHEAD_BYTES, selectAttachmentsWithinBudget } from '../attachment-limits.js'

const file = (name, size) => ({ name, size })

test('panel wires the composer attachment handler to the budget selector', () => {
  const panel = readFileSync(new URL('../panel.js', import.meta.url), 'utf8')
  const imports = panel.match(/import\s*\{([^}]*)\}\s*from\s*['"]\.\/attachment-limits\.js['"]/s)?.[1] || ''
  assert.match(imports, /\bselectAttachmentsWithinBudget\b/)
  assert.match(panel, /selectAttachmentsWithinBudget\(pendingAttachments,\s*\[\.\.\.files\],\s*maxAttachmentBytes\)/)
})

test('attachment picker enforces the shared count, per-file, and 25 MB message budgets', () => {
  assert.equal(MAX_COMPATIBILITY_ATTACHMENT_BYTES + MEDIA_ENCRYPTION_OVERHEAD_BYTES, MAX_COMPATIBILITY_ENCRYPTED_ATTACHMENT_BYTES)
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

test('attachment selection notices clear for a valid boundary file and do not claim other errors', () => {
  const rejected = selectAttachmentsWithinBudget([], [file('over limit.txt', MAX_ATTACHMENT_BYTES + 1)])
  const accepted = selectAttachmentsWithinBudget([], [file('at limit.txt', MAX_ATTACHMENT_BYTES)])
  const rustMaximum = selectAttachmentsWithinBudget([], [file('rust maximum.txt', MAX_ATTACHMENT_BYTES)])
  const compatibilityMaximum = selectAttachmentsWithinBudget([], [file('compatibility maximum.txt', MAX_COMPATIBILITY_ATTACHMENT_BYTES)], MAX_COMPATIBILITY_ATTACHMENT_BYTES)
  const compatibilityOverLimit = selectAttachmentsWithinBudget([], [file('ciphertext over limit.txt', MAX_ATTACHMENT_BYTES)], MAX_COMPATIBILITY_ATTACHMENT_BYTES)
  const notice = attachmentSelectionNotice(rejected)
  assert.ok(notice)
  assert.equal(isAttachmentSelectionNotice(notice), true)
  assert.equal(attachmentSelectionNotice(accepted), null)
  assert.equal(rustMaximum.accepted.length, 1)
  assert.equal(compatibilityMaximum.accepted.length, 1)
  assert.equal(compatibilityOverLimit.accepted.length, 0)
  assert.match(attachmentLimitError(compatibilityOverLimit.rejected, MAX_COMPATIBILITY_ATTACHMENT_BYTES), /25 MB or smaller/)
  assert.equal(isAttachmentSelectionNotice('The relay is unavailable.'), false)
})

test('attachment names match the Rust UTF-8 filename contract', () => {
  assert.equal(isValidAttachmentFileName('a'), true)
  assert.equal(isValidAttachmentFileName('a'.repeat(255)), true)
  assert.equal(isValidAttachmentFileName('a'.repeat(256)), false)
  assert.equal(isValidAttachmentFileName('é'.repeat(127) + 'a'), true)
  assert.equal(isValidAttachmentFileName('é'.repeat(128)), false)
  assert.equal(isValidAttachmentFileName('bad\0name.txt'), false)
  assert.equal(isValidAttachmentFileName('\ud800'), false)
  assert.equal(isValidAttachmentFileName(''), false)
})

test('attachment picker rejects invalid names before adding them to the composer', () => {
  const valid = file('good.txt', 2)
  const invalid = file('é'.repeat(128), 3)
  const selection = selectAttachmentsWithinBudget([], [valid, invalid])
  assert.deepEqual(selection.accepted, [valid])
  assert.deepEqual(selection.rejected, [invalid])
  assert.deepEqual(selection.invalidNames, [invalid])
  assert.equal(selection.totalBytes, 2)
  assert.match(attachmentLimitError([invalid]), /invalid file name/)
})
