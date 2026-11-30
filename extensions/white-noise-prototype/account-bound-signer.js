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

const MLS_SNAPSHOT_FORMAT = 'ncc-white-noise-mls-vault-v1'
const ACCOUNT_STORAGE_KEY_FORMAT = 'ncc-white-noise-storage-key-v1'
const MLS_SNAPSHOT_CHUNK_CHARS = 48 * 1024
const MLS_SNAPSHOT_MAX_CHUNKS = 2048

function newSnapshotId() {
  return [...crypto.getRandomValues(new Uint8Array(16))]
    .map(byte => byte.toString(16).padStart(2, '0')).join('')
}

function bytesToBase64(bytes) {
  let binary = ''
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000))
  }
  return btoa(binary)
}

function base64ToBytes(value) {
  const binary = atob(value)
  return Uint8Array.from(binary, character => character.charCodeAt(0))
}

/** Load the account-wrapped key used to encrypt all account-scoped IDB rows. */
export async function loadOrCreateAccountStorageKey(signer, account) {
  const storageKey = `ncc:white-noise:storage-key:${account}`
  const stored = (await chrome.storage.local.get(storageKey))[storageKey]
  if (stored != null) {
    let record
    try { record = JSON.parse(await signer.nip44.decrypt(account, stored)) }
    catch { throw new Error('The account storage key could not be opened. The saved chat data was not modified.') }
    if (record?.format !== ACCOUNT_STORAGE_KEY_FORMAT || typeof record.key !== 'string') {
      throw new Error('The encrypted account storage key is invalid. The saved chat data was not modified.')
    }
    const rawKey = base64ToBytes(record.key)
    if (rawKey.byteLength !== 32) {
      rawKey.fill(0)
      throw new Error('The encrypted account storage key has an invalid length.')
    }
    return rawKey
  }

  const rawKey = crypto.getRandomValues(new Uint8Array(32))
  try {
    const wrapped = await signer.nip44.encrypt(account, JSON.stringify({
      format: ACCOUNT_STORAGE_KEY_FORMAT,
      key: bytesToBase64(rawKey)
    }))
    await chrome.storage.local.set({ [storageKey]: wrapped })
    return rawKey
  } catch (error) {
    rawKey.fill(0)
    throw error
  }
}

function snapshotAad(snapshotId, index, chunks) {
  return new TextEncoder().encode(`${MLS_SNAPSHOT_FORMAT}:${snapshotId}:${index}:${chunks}`)
}

async function loadMlsSnapshot(storage, signer, account, vault) {
  const encryptedManifest = await vault.getItem('manifest')
  if (encryptedManifest == null) return
  const manifest = JSON.parse(await signer.nip44.decrypt(account, encryptedManifest))
  if (manifest?.format !== MLS_SNAPSHOT_FORMAT || !/^[0-9a-f]{32}$/.test(manifest.snapshotId) ||
      !Number.isSafeInteger(manifest.chunks) || manifest.chunks < 1 || manifest.chunks > MLS_SNAPSHOT_MAX_CHUNKS ||
      typeof manifest.wrappedKey !== 'string') {
    throw new Error('The encrypted MLS storage manifest is invalid. The saved session was not loaded.')
  }
  const rawKey = base64ToBytes(await signer.nip44.decrypt(account, manifest.wrappedKey))
  if (rawKey.byteLength !== 32) {
    rawKey.fill(0)
    throw new Error('The encrypted MLS storage key is invalid.')
  }
  let key
  try {
    key = await crypto.subtle.importKey('raw', rawKey, { name: 'AES-GCM' }, false, ['decrypt'])
  } finally {
    rawKey.fill(0)
  }
  const parts = []
  let size = 0
  for (let index = 0; index < manifest.chunks; index++) {
    const part = await vault.getItem(`chunk:${manifest.snapshotId}:${index}`)
    if (typeof part?.iv !== 'string' || typeof part?.ciphertext !== 'string') throw new Error('The encrypted MLS storage snapshot is incomplete.')
    const plaintext = await crypto.subtle.decrypt({
      name: 'AES-GCM',
      iv: base64ToBytes(part.iv),
      additionalData: snapshotAad(manifest.snapshotId, index, manifest.chunks)
    }, key, base64ToBytes(part.ciphertext))
    const data = new TextDecoder('utf-8', { fatal: true }).decode(plaintext)
    if (data.length > MLS_SNAPSHOT_CHUNK_CHARS || (index < manifest.chunks - 1 && data.length !== MLS_SNAPSHOT_CHUNK_CHARS)) {
      throw new Error('The encrypted MLS storage snapshot has an invalid chunk size.')
    }
    size += data.length
    if (size > MLS_SNAPSHOT_CHUNK_CHARS * MLS_SNAPSHOT_MAX_CHUNKS) throw new Error('The MLS storage snapshot exceeds its size limit.')
    parts.push(data)
  }
  storage.restore_mls_storage_json(parts.join(''))
}

async function saveMlsSnapshot(snapshot, signer, account, vault) {
  if (snapshot.length > MLS_SNAPSHOT_CHUNK_CHARS * MLS_SNAPSHOT_MAX_CHUNKS) {
    throw new Error('The MLS storage snapshot exceeds its size limit.')
  }
  const snapshotId = newSnapshotId()
  const chunks = Math.max(1, Math.ceil(snapshot.length / MLS_SNAPSHOT_CHUNK_CHARS))
  const rawKey = crypto.getRandomValues(new Uint8Array(32))
  let key
  let wrappedKey
  try {
    key = await crypto.subtle.importKey('raw', rawKey, { name: 'AES-GCM' }, false, ['encrypt'])
    wrappedKey = await signer.nip44.encrypt(account, bytesToBase64(rawKey))
  } finally {
    rawKey.fill(0)
  }
  for (let index = 0; index < chunks; index++) {
    const data = snapshot.slice(index * MLS_SNAPSHOT_CHUNK_CHARS, (index + 1) * MLS_SNAPSHOT_CHUNK_CHARS)
    const iv = crypto.getRandomValues(new Uint8Array(12))
    const ciphertext = await crypto.subtle.encrypt({
      name: 'AES-GCM', iv, additionalData: snapshotAad(snapshotId, index, chunks)
    }, key, new TextEncoder().encode(data))
    await vault.setItem(`chunk:${snapshotId}:${index}`, {
      iv: bytesToBase64(iv),
      ciphertext: bytesToBase64(new Uint8Array(ciphertext))
    })
  }
  const manifest = JSON.stringify({ format: MLS_SNAPSHOT_FORMAT, snapshotId, chunks, wrappedKey })
  await vault.setItem('manifest', await signer.nip44.encrypt(account, manifest))

  // The manifest is the commit point. Keep it and its chunks, then clear any
  // orphaned or superseded snapshots left by earlier interrupted writes.
  for (const key of await vault.keys()) {
    if (key.startsWith('chunk:') && !key.startsWith(`chunk:${snapshotId}:`)) await vault.removeItem(key)
  }
}

const MLS_MUTATIONS = new Set([
  'create_group', 'create_group_json', 'ingest_nostr_event_json', 'ingest_unsealed_json', 'ingest_json',
  'join_welcome_json', 'send_json', 'advance_convergence_json',
  'confirm_published_json', 'publish_failed', 'fresh_key_package_json',
  'delete_key_package_json'
])

/** Build an account-bound wasm engine with NIP-44 encrypted MLS persistence. */
export async function buildAccountBoundWasmEngine(storage, provider, vault, expectedAccount, accountStorageKey) {
  if (!vault) throw new Error('An account-scoped encrypted MLS vault is required.')
  const account = await provider.getPublicKey()
  if (expectedAccount && account !== expectedAccount) {
    throw new Error('The active browser account changed while initializing the wasm engine.')
  }
  const signer = bindSignerToAccount(provider, account)
  if (!(accountStorageKey instanceof Uint8Array) || accountStorageKey.byteLength !== 32) {
    throw new Error('An account-bound storage encryption key is required.')
  }
  await storage.set_mirror_encryption_key([...accountStorageKey])
  await storage.hydrate()
  await loadMlsSnapshot(storage, signer, account, vault)
  const proofJson = storage.prepare_account_identity_proof(account, BigInt(Math.floor(Date.now() / 1000)))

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

  await saveMlsSnapshot(storage.export_mls_storage_json(), signer, account, vault)
  await signer.getPublicKey()
  const engine = storage.into_engine()
  let saveQueue = Promise.resolve()
  let operationQueue = Promise.resolve()
  return new Proxy(engine, {
    get(target, property) {
      const value = Reflect.get(target, property, target)
      if (typeof property !== 'string' || !MLS_MUTATIONS.has(property) || typeof value !== 'function') return value
      return (...args) => {
        const operation = operationQueue.catch(() => {}).then(async () => {
          try {
            return await value.apply(target, args)
          } finally {
            const snapshot = target.export_mls_storage_json()
            const persist = saveQueue.catch(() => {}).then(async () => {
              await signer.getPublicKey()
              await saveMlsSnapshot(snapshot, signer, account, vault)
            })
            saveQueue = persist
            await persist
          }
        })
        operationQueue = operation
        return operation
      }
    }
  })
}
