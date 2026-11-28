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
