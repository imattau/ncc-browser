import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  decodeEncryptedMediaPolicyV2 as decodeReference,
  encodeEncryptedMediaPolicyV2 as encodeReference,
  encryptedMediaBlossomDefaultV2 as defaultReference
} from '@internet-privacy/marmot-ts/core'
import {
  decodeEncryptedMediaPolicyV2,
  encodeEncryptedMediaPolicyV2,
  encryptedMediaBlossomDefaultV2
} from '../media-policy.js'

test('matches MarmotTS policy bytes and projection', () => {
  const endpoints = ['https://media.example', 'https://backup.example:8443/blobs/']
  const expected = defaultReference(endpoints)
  const policy = encryptedMediaBlossomDefaultV2(endpoints)
  assert.deepEqual(policy, expected)
  assert.deepEqual(encodeEncryptedMediaPolicyV2(policy), encodeReference(expected))
  assert.deepEqual(decodeEncryptedMediaPolicyV2(encodeEncryptedMediaPolicyV2(policy)), decodeReference(encodeReference(expected)))
})

test('normalizes and deduplicates producer policy values', () => {
  const policy = {
    mediaFormat: ' encrypted-media-v2 ',
    allowedLocatorKinds: [' BLOSSOM-V1 ', 'blossom-v1'],
    defaultBlobEndpoints: [
      { locatorKind: 'BLOSSOM-V1', baseUrl: 'https://MEDIA.example:443/' },
      { locatorKind: 'blossom-v1', baseUrl: 'https://media.example/' }
    ]
  }
  assert.deepEqual(encryptedMediaBlossomDefaultV2(['https://MEDIA.example:443']), defaultReference(['https://MEDIA.example:443']))
  const normalized = decodeEncryptedMediaPolicyV2(encodeEncryptedMediaPolicyV2(policy))
  assert.deepEqual(normalized.allowedLocatorKinds, ['blossom-v1'])
  assert.deepEqual(normalized.defaultBlobEndpoints, [{ locatorKind: 'blossom-v1', baseUrl: 'https://media.example/' }])
})

test('rejects noncanonical policy bytes and invalid producer endpoints', () => {
  const bytes = encodeEncryptedMediaPolicyV2(encryptedMediaBlossomDefaultV2(['https://media.example']))
  assert.throws(() => decodeEncryptedMediaPolicyV2(Uint8Array.from([...bytes, 0])), /trailing bytes/)
  assert.throws(() => encryptedMediaBlossomDefaultV2(['https://user@media.example']), /invalid media endpoint/)
  assert.throws(() => encryptedMediaBlossomDefaultV2(['ftp://media.example']), /invalid media endpoint/)
})
