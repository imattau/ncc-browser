import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { afterEach, test } from 'node:test'
import { getPublicKey, verifyEvent } from 'nostr-tools'
import {
  decodeGroupBlossomImage,
  decryptGroupImage,
  encodeGroupBlossomImage,
  encryptGroupImage
} from '@internet-privacy/marmot-ts/core'
import {
  emptyGroupImageData,
  readGroupImageData,
  uploadGroupImageData
} from '../group-image.js'

const server = 'https://images.example'
const image = new TextEncoder().encode('small image fixture bytes')
const rustCodecBridge = {
  encode_group_blossom_image_v1_json(json) {
    const value = JSON.parse(json)
    const empty = !value.image_hash.length && !value.image_key.length && !value.image_nonce.length && !value.image_upload_key.length && !value.media_type
    return encodeGroupBlossomImage(empty ? { kind: 'empty' } : {
      kind: 'present', imageHash: Uint8Array.from(value.image_hash), imageKey: Uint8Array.from(value.image_key),
      imageNonce: Uint8Array.from(value.image_nonce), imageUploadKey: Uint8Array.from(value.image_upload_key), mediaType: value.media_type
    })
  },
  decode_group_blossom_image_v1_json(bytes) {
    const value = decodeGroupBlossomImage(bytes)
    return JSON.stringify({
      image_hash: [...(value.imageHash || [])], image_key: [...(value.imageKey || [])],
      image_nonce: [...(value.imageNonce || [])], image_upload_key: [...(value.imageUploadKey || [])],
      media_type: value.mediaType || '', is_present: value.kind === 'present'
    })
  }
}

afterEach(() => { delete globalThis.ncc })

test('reads and decrypts the canonical Marmot group-image component', async () => {
  const encrypted = encryptGroupImage(image, 'image/png')
  const data = encodeGroupBlossomImage(encrypted.metadata)
  globalThis.ncc = {
    blossom: {
      async groupImageRequest(request) {
        assert.equal(request.method, 'GET')
        assert.equal(request.url, `${server}/${Buffer.from(encrypted.metadata.imageHash).toString('hex')}`)
        return { status: 200, body: encrypted.ciphertext }
      }
    }
  }

  const result = await readGroupImageData(data, [server], rustCodecBridge)
  assert.equal(result.kind, 'available')
  assert.equal(result.mediaType, 'image/png')
  assert.deepEqual(result.bytes, image)
})

test('writes component bytes and upload authorization accepted by Marmot', async () => {
  let requestBody
  let requestHeaders
  globalThis.ncc = {
    blossom: {
      async groupImageRequest(request) {
        assert.equal(request.method, 'PUT')
        requestBody = request.body.slice()
        requestHeaders = request.headers
        const hash = createHash('sha256').update(requestBody).digest('hex')
        return {
          status: 201,
          body: Buffer.from(JSON.stringify({
            url: `${server}/${hash}`,
            sha256: hash,
            size: requestBody.length,
            type: 'application/octet-stream',
            uploaded: Math.floor(Date.now() / 1000)
          }))
        }
      }
    }
  }

  const data = await uploadGroupImageData(image, 'image/png', [server], rustCodecBridge)
  const metadata = decodeGroupBlossomImage(data)
  assert.equal(metadata.kind, 'present')
  assert.deepEqual(decryptGroupImage(requestBody, metadata), image)

  const event = JSON.parse(Buffer.from(requestHeaders.Authorization.slice(6), 'base64url').toString())
  assert.equal(verifyEvent(event), true)
  assert.equal(event.kind, 24242)
  assert.equal(event.pubkey, getPublicKey(metadata.imageUploadKey))
  assert.deepEqual(data, encodeGroupBlossomImage(metadata))
})

test('encodes the canonical empty image component', () => {
  assert.deepEqual(emptyGroupImageData(rustCodecBridge), encodeGroupBlossomImage({ kind: 'empty' }))
})
