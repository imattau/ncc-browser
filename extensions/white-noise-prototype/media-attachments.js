const VERSION = 'encrypted-media-v2'
const SINGLE_FIELDS = ['v', 'ciphertext_sha256', 'plaintext_sha256', 'nonce', 'm', 'filename', 'dim', 'thumbhash']
const VALUE_FIELDS = new Set(['locator', 'ciphertext_sha256', 'plaintext_sha256', 'nonce', 'm', 'filename', 'dim', 'thumbhash'])

export class MediaAttachmentRejection extends Error {
  constructor(kind, message) {
    super(message)
    this.kind = kind
    this.name = 'MediaAttachmentRejection'
  }
}

function reject(kind, message) {
  throw new MediaAttachmentRejection(kind, message)
}

export function canonicalizeMediaType(value) {
  const base = value.split(';')[0].replace(/^[\t\n\f\r ]+|[\t\n\f\r ]+$/g, '').replace(/[A-Z]/g, c => c.toLowerCase())
  const token = "[a-z0-9!#$%&'*+.^_`|~-]{1,64}"
  if (base.length > 128 || !new RegExp(`^${token}/${token}$`).test(base)) throw new Error('invalid media type')
  return base === 'image/jpg' ? 'image/jpeg' : base
}

function validHex(value, bytes) { return value.length === bytes * 2 && /^[0-9a-fA-F]+$/.test(value) }

function validateFilename(value) {
  const bytes = new TextEncoder().encode(value)
  if (bytes.length < 1 || bytes.length > 255 || value.includes('\0') || new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes) !== value) {
    throw new Error('filename must be valid UTF-8, 1..255 bytes, without NUL')
  }
}

function decodeV2(tag) {
  const locators = []
  const single = new Map()
  for (const field of tag.slice(1)) {
    if (field === 'blurhash' || field.startsWith('blurhash ')) reject('malformed_field', 'encrypted media uses thumbhash, not blurhash')
    if (field.startsWith('locator ')) {
      const rest = field.slice(8)
      const separator = rest.indexOf(' ')
      if (separator === -1) reject('invalid_structure', 'media locator must include kind and value')
      locators.push({ kind: rest.slice(0, separator), value: rest.slice(separator + 1) })
      continue
    }
    const separator = field.indexOf(' ')
    if (separator === -1) {
      if (VALUE_FIELDS.has(field)) reject('invalid_structure', `media field ${field} is missing its value`)
      continue
    }
    const key = field.slice(0, separator)
    const value = field.slice(separator + 1)
    if (key === 'v') continue
    if (SINGLE_FIELDS.includes(key)) {
      if (single.has(key)) reject('duplicate_field', `media tag must contain exactly one ${key}`)
      single.set(key, value)
    }
  }
  const required = name => {
    const value = single.get(name)
    if (value === undefined || value === '') reject('missing_field', `media tag missing ${name}`)
    return value
  }
  const ciphertextSha256 = required('ciphertext_sha256')
  const plaintextSha256 = required('plaintext_sha256')
  const nonce = required('nonce')
  const filename = required('filename')
  const mediaType = required('m')
  if (!validHex(ciphertextSha256, 32)) reject('malformed_field', 'media ciphertext_sha256 must be 32 hex bytes')
  if (!validHex(plaintextSha256, 32)) reject('malformed_field', 'media plaintext_sha256 must be 32 hex bytes')
  if (!validHex(nonce, 12)) reject('malformed_field', 'media nonce must be 12 bytes')
  if (!locators.length) reject('missing_field', 'media attachment must include at least one locator')
  for (const locator of locators) {
    if (!locator.kind.trim() || !locator.value.trim()) reject('malformed_field', 'media locator kind and value cannot be empty')
    if (!URL.canParse(locator.value)) reject('malformed_field', 'media locator URL is invalid')
    if (locator.kind === 'blossom-v1' && !['http:', 'https:'].includes(new URL(locator.value).protocol)) reject('malformed_field', 'Blossom media locator URL scheme must be http or https')
  }
  try { validateFilename(filename) } catch (error) { reject('malformed_field', `media file name is invalid: ${error.message}`) }
  let canonical
  try { canonical = canonicalizeMediaType(mediaType) } catch (error) { reject('malformed_field', error.message) }
  if (canonical !== mediaType) reject('malformed_field', 'media type is not canonical for encrypted-media-v2')
  return {
    version: VERSION, locators, ciphertextSha256, plaintextSha256, nonce, mediaType, filename,
    ...(single.has('dim') ? { dim: single.get('dim') } : {}),
    ...(single.has('thumbhash') ? { thumbhash: single.get('thumbhash') } : {})
  }
}

export function parseMediaAttachment(tag) {
  if (tag[0] !== 'imeta') reject('invalid_structure', 'media tag must be imeta')
  let version
  for (const field of tag.slice(1)) {
    if (field === 'v') reject('invalid_structure', 'media field v is missing its value')
    if (!field.startsWith('v ')) continue
    if (version !== undefined) reject('duplicate_field', 'media tag must contain exactly one version')
    version = field.slice(2)
    if (version !== VERSION) reject('unsupported_format', 'media version is not supported')
  }
  if (!version) reject('unsupported_format', 'media tag missing v')
  return decodeV2(tag)
}

export function encodeMediaImetaTag(attachment) {
  if (attachment.version !== VERSION) throw new Error('invalid media version')
  if (!attachment.locators.length) throw new Error('encodeMediaImetaTag: attachment has no locators')
  const parts = ['imeta', `v ${VERSION}`]
  for (const locator of attachment.locators) parts.push(`locator ${locator.kind} ${locator.value}`)
  parts.push(`ciphertext_sha256 ${attachment.ciphertextSha256}`, `plaintext_sha256 ${attachment.plaintextSha256}`, `nonce ${attachment.nonce}`, `m ${attachment.mediaType}`, `filename ${attachment.filename}`)
  if (attachment.dim !== undefined) parts.push(`dim ${attachment.dim}`)
  if (attachment.thumbhash !== undefined) parts.push(`thumbhash ${attachment.thumbhash}`)
  parseMediaAttachment(parts)
  return parts
}

export function getMediaAttachments(tags) {
  return tags.filter(tag => tag[0] === 'imeta').flatMap(tag => {
    try { return [parseMediaAttachment(tag)] } catch { return [] }
  })
}

export function getMediaAttachmentOutcomes(tags) {
  return tags.filter(tag => tag[0] === 'imeta').map((tag, attachmentIndex) => {
    try { return { kind: 'accepted', attachmentIndex, attachment: parseMediaAttachment(tag) } }
    catch (error) {
      const rejection = error instanceof MediaAttachmentRejection ? error : new MediaAttachmentRejection('malformed_field', error instanceof Error ? error.message : String(error))
      return { kind: 'rejected', attachmentIndex, rejection }
    }
  })
}
