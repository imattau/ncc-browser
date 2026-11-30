export function createMarmotAppSession(publicKey, accountRef, marmotIdentity = accountRef) {
  if (typeof accountRef !== 'string' || !accountRef.trim()) return null
  return {
    backend: 'marmot-app',
    pubkey: publicKey,
    marmotIdentity: marmotIdentity || accountRef,
    client: null,
    live: null,
    blossomReady: Promise.resolve([])
  }
}
