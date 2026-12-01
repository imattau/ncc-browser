import test from 'node:test'
import assert from 'node:assert/strict'
import { createRustKeyPackageEvent, selectRustInviteKeyPackage } from '../key-package-event.js'

const baseMetadata = {
  key_package_ref_hex: 'ab'.repeat(32),
  ciphersuite: 0x0001,
  mls_extensions: [0x0006, 0x000a, 0x0006],
  mls_proposals: [0x0008, 0x0a0a, 0x0008],
  app_components: [0x8003, 0x0002, 0x8001, 0x8003]
}
const bytes = [0, 1, 0, 5, 7, 8, 9]

test('creates canonical kind-30443 tags from Rust metadata', () => {
  const event = createRustKeyPackageEvent({
    keyPackage: { bytes },
    metadata: baseMetadata,
    identifier: 'cd'.repeat(32),
    client: 'white-noise-companion'
  })
  assert.equal(event.kind, 30443)
  assert.equal(event.content, Buffer.from(bytes).toString('base64'))
  assert.deepEqual(event.tags, [
    ['d', 'cd'.repeat(32)],
    ['mls_protocol_version', '1.0'],
    ['i', 'ab'.repeat(32)],
    ['ciphersuite', '0x0001'],
    ['mls_extensions', '0x0006'],
    ['mls_proposals', '0x0008', '0x0a0a'],
    ['app_components', '0x8001', '0x8003'],
    ['client', 'white-noise-companion']
  ])
})

test('supports the legacy raw KeyPackage content encoding', () => {
  const event = createRustKeyPackageEvent({
    keyPackage: { bytes }, metadata: baseMetadata, identifier: 'cd'.repeat(32), encoding: 'mdk08-raw'
  })
  assert.equal(event.content, Buffer.from(bytes.slice(4)).toString('base64'))
})

test('rejects malformed slot, bytes, metadata, and legacy framing', () => {
  assert.throws(() => createRustKeyPackageEvent({ keyPackage: { bytes }, metadata: baseMetadata, identifier: 'bad' }), /slot/)
  assert.throws(() => createRustKeyPackageEvent({ keyPackage: { bytes: [256] }, metadata: baseMetadata, identifier: 'cd'.repeat(32) }), /bytes/)
  assert.throws(() => createRustKeyPackageEvent({ keyPackage: { bytes }, metadata: { ...baseMetadata, mls_extensions: ['6'] }, identifier: 'cd'.repeat(32) }), /metadata/)
  assert.throws(() => createRustKeyPackageEvent({ keyPackage: { bytes: [1, 2, 3, 4, 5] }, metadata: baseMetadata, identifier: 'cd'.repeat(32), encoding: 'mdk08-raw' }), /framing/)
})

test('selects the newest Rust-validated invite package with exact signed-event metadata', async () => {
  const now = Math.floor(Date.now() / 1000)
  const event = {
    id: 'ef'.repeat(32),
    pubkey: '12'.repeat(32),
    kind: 30443,
    created_at: now,
    content: Buffer.from(bytes).toString('base64'),
    tags: [
      ['d', '34'.repeat(32)],
      ['i', baseMetadata.key_package_ref_hex],
      ['mls_protocol_version', '1.0'],
      ['mls_proposals', '0x0008', '0x0a0a']
    ]
  }
  const selected = await selectRustInviteKeyPackage([event], {
    expectedPubkey: event.pubkey,
    verifyEvent: candidate => candidate === event,
    metadataFor: async keyPackage => ({
      ...baseMetadata,
      protocol_profile: 'current',
      credential_identity_hex: event.pubkey,
      not_before: now - 60,
      not_after: now + 3600,
      received_bytes_match: keyPackage.bytes[0] === 0 && keyPackage.bytes[3] === 5
    })
  })
  assert.equal(selected.event, event)
  assert.equal(selected.keyPackage.source.event_id, event.id)
  assert.equal(selected.metadata.received_bytes_match, true)
})

test('rejects altered event identity, package reference, and proposal advertisements', async () => {
  const now = Math.floor(Date.now() / 1000)
  const event = {
    id: 'ef'.repeat(32), pubkey: '12'.repeat(32), kind: 30443, created_at: now,
    content: Buffer.from(bytes).toString('base64'),
    tags: [['d', '34'.repeat(32)], ['i', baseMetadata.key_package_ref_hex], ['mls_protocol_version', '1.0'], ['mls_proposals', '0x0008']]
  }
  const options = {
    expectedPubkey: event.pubkey,
    verifyEvent: () => true,
    metadataFor: async () => ({ ...baseMetadata, protocol_profile: 'current', credential_identity_hex: event.pubkey, not_before: now - 60, not_after: now + 3600 })
  }
  await assert.rejects(selectRustInviteKeyPackage([{ ...event, pubkey: '56'.repeat(32) }], options), /different contact/)
  await assert.rejects(selectRustInviteKeyPackage([event], { ...options, metadataFor: async () => ({ ...await options.metadataFor(), key_package_ref_hex: '78'.repeat(32) }) }), /does not match/)
  await assert.rejects(selectRustInviteKeyPackage([event], { ...options, metadataFor: async () => ({ ...await options.metadataFor(), mls_proposals: [0x0009] }) }), /proposal tags/)
})
