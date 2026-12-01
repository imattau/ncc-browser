const LAST_RESORT_EXTENSION_TYPE = 0x000a

function bytesToBase64(bytes) {
  let binary = ''
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000))
  }
  return btoa(binary)
}

function capabilityTags(name, values, { exclude = [] } = {}) {
  if (!Array.isArray(values) || values.some(value => !Number.isInteger(value) || value < 0 || value > 0xffff)) {
    throw new Error(`Rust returned invalid ${name} metadata.`)
  }
  const sorted = [...new Set(values.filter(value => !exclude.includes(value)))].sort((left, right) => left - right)
  return [name, ...sorted.map(value => `0x${value.toString(16).padStart(4, '0')}`)]
}

/** Build a kind-30443 template from MDK-validated KeyPackage metadata. */
export function createRustKeyPackageEvent({ keyPackage, metadata, identifier, client, encoding = 'mdk-current' }) {
  if (typeof identifier !== 'string' || !/^[0-9a-f]{64}$/.test(identifier)) {
    throw new Error('Invalid KeyPackage publication slot.')
  }
  if (!keyPackage || !Array.isArray(keyPackage.bytes) || keyPackage.bytes.length < 5 ||
      keyPackage.bytes.some(byte => !Number.isInteger(byte) || byte < 0 || byte > 255)) {
    throw new Error('Rust returned invalid KeyPackage bytes.')
  }
  if (!metadata || typeof metadata.key_package_ref_hex !== 'string' ||
      !/^[0-9a-f]{64}$/.test(metadata.key_package_ref_hex) ||
      !Number.isInteger(metadata.ciphersuite) || metadata.ciphersuite < 0 || metadata.ciphersuite > 0xffff ||
      !Array.isArray(metadata.mls_extensions) || !Array.isArray(metadata.mls_proposals) || !Array.isArray(metadata.app_components)) {
    throw new Error('Rust returned invalid KeyPackage metadata.')
  }

  let contentBytes = Uint8Array.from(keyPackage.bytes)
  if (contentBytes[0] !== 0 || contentBytes[1] !== 1 || contentBytes[2] !== 0 || contentBytes[3] !== 5) {
    throw new Error('Rust returned a KeyPackage without canonical MLSMessage framing.')
  }
  if (encoding === 'mdk08-raw') {
    contentBytes = contentBytes.subarray(4)
  } else if (encoding !== 'mdk-current') {
    throw new Error('Unknown KeyPackage wire encoding.')
  }

  const extensionTag = capabilityTags('mls_extensions', metadata.mls_extensions, { exclude: [LAST_RESORT_EXTENSION_TYPE] })
  const proposalTag = capabilityTags('mls_proposals', metadata.mls_proposals)
  capabilityTags('app_components', metadata.app_components)
  const appComponentTag = capabilityTags('app_components', metadata.app_components.filter(value => value >= 0x8000))
  const tags = [
    ['d', identifier],
    ['mls_protocol_version', '1.0'],
    ['i', metadata.key_package_ref_hex],
    ['ciphersuite', `0x${metadata.ciphersuite.toString(16).padStart(4, '0')}`],
    extensionTag,
    proposalTag,
    appComponentTag
  ]
  if (client) tags.push(['client', client])
  return { kind: 30443, created_at: Math.floor(Date.now() / 1000), content: bytesToBase64(contentBytes), tags }
}

function singletonTag(event, name) {
  const matches = event.tags.filter(tag => tag[0] === name)
  return matches.length === 1 && matches[0].length === 2 && matches[0][1] ? matches[0][1] : null
}

function listTag(event, name) {
  const matches = event.tags.filter(tag => tag[0] === name)
  if (matches.length !== 1) return null
  const values = matches[0].slice(1)
  return values.length && values.every(Boolean) && new Set(values).size === values.length ? values : null
}

function formattedIds(values) {
  return values.map(value => `0x${value.toString(16).padStart(4, '0')}`)
}

function isGrease(value) {
  const high = value >> 8
  const low = value & 0xff
  return high === low && (high & 0xf) === 0xa
}

function checkedPackageBytes(event) {
  if (typeof event.content !== 'string' || !event.content || event.content.length > 2_000_000) {
    throw new Error('The contact key package content is invalid or too large.')
  }
  let bytes
  try {
    const binary = atob(event.content)
    bytes = Uint8Array.from(binary, character => character.charCodeAt(0))
  } catch {
    throw new Error('The contact key package content is not valid base64.')
  }
  if (bytes[0] !== 0 || bytes[1] !== 1 || bytes[2] !== 0 || bytes[3] !== 5) {
    const framed = new Uint8Array(bytes.length + 4)
    framed.set([0, 1, 0, 5])
    framed.set(bytes, 4)
    bytes = framed
  }
  return bytes
}

/** Select and validate a remote package using MDK's Rust metadata boundary. */
export async function selectRustInviteKeyPackage(events, { metadataFor, verifyEvent, expectedPubkey }) {
  const unique = new Map()
  for (const event of events || []) {
    if (event?.id && !unique.has(event.id)) unique.set(event.id, event)
  }
  const candidates = [...unique.values()].sort((left, right) => (right.created_at || 0) - (left.created_at || 0))
  if (!candidates.length) throw new Error('No invite key package found. Ask this contact to connect and publish one first.')
  const failures = []

  for (const event of candidates) {
    try {
      if (event.kind !== 30443 || !verifyEvent(event)) throw new Error('The contact key package event failed signature verification.')
      if (!/^[0-9a-f]{64}$/.test(event.pubkey || '') || !/^[0-9a-f]{64}$/.test(event.id || '')) {
        throw new Error('The contact key package event identity is malformed.')
      }
      if (expectedPubkey && event.pubkey !== expectedPubkey) throw new Error('The relay returned a key package for a different contact.')
      const identifier = singletonTag(event, 'd')
      const reference = singletonTag(event, 'i')
      if (!identifier || !reference || singletonTag(event, 'mls_protocol_version') !== '1.0') {
        throw new Error('The contact key package event has invalid required tags.')
      }
      const keyPackage = { bytes: [...checkedPackageBytes(event)], source: { event_id: event.id }, protocol_profile: 'current' }
      const metadata = await metadataFor(keyPackage)
      if (metadata.protocol_profile !== 'current' || metadata.credential_identity_hex !== event.pubkey ||
          metadata.key_package_ref_hex !== reference) {
        throw new Error('The contact key package metadata does not match its signed event.')
      }
      const now = Math.floor(Date.now() / 1000)
      if (!Number.isSafeInteger(metadata.not_before) || !Number.isSafeInteger(metadata.not_after) ||
          metadata.not_after < metadata.not_before || metadata.not_after - metadata.not_before > 7_261_200 ||
          now < metadata.not_before - 3_600 || now > metadata.not_after + 3_600) {
        throw new Error('KeyPackage lifetime exceeds cap or is not current')
      }
      const proposals = listTag(event, 'mls_proposals')
      if (!proposals) throw new Error('The contact key package has invalid proposal tags.')
      const advertised = formattedIds(metadata.mls_proposals)
      const actual = new Set(proposals)
      const exact = new Set(advertised)
      const stripped = new Set(metadata.mls_proposals.filter(value => !isGrease(value)).map(value => `0x${value.toString(16).padStart(4, '0')}`))
      const actualStripped = new Set(proposals.filter(value => !/^0x[0-9a-f]{4}$/.test(value) || !isGrease(parseInt(value, 16))))
      const sameSet = (left, right) => left.size === right.size && [...left].every(value => right.has(value))
      if (!sameSet(exact, actual) && !sameSet(stripped, actualStripped)) {
        throw new Error('The contact key package proposal tags do not match its signed capabilities.')
      }
      return { event, keyPackage, metadata }
    } catch (error) {
      failures.push(error)
    }
  }

  if (failures.every(error => error instanceof Error && error.message.includes('KeyPackage lifetime exceeds cap or is not current'))) {
    throw new Error('The contact’s available invite keys are expired or not yet valid. Ask them to publish a new key package, then try again.')
  }
  throw failures.find(error => error instanceof Error) || new Error('The contact has no usable key package.')
}
