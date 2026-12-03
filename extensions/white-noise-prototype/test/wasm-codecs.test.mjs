import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import * as wasm from '../marmot-wasm/pkg/marmot_wasm.js'
import {
  encodeAdminPolicyV1,
  encodeComponentsList,
  encodeEncryptedMediaPolicyV2,
  encryptedMediaBlossomDefaultV2,
  encodeGroupBlossomImage,
  encodeGroupProfileV1,
  encodeMessageRetentionV1,
  encodeNostrRoutingV1
} from '@internet-privacy/marmot-ts/core'

const wasmBytes = await readFile(new URL('../marmot-wasm/pkg/marmot_wasm_bg.wasm', import.meta.url))
await wasm.default({ module_or_path: wasmBytes })

function sameBytes(actual, expected, label) {
  assert.deepEqual(Uint8Array.from(actual), Uint8Array.from(expected), label)
}

test('Rust wasm component codecs match MarmotTS canonical bytes', () => {
  const profile = { name: 'Private 🐢 group', description: 'Unicode profile' }
  sameBytes(wasm.encode_group_profile_v1_json(JSON.stringify(profile)), encodeGroupProfileV1(profile), 'group profile')

  const componentIds = [0x8001, 0x8002, 0x800b, 0x800f]
  sameBytes(wasm.encode_components_list_json(JSON.stringify(componentIds)), encodeComponentsList(new Set(componentIds)), 'component list')

  const routing = { nostrGroupId: Uint8Array.from({ length: 32 }, (_, index) => index), relays: ['wss://a.example', 'wss://b.example'] }
  sameBytes(wasm.encode_nostr_routing_v1_json(JSON.stringify({ ...routing, nostrGroupId: [...routing.nostrGroupId] })), encodeNostrRoutingV1(routing), 'Nostr routing')

  const mediaPolicy = encryptedMediaBlossomDefaultV2(['https://media.example', 'https://backup.example:8443'])
  const rustMediaPolicy = wasm.encode_encrypted_media_policy_v2_json(JSON.stringify({
    media_format: mediaPolicy.mediaFormat,
    allowed_locator_kinds: mediaPolicy.allowedLocatorKinds,
    default_blob_endpoints: mediaPolicy.defaultBlobEndpoints.map(endpoint => ({ locator_kind: endpoint.locatorKind, base_url: endpoint.baseUrl }))
  }))
  sameBytes(rustMediaPolicy, encodeEncryptedMediaPolicyV2(mediaPolicy), 'encrypted media policy')

  const image = {
    kind: 'present', imageHash: new Uint8Array(32).fill(1), imageKey: new Uint8Array(32).fill(2),
    imageNonce: new Uint8Array(12).fill(3), imageUploadKey: new Uint8Array(32).fill(4), mediaType: 'image/png'
  }
  const rustImage = wasm.encode_group_blossom_image_v1(image.imageHash, image.imageKey, image.imageNonce, image.imageUploadKey, image.mediaType)
  sameBytes(rustImage, encodeGroupBlossomImage(image), 'group image')
  const decodedImage = wasm.decode_group_blossom_image_v1(rustImage)
  assert.equal(decodedImage[0], true)
  assert.deepEqual(Uint8Array.from(decodedImage[1]), image.imageHash)
  assert.equal(decodedImage[5], image.mediaType)
  sameBytes(
    wasm.encode_group_blossom_image_v1(new Uint8Array(), new Uint8Array(), new Uint8Array(), new Uint8Array(), ''),
    encodeGroupBlossomImage({ kind: 'empty' }),
    'empty group image'
  )

  const admins = ['22'.repeat(32), '11'.repeat(32), '22'.repeat(32)]
  sameBytes(wasm.encode_admin_policy_v1_json(JSON.stringify(admins)), encodeAdminPolicyV1(['11'.repeat(32), '22'.repeat(32)]), 'admin policy')
  sameBytes(wasm.encode_message_retention_v1_json('300'), encodeMessageRetentionV1(300), 'message retention')
})

test('Rust wasm decoders reject noncanonical component bytes', () => {
  assert.throws(() => wasm.decode_components_list_json(Uint8Array.of(4, 0x80, 1, 0x80, 1)), /duplicate/i)
  assert.throws(() => wasm.decode_nostr_routing_v1_json(new Uint8Array(31)), /nostr_group_id/i)
  const policy = wasm.encode_encrypted_media_policy_v2_json(JSON.stringify({
    media_format: 'encrypted-media-v2', allowed_locator_kinds: ['blossom-v1'],
    default_blob_endpoints: [{ locator_kind: 'blossom-v1', base_url: 'https://media.example/' }]
  }))
  assert.throws(() => wasm.decode_encrypted_media_policy_v2_json(Uint8Array.from([...policy, 0])), /trailing bytes/i)
  assert.throws(() => wasm.decode_group_blossom_image_v1(Uint8Array.of(0)), /missing|invalid/i)
  assert.throws(() => wasm.encode_admin_policy_v1_json('[]'), /at least one admin/i)
})

test('Rust wasm capability inspection uses the MDK engine surface', async () => {
  const storage = new wasm.MarmotStorageHandle()
  const engine = storage.into_ephemeral_engine_for_smoke()

  assert.match(engine.own_signature_key_hex(), /^(?:[0-9a-f]{2})+$/)
  const constructable = JSON.parse(engine.constructable_capabilities_json('[]'))
  assert.deepEqual(Object.keys(constructable).sort(), ['app_components', 'extensions', 'proposals'])
  assert.throws(() => engine.constructable_capabilities_json('{'), /invalid KeyPackage list/i)
  assert.throws(() => engine.feature_status_json('00', ''), /feature name/i)
  assert.throws(() => engine.app_components_json('00', '{'), /invalid component id list/i)
  assert.throws(() => engine.app_components_json('00', JSON.stringify(Array(257).fill(1))), /256 entries/i)
  assert.throws(() => engine.app_components_json('00', ' '.repeat(2049)), /2048 bytes/i)
  assert.throws(() => engine.app_components_json('00', '[]'), /group|not found|unknown/i)
  assert.throws(() => engine.group_recovery_source_json('00', '00', '00'), /member id must be exactly 32 bytes/i)
  assert.throws(() => engine.group_recovery_source_json('00', '11'.repeat(32), '00'), /device key hash must be exactly 32 bytes/i)
  assert.throws(() => engine.group_recovery_source_json('00'.repeat(1025), '11'.repeat(32), '22'.repeat(32)), /group id exceeds 1024 bytes/i)
  assert.throws(() => engine.upgradeable_capabilities_json('00'), /group|not found|unknown/i)
  assert.throws(() => engine.epoch_pin_json('00'), /group|not found|unknown/i)
  assert.throws(() => engine.own_leaf_index('00'), /group|not found|unknown/i)
  await assert.rejects(engine.upgrade_group_capabilities_json('00'), /group|not found|unknown/i)
})

test('Rust wasm group creation keeps optional image state out of required components', async () => {
  const engine = new wasm.MarmotStorageHandle().into_ephemeral_engine_for_smoke()
  const image = wasm.encode_group_blossom_image_v1(
    new Uint8Array(), new Uint8Array(), new Uint8Array(), new Uint8Array(), ''
  )
  const created = JSON.parse(await engine.create_group_json(JSON.stringify({
    name: 'Optional image component',
    optional_app_components: [{ component_id: 0x8002, data: Array.from(image) }]
  })))
  assert.ok(created.group_id)
  assert.ok(Object.hasOwn(created.send_result, 'FoundingGroupCreated'))

  const [group] = JSON.parse(engine.list_groups_json())
  sameBytes(group.group_image_data, image, 'optional group image state')
  assert.ok(!group.required_components.includes(0x8002), 'image is not a required capability')
  assert.equal(group.hydration_quarantine_reason, null)
  assert.deepEqual(JSON.parse(engine.quarantined_groups_json()), [])
  assert.throws(() => engine.retry_group_hydration_json(created.group_id))
})

test('Rust wasm exposes the durable app-message outbox with strict intent bounds', async () => {
  const engine = new wasm.MarmotStorageHandle().into_ephemeral_engine_for_smoke()
  await assert.rejects(engine.queue_app_message_json('{}'), /invalid app-message intent/i)
  await assert.rejects(engine.queue_app_message_json(JSON.stringify({ Invite: {
    group_id: [1], key_packages: [], initial_admins: []
  } })), /only application-message intents/i)

  const created = JSON.parse(await engine.create_group_json(JSON.stringify({ name: 'Offline queue' })))
  const groupId = created.group_id.match(/.{2}/g).map(byte => Number.parseInt(byte, 16))
  const queued = JSON.parse(await engine.queue_app_message_json(JSON.stringify({ AppMessage: {
    group_id: groupId,
    payload: [1, 2, 3],
    expected_epoch: null,
    only_to_members: null
  } })))
  assert.ok(Object.hasOwn(queued, 'Queued'))
  assert.deepEqual(queued.Queued.group_id, groupId)
  assert.equal(JSON.parse(await engine.regenerated_queued_intent_for_message_json(JSON.stringify(Array(32).fill(0)))), null)
  assert.throws(() => engine.regenerated_queued_intent_for_message_json('"not-an-id"'), /invalid message id/i)

  await assert.rejects(engine.queue_app_message_json(JSON.stringify({ AppMessage: {
    group_id: groupId, payload: [1], expected_epoch: null, only_to_members: [[1]]
  } })), /does not support epoch or recipient restrictions/i)
})
