import assert from 'node:assert/strict'
import test from 'node:test'
import { bindSignerToAccount } from './account-bound-signer.js'

const accountA = 'a'.repeat(64)
const accountB = 'b'.repeat(64)

function providerFor(active) {
  return {
    getPublicKey: async () => active.value,
    signEvent: async event => ({ ...event, pubkey: active.value }),
    nip44: {
      encrypt: async () => `encrypted-for-${active.value}`,
      decrypt: async () => `decrypted-for-${active.value}`
    }
  }
}

test('a bound signer works only while its owning account is active', async () => {
  const active = { value: accountA }
  const signer = bindSignerToAccount(providerFor(active), accountA)
  assert.equal(await signer.getPublicKey(), accountA)
  assert.equal((await signer.signEvent({ kind: 1 })).pubkey, accountA)
  assert.equal(await signer.nip44.decrypt(accountB, 'ciphertext'), `decrypted-for-${accountA}`)

  active.value = accountB
  await assert.rejects(signer.getPublicKey(), /active browser account changed/)
  await assert.rejects(signer.signEvent({ kind: 1 }), /active browser account changed/)
  await assert.rejects(signer.nip44.decrypt(accountB, 'ciphertext'), /active browser account changed/)
})

test('rejects an event signed by a newly selected account mid-operation', async () => {
  const active = { value: accountA }
  const provider = providerFor(active)
  provider.signEvent = async event => {
    active.value = accountB
    return { ...event, pubkey: accountB }
  }
  const signer = bindSignerToAccount(provider, accountA)
  await assert.rejects(signer.signEvent({ kind: 1 }), /account changed while signing/)
})
