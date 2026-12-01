const MEDIA_FORMAT = 'encrypted-media-v2'
const BLOSSOM_KIND = 'blossom-v1'
const MAX_KINDS = 16
const MAX_ENDPOINTS = 16
const MAX_KIND_BYTES = 64
const MAX_URL_BYTES = 2048
const decoder = new TextDecoder('utf-8', { fatal: true })
const encoder = new TextEncoder()

function encodeLength(length) {
  if (!Number.isSafeInteger(length) || length < 0 || length >= 2 ** 30) throw new RangeError('media component length is out of range')
  if (length < 64) return Uint8Array.of(length)
  if (length < 16384) return Uint8Array.of(0x40 | (length >> 8), length & 255)
  return Uint8Array.of(0x80 | (length >> 24), (length >> 16) & 255, (length >> 8) & 255, length & 255)
}

function concat(...chunks) {
  const output = new Uint8Array(chunks.reduce((sum, chunk) => sum + chunk.length, 0))
  let offset = 0
  for (const chunk of chunks) { output.set(chunk, offset); offset += chunk.length }
  return output
}

function opaque(bytes) { return concat(encodeLength(bytes.length), bytes) }

function readOpaque(data, offset) {
  if (offset >= data.length) throw new Error('media component is truncated')
  const first = data[offset]
  const prefixBits = first >> 6
  const prefixLength = 1 << prefixBits
  if (offset + prefixLength > data.length) throw new Error('media component is truncated')
  let length = first & 0x3f
  for (let index = 1; index < prefixLength; index++) length = length * 256 + data[offset + index]
  const minimum = [0, 64, 16384, 1073741824][prefixBits]
  if (length < minimum || !Number.isSafeInteger(length)) throw new Error('media component has a non-canonical length')
  const start = offset + prefixLength
  const end = start + length
  if (end > data.length) throw new Error('media component is truncated')
  return [data.subarray(start, end), end]
}

function normalizeKind(value, label) {
  const kind = value.trim().replace(/[A-Z]/g, character => character.toLowerCase())
  if (!kind) throw new Error(`${label} must not be empty`)
  if (encoder.encode(kind).length > MAX_KIND_BYTES) throw new Error(`${label} exceeds ${MAX_KIND_BYTES} bytes`)
  if (!/^[a-z0-9-]+$/.test(kind)) throw new Error(`${label} must contain only lowercase ASCII letters, digits, and '-'`)
  return kind
}

function validateKind(value, label) {
  if (!value) throw new Error(`${label} must not be empty`)
  if (encoder.encode(value).length > MAX_KIND_BYTES) throw new Error(`${label} exceeds ${MAX_KIND_BYTES} bytes`)
  if (!/^[a-z0-9-]+$/.test(value)) throw new Error(`${label} must contain only lowercase ASCII letters, digits, and '-'`)
}

function normalizeEndpoint(raw) {
  if (!URL.canParse(raw)) throw new Error('invalid media endpoint')
  const url = new URL(raw)
  if (!['http:', 'https:'].includes(url.protocol) || !url.hostname || url.username || url.password || url.href.includes('?') || url.href.includes('#')) throw new Error('invalid media endpoint')
  const normalized = url.href
  if (encoder.encode(raw).length > MAX_URL_BYTES || encoder.encode(normalized).length > MAX_URL_BYTES) throw new Error(`media endpoint exceeds ${MAX_URL_BYTES} bytes`)
  return normalized
}

function normalizePolicy(policy) {
  const mediaFormat = policy.mediaFormat.trim()
  if (mediaFormat !== MEDIA_FORMAT) throw new Error(`encrypted media format must be ${MEDIA_FORMAT}`)
  const allowed = []
  for (const value of policy.allowedLocatorKinds) {
    const kind = normalizeKind(value, 'allowed locator kind')
    if (!allowed.includes(kind)) allowed.push(kind)
  }
  if (!allowed.length) throw new Error('encrypted media policy must allow at least one locator kind')
  if (allowed.length > MAX_KINDS) throw new Error(`encrypted media policy allows more than ${MAX_KINDS} locator kinds`)
  const endpoints = []
  for (const endpoint of policy.defaultBlobEndpoints) {
    const locatorKind = normalizeKind(endpoint.locatorKind, 'endpoint locator kind')
    if (!allowed.includes(locatorKind)) throw new Error('encrypted media endpoint locator kind is not allowed')
    const baseUrl = normalizeEndpoint(endpoint.baseUrl)
    if (!endpoints.some(item => item.locatorKind === locatorKind && item.baseUrl === baseUrl)) endpoints.push({ locatorKind, baseUrl })
  }
  if (!endpoints.length) throw new Error('encrypted media policy must include at least one default blob endpoint')
  if (endpoints.length > MAX_ENDPOINTS) throw new Error(`encrypted media policy includes more than ${MAX_ENDPOINTS} default blob endpoints`)
  return { mediaFormat, allowedLocatorKinds: allowed, defaultBlobEndpoints: endpoints }
}

function encodeVector(items) { return concat(...items.map(value => opaque(encoder.encode(value)))) }

export function encryptedMediaBlossomDefaultV2(baseUrls) {
  return normalizePolicy({ mediaFormat: MEDIA_FORMAT, allowedLocatorKinds: [BLOSSOM_KIND], defaultBlobEndpoints: baseUrls.map(baseUrl => ({ locatorKind: BLOSSOM_KIND, baseUrl })) })
}

export function encodeEncryptedMediaPolicyV2(policy) {
  const normalized = normalizePolicy(policy)
  const endpoints = normalized.defaultBlobEndpoints.flatMap(endpoint => [endpoint.locatorKind, endpoint.baseUrl])
  return concat(opaque(encoder.encode(normalized.mediaFormat)), opaque(encodeVector(normalized.allowedLocatorKinds)), opaque(encodeVector(endpoints)))
}

function readVector(data, decodeItem) {
  const items = []
  let offset = 0
  while (offset < data.length) {
    const [bytes, next] = readOpaque(data, offset)
    items.push(decodeItem(bytes))
    offset = next
  }
  return items
}

export function decodeEncryptedMediaPolicyV2(data) {
  let offset = 0
  const [formatBytes, afterFormat] = readOpaque(data, offset); offset = afterFormat
  const [allowedBytes, afterAllowed] = readOpaque(data, offset); offset = afterAllowed
  const [endpointBytes, afterEndpoints] = readOpaque(data, offset); offset = afterEndpoints
  if (offset !== data.length) throw new Error('media component has trailing bytes')
  const mediaFormat = decoder.decode(formatBytes)
  if (mediaFormat !== MEDIA_FORMAT) throw new Error(`encrypted media format must be ${MEDIA_FORMAT}`)
  const allowedLocatorKinds = readVector(allowedBytes, bytes => decoder.decode(bytes))
  for (const kind of allowedLocatorKinds) validateKind(kind, 'allowed locator kind')
  if (new Set(allowedLocatorKinds).size !== allowedLocatorKinds.length) throw new Error('encrypted media policy has a duplicate allowed locator kind')
  if (!allowedLocatorKinds.length) throw new Error('encrypted media policy must allow at least one locator kind')
  if (allowedLocatorKinds.length > MAX_KINDS) throw new Error(`encrypted media policy allows more than ${MAX_KINDS} locator kinds`)
  const endpointValues = readVector(endpointBytes, bytes => decoder.decode(bytes))
  if (endpointValues.length % 2) throw new Error('media component has an incomplete default endpoint')
  const defaultBlobEndpoints = []
  for (let index = 0; index < endpointValues.length; index += 2) {
    const locatorKind = endpointValues[index]
    const baseUrl = endpointValues[index + 1]
    validateKind(locatorKind, 'endpoint locator kind')
    if (!allowedLocatorKinds.includes(locatorKind)) throw new Error('encrypted media endpoint locator kind is not allowed')
    if (normalizeEndpoint(baseUrl) !== baseUrl) throw new Error('encrypted media endpoint base URL is not normalized')
    if (defaultBlobEndpoints.some(endpoint => endpoint.locatorKind === locatorKind && endpoint.baseUrl === baseUrl)) throw new Error('encrypted media policy has a duplicate default blob endpoint')
    defaultBlobEndpoints.push({ locatorKind, baseUrl })
  }
  if (!defaultBlobEndpoints.length) throw new Error('encrypted media policy must include at least one default blob endpoint')
  if (defaultBlobEndpoints.length > MAX_ENDPOINTS) throw new Error(`encrypted media policy includes more than ${MAX_ENDPOINTS} default blob endpoints`)
  const policy = { mediaFormat, allowedLocatorKinds, defaultBlobEndpoints }
  const canonical = encodeEncryptedMediaPolicyV2(policy)
  if (canonical.length !== data.length || canonical.some((byte, index) => byte !== data[index])) throw new Error('encrypted media policy bytes are not canonical')
  return policy
}
