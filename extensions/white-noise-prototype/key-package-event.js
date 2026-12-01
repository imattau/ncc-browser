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
    ['mls_version', '1.0'],
    ['i', metadata.key_package_ref_hex],
    ['ciphersuite', `0x${metadata.ciphersuite.toString(16).padStart(4, '0')}`],
    extensionTag,
    proposalTag,
    appComponentTag
  ]
  if (client) tags.push(['client', client])
  return { kind: 30443, created_at: Math.floor(Date.now() / 1000), content: bytesToBase64(contentBytes), tags }
}
