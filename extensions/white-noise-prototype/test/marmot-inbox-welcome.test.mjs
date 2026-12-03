import assert from 'node:assert/strict'
import { test } from 'node:test'
import { finalizeEvent, generateSecretKey, getEventHash, getPublicKey, nip44 } from 'nostr-tools'
import { unsealWasmWelcome } from '../marmot-inbox-welcome.js'

function encrypt(secret, pubkey, value) {
  const key = nip44.v2.utils.getConversationKey(secret, pubkey)
  return nip44.v2.encrypt(value, key)
}

test('unseals an addressed Welcome and preserves its validated relay routes', async () => {
  const recipientSecret = generateSecretKey()
  const recipient = getPublicKey(recipientSecret)
  const inviterSecret = generateSecretKey()
  const inviter = getPublicKey(inviterSecret)
  const keyPackageEventId = 'cd'.repeat(32)
  const rumor = {
    pubkey: inviter,
    created_at: 1_764_528_000,
    kind: 444,
    tags: [['e', keyPackageEventId], ['relays', 'wss://relay.eu.whitenoise.chat', 'wss://relay.us.whitenoise.chat']],
    content: Buffer.from([1, 2, 3, 4]).toString('base64')
  }
  rumor.id = getEventHash(rumor)
  const seal = finalizeEvent({
    kind: 13,
    created_at: 1_764_528_001,
    tags: [],
    content: encrypt(inviterSecret, recipient, JSON.stringify(rumor))
  }, inviterSecret)
  const wrapSecret = generateSecretKey()
  const wrap = finalizeEvent({
    kind: 1059,
    created_at: 1_764_528_002,
    tags: [['p', recipient]],
    content: encrypt(wrapSecret, recipient, JSON.stringify(seal))
  }, wrapSecret)
  const signer = {
    nip44: {
      decrypt: async (pubkey, content) => {
        const key = nip44.v2.utils.getConversationKey(recipientSecret, pubkey)
        return nip44.v2.decrypt(content, key)
      }
    }
  }
  const engine = {
    transport_message_json: async () => JSON.stringify({ payload: [9, 8, 7] })
  }

  const prepared = await unsealWasmWelcome(wrap, engine, signer)

  assert.deepEqual(prepared.relays, ['wss://relay.eu.whitenoise.chat', 'wss://relay.us.whitenoise.chat'])
  assert.deepEqual(prepared.unsealed.content.Welcome.bytes, [1, 2, 3, 4])
  assert.deepEqual(prepared.unsealed.content.Welcome.key_package_event_id,
    Array.from({ length: 32 }, (_, index) => Number.parseInt(keyPackageEventId.slice(index * 2, index * 2 + 2), 16)))
  assert.equal(prepared.inviter, inviter)
  assert.equal(prepared.unsealed.sender.length, 32)
  assert.equal(prepared.unsealed.id.length, 32)
  assert.deepEqual(prepared.unsealed.origin, prepared.transport)
})
