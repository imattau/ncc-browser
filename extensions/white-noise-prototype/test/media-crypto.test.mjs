import assert from 'node:assert/strict'
import { test } from 'node:test'
import { deriveMediaFileKey as deriveReference, encryptMediaFile as encryptReference, decryptMediaFile as decryptReference } from '@internet-privacy/marmot-ts/core'
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex } from '@noble/hashes/utils.js'
import { decryptMediaFile, deriveMediaFileKey, encryptMediaFile } from '../media-crypto.js'

const mediaSecret = Uint8Array.from({ length: 32 }, (_, index) => index + 1)
const plaintext = new TextEncoder().encode('Marmot media interoperability 🌿')
const fields = {
  plaintextSha256: bytesToHex(sha256(plaintext)),
  mediaType: 'IMAGE/JPG; charset=binary',
  filename: 'garden.jpg',
  dim: '640x480',
  thumbhash: 'AQA'
}

test('derives the same file key as MarmotTS', () => {
  assert.deepEqual(deriveMediaFileKey(mediaSecret, fields), deriveReference(mediaSecret, fields))
})

test('round trips extension ciphertext through MarmotTS and vice versa', () => {
  const key = deriveMediaFileKey(mediaSecret, fields)
  const referenceKey = deriveReference(mediaSecret, fields)
  const local = encryptMediaFile(plaintext, key, fields)
  const reference = encryptReference(plaintext, referenceKey, fields)
  assert.deepEqual(decryptReference(local.encrypted, referenceKey, local.attachment), plaintext)
  assert.deepEqual(decryptMediaFile(reference.encrypted, key, reference.attachment), plaintext)
  assert.equal(local.attachment.mediaType, 'image/jpeg')
  assert.equal(reference.attachment.mediaType, local.attachment.mediaType)
})

test('checks ciphertext integrity and rejects a mismatched key', () => {
  const key = deriveMediaFileKey(mediaSecret, fields)
  const { encrypted, attachment } = encryptMediaFile(plaintext, key, fields)
  const damaged = encrypted.slice()
  damaged[0] ^= 1
  assert.throws(() => decryptMediaFile(damaged, key, attachment), /ciphertext hash does not match/)
  assert.throws(() => decryptMediaFile(encrypted, new Uint8Array(32), attachment), /did not authenticate/)
})
