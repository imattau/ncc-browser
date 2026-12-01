import assert from 'node:assert/strict'
import { test } from 'node:test'
import { getEventHash } from 'nostr-tools'
import { deserializeApplicationData as decodeReference } from '@internet-privacy/marmot-ts/core'
import { deserializeApplicationRumor } from '../application-rumor.js'

const valid = {
  pubkey: '11'.repeat(32),
  created_at: 1_700_000_000,
  kind: 9,
  tags: [['q', '22'.repeat(32), '', '33'.repeat(32)], ['empty'], []],
  content: 'hello 🌿'
}
valid.id = getEventHash(valid)

test('decodes canonical application rumors compatibly with Marmot', () => {
  const bytes = new TextEncoder().encode(JSON.stringify(valid))
  assert.deepEqual(deserializeApplicationRumor(bytes), decodeReference(bytes))
})

test('rejects duplicate, unknown, and signed rumor fields', () => {
  const prefix = `{"id":"${valid.id}","pubkey":"${valid.pubkey}","created_at":${valid.created_at},"kind":${valid.kind},"tags":[],"content":""`
  assert.throws(() => deserializeApplicationRumor(new TextEncoder().encode(`${prefix},"content":"duplicate"}`)), /duplicate member/)
  assert.throws(() => deserializeApplicationRumor(new TextEncoder().encode(`${JSON.stringify(valid).slice(0, -1)},"sig":"${'00'.repeat(64)}"}`)), /unexpected member/)
})

test('rejects non-canonical number tokens and mismatched event ids', () => {
  const json = JSON.stringify(valid)
  assert.throws(() => deserializeApplicationRumor(new TextEncoder().encode(json.replace('1700000000', '1.7e9'))), /created_at must be a non-negative integer/)
  const tampered = { ...valid, content: 'changed' }
  assert.throws(() => deserializeApplicationRumor(new TextEncoder().encode(JSON.stringify(tampered))), /does not match canonical event id/)
})

test('rejects invalid UTF-8 and ill-formed text', () => {
  assert.throws(() => deserializeApplicationRumor(Uint8Array.of(0xff)), /not valid UTF-8/)
  const illFormed = { ...valid, id: '44'.repeat(32), content: '\ud800' }
  const bytes = new TextEncoder().encode(JSON.stringify(illFormed))
  assert.throws(() => deserializeApplicationRumor(bytes), /unpaired surrogate/)
})
