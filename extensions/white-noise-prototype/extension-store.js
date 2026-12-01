/** Namespaced Marmot key/value store with explicit packing for Chrome storage. */
export class ExtensionStore {
  constructor(prefix, storage = chrome.storage.local) {
    this.prefix = `marmot:${prefix}:`
    this.storage = storage
  }

  async getItem(key) {
    const value = (await this.storage.get(this.prefix + key))[this.prefix + key]
    if (value == null) return null
    return restoreStoredValue(value)
  }

  async setItem(key, value) {
    await this.storage.set({ [this.prefix + key]: packStoredValue(value) })
    return value
  }

  async removeItem(key) { await this.storage.remove(this.prefix + key) }
  /** Several stored values in one read, still in their stored form. */
  async rawEntries(keys) {
    const found = await this.storage.get(keys.map(key => this.prefix + key))
    return keys.map(key => [key, found[this.prefix + key]])
  }
  async clear() { for (const key of await this.keys()) await this.removeItem(key) }
  async keys() {
    const keys = this.storage.keys ? await this.storage.keys(this.prefix) : Object.keys(await this.storage.get(null)).filter(key => key.startsWith(this.prefix))
    return keys.map(key => key.slice(this.prefix.length))
  }
  async entries() {
    const entries = this.storage.entries ? await this.storage.entries(this.prefix) : Object.entries(await this.storage.get(null)).filter(([key]) => key.startsWith(this.prefix))
    return new Map(entries.map(([key, value]) => [key.slice(this.prefix.length), value]))
  }
}

const DATABASE_NAME = 'white-noise-marmot-state'
const OBJECT_STORE_NAME = 'key-value'

/** IndexedDB-backed durable store for Marmot state, without storage.local's fixed quota. */
export class IndexedDbStorageArea {
  encryptionKeys = new Map()
  defaultEncryptionAccount = null

  constructor({ indexedDBImpl = globalThis.indexedDB, databaseName = DATABASE_NAME } = {}) {
    if (!indexedDBImpl) throw new Error('This browser does not provide IndexedDB.')
    this.databasePromise = openDatabase(indexedDBImpl, databaseName)
  }

  async get(keys = null) {
    const db = await this.databasePromise
    const tx = db.transaction(OBJECT_STORE_NAME, 'readonly')
    const store = tx.objectStore(OBJECT_STORE_NAME)
    const done = transactionDone(tx)
    let result
    let storageKeys
    if (keys === null) {
      const [allKeys, values] = await Promise.all([requestResult(store.getAllKeys()), requestResult(store.getAll())])
      storageKeys = allKeys
      result = Object.fromEntries(allKeys.map((key, index) => [key, values[index]]))
    } else if (typeof keys === 'string') {
      const value = await requestResult(store.get(keys))
      storageKeys = [keys]
      result = value === undefined ? {} : { [keys]: value }
    } else if (Array.isArray(keys)) {
      const values = await Promise.all(keys.map(key => requestResult(store.get(key))))
      storageKeys = keys
      result = Object.fromEntries(keys.flatMap((key, index) => values[index] === undefined ? [] : [[key, values[index]]]))
    } else {
      const allKeys = Object.keys(keys)
      const values = await Promise.all(allKeys.map(key => requestResult(store.get(key))))
      storageKeys = allKeys
      result = Object.fromEntries(allKeys.map((key, index) => [key, values[index] === undefined ? keys[key] : values[index]]))
    }
    await done
    const keyAccounts = new Map(storageKeys.map(key => [key, accountForStorageKey(key) || (key.startsWith('marmot:') ? this.defaultEncryptionAccount : null)]))
    return this.#decryptEntries(result, keyAccounts)
  }

  async set(items) {
    const encrypted = {}
    for (const [key, value] of Object.entries(items)) {
      const account = accountForStorageKey(key) || (key.startsWith('marmot:') ? this.defaultEncryptionAccount : null)
      encrypted[key] = account ? await this.#encrypt(account, key, value) : value
    }
    const db = await this.databasePromise
    const tx = db.transaction(OBJECT_STORE_NAME, 'readwrite')
    const done = transactionDone(tx)
    const store = tx.objectStore(OBJECT_STORE_NAME)
    for (const [key, value] of Object.entries(encrypted)) store.put(value, key)
    await done
  }

  async remove(keys) {
    const db = await this.databasePromise
    const tx = db.transaction(OBJECT_STORE_NAME, 'readwrite')
    const done = transactionDone(tx)
    const store = tx.objectStore(OBJECT_STORE_NAME)
    for (const key of Array.isArray(keys) ? keys : [keys]) store.delete(key)
    await done
  }

  async clear() {
    const db = await this.databasePromise
    const tx = db.transaction(OBJECT_STORE_NAME, 'readwrite')
    const done = transactionDone(tx)
    tx.objectStore(OBJECT_STORE_NAME).clear()
    await done
  }

  async keys(prefix = '') {
    const db = await this.databasePromise
    const tx = db.transaction(OBJECT_STORE_NAME, 'readonly')
    const done = transactionDone(tx)
    const range = prefix ? globalThis.IDBKeyRange.bound(prefix, `${prefix}\uffff`) : undefined
    const keys = await requestResult(tx.objectStore(OBJECT_STORE_NAME).getAllKeys(range))
    await done
    return keys
  }

  async entries(prefix = '') {
    const db = await this.databasePromise
    const tx = db.transaction(OBJECT_STORE_NAME, 'readonly')
    const done = transactionDone(tx)
    const range = prefix ? globalThis.IDBKeyRange.bound(prefix, `${prefix}\uffff`) : undefined
    const store = tx.objectStore(OBJECT_STORE_NAME)
    const [keys, values] = await Promise.all([requestResult(store.getAllKeys(range)), requestResult(store.getAll(range))])
    await done
    const keyAccounts = new Map(keys.map(key => [key, accountForStorageKey(key) || (key.startsWith('marmot:') ? this.defaultEncryptionAccount : null)]))
    const decoded = await this.#decryptEntries(Object.fromEntries(keys.map((key, index) => [key, values[index]])), keyAccounts)
    return keys.map(key => [key, decoded[key]])
  }

  async setAccountEncryptionKey(pubkey, rawKey) {
    if (!/^[a-f0-9]{64}$/.test(pubkey) || !(rawKey instanceof Uint8Array) || rawKey.byteLength !== 32) {
      throw new Error('Invalid account key for encrypted Marmot storage.')
    }
    const key = await crypto.subtle.importKey('raw', rawKey, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt'])
    this.encryptionKeys.set(pubkey, key)
    this.defaultEncryptionAccount = pubkey
  }

  async encryptAccountEntries(pubkey) {
    const prefix = `marmot:account:${pubkey}:`
    const entries = await this.entries(prefix)
    if (entries.length) await this.set(Object.fromEntries(entries))
    // Read every row again through authenticated decryption before allowing
    // callers to remove the plaintext source copy.
    const verified = await this.entries(prefix)
    if (verified.length !== entries.length) throw new Error('Could not verify encrypted account storage migration.')
  }

  async #decryptEntries(entries, keyAccounts = new Map()) {
    const decoded = {}
    for (const [key, value] of Object.entries(entries)) {
      const account = keyAccounts.get(key) || accountForStorageKey(key) || value?.account
      if (value?.__nccEncrypted === STORAGE_ENCRYPTION_FORMAT && !account) {
        throw new Error(`Encrypted Marmot storage account is missing: ${key}`)
      }
      if (value?.__nccEncrypted === STORAGE_ENCRYPTION_FORMAT && account !== value.account) {
        throw new Error(`Encrypted Marmot storage account does not match its key: ${key}`)
      }
      decoded[key] = value?.__nccEncrypted === STORAGE_ENCRYPTION_FORMAT ? await this.#decrypt(account, key, value) : value
    }
    return decoded
  }

  async #encrypt(account, storageKey, value) {
    const key = this.encryptionKeys.get(account)
    if (!key) throw new Error(`Encrypted Marmot storage key is unavailable for account ${account}.`)
    const iv = crypto.getRandomValues(new Uint8Array(12))
    const plaintext = new TextEncoder().encode(JSON.stringify(packStoredValue(value)))
    const ciphertext = await crypto.subtle.encrypt({
      name: 'AES-GCM', iv, additionalData: storageAad(account, storageKey)
    }, key, plaintext)
    return {
      __nccEncrypted: STORAGE_ENCRYPTION_FORMAT,
      account,
      iv: bytesToBase64(iv),
      ciphertext: bytesToBase64(new Uint8Array(ciphertext))
    }
  }

  async #decrypt(account, storageKey, envelope) {
    const key = this.encryptionKeys.get(account)
    if (!key) throw new Error(`Encrypted Marmot storage key is unavailable for account ${account}.`)
    if (typeof envelope.iv !== 'string' || typeof envelope.ciphertext !== 'string') {
      throw new Error('Encrypted Marmot storage record is malformed.')
    }
    const plaintext = await crypto.subtle.decrypt({
      name: 'AES-GCM', iv: base64ToBytes(envelope.iv), additionalData: storageAad(account, storageKey)
    }, key, base64ToBytes(envelope.ciphertext))
    try { return restoreStoredValue(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(plaintext))) }
    catch { throw new Error('Encrypted Marmot storage record could not be decoded.') }
  }

  async replaceEntries(prefix, entries) {
    if (!prefix || !Array.isArray(entries)) throw new Error('Invalid Marmot recovery snapshot.')
    if (entries.some(entry => !Array.isArray(entry) || entry.length !== 2 || typeof entry[0] !== 'string' || !entry[0].startsWith(prefix))) {
      throw new Error('Recovery snapshot contains a record for another account.')
    }
    const encrypted = await Promise.all(entries.map(async ([key, value]) => {
      const account = accountForStorageKey(key)
      if (!account) throw new Error('Recovery snapshot contains a record outside the account namespace.')
      return [key, await this.#encrypt(account, key, value)]
    }))
    const db = await this.databasePromise
    const tx = db.transaction(OBJECT_STORE_NAME, 'readwrite')
    const done = transactionDone(tx)
    const store = tx.objectStore(OBJECT_STORE_NAME)
    const range = globalThis.IDBKeyRange.bound(prefix, `${prefix}\uffff`)
    const keys = await requestResult(store.getAllKeys(range))
    for (const key of keys) store.delete(key)
    for (const [key, value] of encrypted) store.put(value, key)
    await done
  }

  async close() {
    const db = await this.databasePromise
    db.close()
  }
}

/** Move existing Marmot records out of chrome.storage.local before first IDB use. */
export async function migrateMarmotStorage(sourceStorage, targetStorage, accountPubkey = null) {
  const source = await sourceStorage.get(null)
  const legacy = Object.fromEntries(Object.entries(source).filter(([key]) => isDurableMarmotKey(key, accountPubkey)))
  const keys = Object.keys(legacy)
  if (!keys.length) return 0

  // Copy before deleting. If the app exits mid-migration, the next launch retries
  // and IndexedDB values take precedence over the legacy source values.
  const alreadyCopied = await targetStorage.get(keys)
  const missing = Object.fromEntries(keys.filter(key => alreadyCopied[key] === undefined).map(key => [key, legacy[key]]))
  if (Object.keys(missing).length) await targetStorage.set(missing)
  const verified = await targetStorage.get(keys)
  const notCopied = keys.filter(key => verified[key] === undefined)
  if (notCopied.length) throw new Error(`Could not migrate ${notCopied.length} Marmot storage records.`)
  await sourceStorage.remove(keys)
  return keys.length
}

function isDurableMarmotKey(key, accountPubkey = null) {
  const stores = '(?:groups|rewind|keypackages|invites|ingest|history):'
  const legacy = new RegExp(`^marmot:${stores}`).test(key) || /^marmot:clientId$/.test(key)
  const account = key.match(/^marmot:account:([^:]+):/)
  if (account && accountPubkey && account[1] !== accountPubkey) return false
  const accountStore = new RegExp(`^marmot:account:[^:]+:${stores}`).test(key) || /^marmot:account:[^:]+:clientId$/.test(key)
  return legacy || accountStore
}

const STORAGE_ENCRYPTION_FORMAT = 'ncc-marmot-storage-v1'

function accountForStorageKey(key) {
  return key.match(/^marmot:account:([a-f0-9]{64}):/)?.[1] || null
}

function storageAad(account, key) {
  return new TextEncoder().encode(`${STORAGE_ENCRYPTION_FORMAT}:${account}:${key}`)
}

function openDatabase(indexedDBImpl, databaseName) {
  return new Promise((resolve, reject) => {
    const request = indexedDBImpl.open(databaseName, 1)
    request.onupgradeneeded = () => request.result.createObjectStore(OBJECT_STORE_NAME)
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error || new Error('Could not open Marmot storage.'))
    request.onblocked = () => reject(new Error('Marmot storage upgrade is blocked by another open companion window.'))
  })
}

function requestResult(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error || new Error('Marmot storage request failed.'))
  })
}

function transactionDone(transaction) {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve()
    transaction.onabort = () => reject(transaction.error || new Error('Marmot storage transaction was aborted.'))
    transaction.onerror = () => reject(transaction.error || new Error('Marmot storage transaction failed.'))
  })
}

export function packStoredValue(value) {
  if (typeof value === 'bigint') return { __nccType: 'bigint', value: value.toString() }
  if (value instanceof Uint8Array) return { __nccType: 'u8', value: bytesToBase64(value) }
  if (value instanceof ArrayBuffer) return { __nccType: 'u8', value: bytesToBase64(new Uint8Array(value)) }
  if (ArrayBuffer.isView(value)) return { __nccType: 'u8', value: bytesToBase64(new Uint8Array(value.buffer, value.byteOffset, value.byteLength)) }
  if (Array.isArray(value)) return value.map(packStoredValue)
  if (value && typeof value === 'object') {
    if (value instanceof Map) return { __nccType: 'map', entries: [...value].map(([key, item]) => [packStoredValue(key), packStoredValue(item)]) }
    if (value instanceof Set) return { __nccType: 'set', values: [...value].map(packStoredValue) }
    const result = {}
    for (const [key, item] of Object.entries(value)) result[key] = packStoredValue(item)
    return result
  }
  return value
}

export function restoreStoredValue(value) {
  if (Array.isArray(value)) return value.map(restoreStoredValue)
  if (!value || typeof value !== 'object') return value
  if (value.__nccType === 'bigint') return BigInt(value.value)
  if (value.__nccType === 'u8') return base64ToBytes(value.value)
  if (value.__nccType === 'map') return new Map(value.entries.map(([key, item]) => [restoreStoredValue(key), restoreStoredValue(item)]))
  if (value.__nccType === 'set') return new Set(value.values.map(restoreStoredValue))
  const result = {}
  for (const [key, item] of Object.entries(value)) result[key] = restoreStoredValue(item)
  return result
}

function bytesToBase64(bytes) {
  let binary = ''
  for (let index = 0; index < bytes.length; index += 0x8000) binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000))
  return btoa(binary)
}

function base64ToBytes(value) {
  const binary = atob(value)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index)
  return bytes
}
