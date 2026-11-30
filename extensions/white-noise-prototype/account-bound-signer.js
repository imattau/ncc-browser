/** Bind every signer operation to the account that owns a Marmot client. */
export function bindSignerToAccount(provider, expectedPubkey) {
  const assertActiveAccount = async () => {
    const actual = await provider.getPublicKey()
    if (actual !== expectedPubkey) {
      throw new Error('The active browser account changed. Reconnect White Noise Companion before continuing.')
    }
    return expectedPubkey
  }

  return {
    getPublicKey: assertActiveAccount,
    async signEvent(event) {
      await assertActiveAccount()
      const signed = await provider.signEvent(event)
      if (signed.pubkey !== expectedPubkey) {
        throw new Error('The active browser account changed while signing. Reconnect White Noise Companion before continuing.')
      }
      await assertActiveAccount()
      return signed
    },
    nip44: {
      async encrypt(peer, plaintext) {
        await assertActiveAccount()
        const result = await provider.nip44.encrypt(peer, plaintext)
        await assertActiveAccount()
        return result
      },
      async decrypt(peer, ciphertext) {
        await assertActiveAccount()
        const result = await provider.nip44.decrypt(peer, ciphertext)
        await assertActiveAccount()
        return result
      }
    }
  }
}

/** Build the wasm MDK engine after its account proof is signed asynchronously. */
export async function buildAccountBoundWasmEngine(storage, provider) {
  const account = await provider.getPublicKey()
  const signer = bindSignerToAccount(provider, account)
  const proofJson = storage.prepare_account_identity_proof(account, Math.floor(Date.now() / 1000))

  if (proofJson) {
    const proof = JSON.parse(proofJson)
    const signed = await signer.signEvent({
      kind: proof.kind,
      created_at: proof.created_at,
      tags: proof.tags,
      content: proof.content
    })
    if (signed.pubkey !== account) {
      throw new Error('The account signer returned a proof for a different account.')
    }
    storage.complete_account_identity_proof(JSON.stringify(signed))
  }

  await signer.getPublicKey()
  return storage.into_engine()
}
