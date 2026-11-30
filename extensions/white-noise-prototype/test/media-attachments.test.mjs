import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  canonicalizeMimeType as canonicalizeReference,
  encodeMediaImetaTag as encodeReference,
  getMediaAttachmentOutcomes as outcomesReference,
  getMediaAttachments as attachmentsReference
} from '@internet-privacy/marmot-ts/core'
import {
  canonicalizeMediaType,
  encodeMediaImetaTag,
  getMediaAttachmentOutcomes,
  getMediaAttachments,
  parseMediaAttachment
} from '../media-attachments.js'

const attachment = {
  version: 'encrypted-media-v2',
  locators: [{ kind: 'blossom-v1', value: 'https://media.example/file' }, { kind: 'other', value: 'https://backup.example/file' }],
  ciphertextSha256: '11'.repeat(32),
  plaintextSha256: '22'.repeat(32),
  nonce: '33'.repeat(12),
  mediaType: 'image/jpeg',
  filename: 'photo.jpg',
  dim: '800x600',
  thumbhash: 'AQA'
}
const tag = encodeReference(attachment)

test('serializes encrypted media tags exactly like MarmotTS', () => {
  assert.deepEqual(encodeMediaImetaTag(attachment), tag)
  assert.deepEqual(encodeMediaImetaTag(attachment), encodeReference(attachment))
})

test('extracts valid attachments and keeps invalid siblings as ordered outcomes', () => {
  const tags = [['q', '44'.repeat(32)], tag, ['imeta', 'v encrypted-media-v2', 'm image/jpeg']]
  assert.deepEqual(getMediaAttachments(tags), attachmentsReference(tags))
  const ours = getMediaAttachmentOutcomes(tags)
  const reference = outcomesReference(tags)
  assert.deepEqual(ours.map(item => item.kind), reference.map(item => item.kind))
  assert.deepEqual(ours.map(item => item.attachmentIndex), reference.map(item => item.attachmentIndex))
  assert.deepEqual(ours[0].attachment, reference[0].attachment)
  assert.equal(ours[1].rejection.kind, reference[1].rejection.kind)
})

test('matches MIME canonicalization and rejects malformed or duplicate fields', () => {
  for (const value of ['IMAGE/JPG; q=1', ' text/plain ', 'application/octet-stream']) {
    assert.equal(canonicalizeMediaType(value), canonicalizeReference(value))
  }
  assert.throws(() => canonicalizeMediaType('image/invalid type'))
  assert.throws(() => parseMediaAttachment([...tag, 'm image/png']), /exactly one m/)
  assert.throws(() => parseMediaAttachment(['imeta', ...tag.slice(1, 3)]), /missing/)
})
