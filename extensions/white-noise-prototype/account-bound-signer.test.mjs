import assert from 'node:assert/strict'
import test from 'node:test'
import { bindSignerToAccount, loadOrCreateAccountStorageKey } from './account-bound-signer.js'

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

test('creates and reloads the same account-wrapped storage key', async () => {
  const previousChrome = globalThis.chrome
  const values = {}
  globalThis.chrome = { storage: { local: {
    async get(key) { return { [key]: values[key] } },
    async set(items) { Object.assign(values, items) }
  } } }
  const active = { value: accountA }
  const signer = bindSignerToAccount(providerFor(active), accountA)
  let plaintext
  signer.nip44.encrypt = async (peer, input) => {
    assert.equal(peer, accountA)
    plaintext = input
    return `wrapped:${input}`
  }
  signer.nip44.decrypt = async (peer, ciphertext) => {
    assert.equal(peer, accountA)
    return ciphertext.slice('wrapped:'.length)
  }
  try {
    const first = await loadOrCreateAccountStorageKey(signer, accountA)
    const second = await loadOrCreateAccountStorageKey(signer, accountA)
    assert.equal(first.byteLength, 32)
    assert.deepEqual(second, first)
    assert.equal(Object.keys(values).length, 1)
    assert.equal(values[`ncc:white-noise:storage-key:${accountA}`].includes(plaintext), true)
    first.fill(0)
    second.fill(0)
  } finally {
    globalThis.chrome = previousChrome
  }
})
