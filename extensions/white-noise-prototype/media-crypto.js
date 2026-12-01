import { chacha20poly1305 } from '@noble/ciphers/chacha.js'
import { equalBytes } from '@noble/ciphers/utils.js'
import { expand as hkdfExpand } from '@noble/hashes/hkdf.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, concatBytes, hexToBytes, randomBytes } from '@noble/hashes/utils.js'
import { canonicalizeMediaType } from './media-attachments.js'

const encoder = new TextEncoder()
const separator = Uint8Array.of(0)
const versionBytes = encoder.encode('encrypted-media-v2')

function validHex(value, byteLength) { return value.length === byteLength * 2 && /^[0-9a-fA-F]+$/.test(value) }

function validateFilename(value) {
  const bytes = encoder.encode(value)
  if (bytes.length < 1 || bytes.length > 255 || value.includes('\0') || new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes) !== value) {
    throw new Error('filename must be valid UTF-8, 1..255 bytes, without NUL')
  }
}

function mediaFieldBlock(fields) {
  if (!fields.plaintextSha256) throw new Error('attachment.plaintextSha256 is required')
  if (!fields.mediaType) throw new Error('attachment.mediaType is required')
  if (!validHex(fields.plaintextSha256, 32)) throw new Error('invalid plaintext hash')
  validateFilename(fields.filename)
  return concatBytes(hexToBytes(fields.plaintextSha256), separator, encoder.encode(canonicalizeMediaType(fields.mediaType)), separator, encoder.encode(fields.filename))
}

function buildAad(fields) {
  return concatBytes(versionBytes, separator, mediaFieldBlock(fields))
}

export function deriveMediaFileKey(mediaSecret, attachment) {
  if (mediaSecret.length !== 32) throw new Error('Media exporter must contain 32 bytes')
  const info = concatBytes(versionBytes, separator, mediaFieldBlock(attachment), separator, encoder.encode('key'))
  return hkdfExpand(sha256, mediaSecret, info, 32)
}

export function encryptMediaFile(file, fileKey, fields) {
  if (!fields.plaintextSha256) throw new Error('attachment.plaintextSha256 is required')
  if (!fields.mediaType) throw new Error('attachment.mediaType is required')
  const mediaType = canonicalizeMediaType(fields.mediaType)
  if (!equalBytes(sha256(file), hexToBytes(fields.plaintextSha256))) throw new Error('plaintext hash does not match file')
  const nonce = randomBytes(12)
  const encrypted = chacha20poly1305(fileKey, nonce, buildAad({ ...fields, mediaType })).encrypt(file)
  return {
    encrypted,
    attachment: {
      version: 'encrypted-media-v2',
      locators: [],
      ciphertextSha256: bytesToHex(sha256(encrypted)),
      plaintextSha256: fields.plaintextSha256,
      nonce: bytesToHex(nonce),
      mediaType,
      filename: fields.filename,
      ...(fields.dim !== undefined ? { dim: fields.dim } : {}),
      ...(fields.thumbhash !== undefined ? { thumbhash: fields.thumbhash } : {})
    }
  }
}

function prepareDecrypt(encrypted, attachment) {
  if (!attachment.plaintextSha256) throw new Error('attachment.plaintextSha256 is required')
  if (!attachment.ciphertextSha256) throw new Error('attachment.ciphertextSha256 is required')
  if (!attachment.mediaType) throw new Error('attachment.mediaType is required')
  if (!attachment.nonce) throw new Error('attachment.nonce is required')
  if (attachment.version !== 'encrypted-media-v2') throw new Error('invalid media version')
  if (canonicalizeMediaType(attachment.mediaType) !== attachment.mediaType) throw new Error('non-canonical media type')
  if (!validHex(attachment.ciphertextSha256, 32) || !validHex(attachment.nonce, 12)) throw new Error('invalid ciphertext hash or nonce')
  const nonce = hexToBytes(attachment.nonce)
  if (nonce.length !== 12) throw new Error(`attachment.nonce must be 24 hex characters (12 bytes), got ${attachment.nonce.length} characters`)
  if (!equalBytes(sha256(encrypted), hexToBytes(attachment.ciphertextSha256))) {
    throw new Error('encrypted-media-v2 integrity check failed: ciphertext hash does not match ciphertext_sha256')
  }
  return { nonce, aad: buildAad(attachment) }
}

export function decryptMediaFile(encrypted, fileKey, attachment) {
  const { nonce, aad } = prepareDecrypt(encrypted, attachment)
  let decrypted
  try { decrypted = chacha20poly1305(fileKey, nonce, aad).decrypt(encrypted) }
  catch { throw new Error('encrypted-media-v2 decryption failed: ciphertext did not authenticate under the supplied key') }
  if (!equalBytes(sha256(decrypted), hexToBytes(attachment.plaintextSha256))) {
    throw new Error('encrypted-media-v2 integrity check failed: plaintext hash does not match plaintext_sha256')
  }
  return decrypted
}
