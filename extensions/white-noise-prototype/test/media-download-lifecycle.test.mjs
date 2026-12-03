import assert from 'node:assert/strict'
import test from 'node:test'

import { assignPhotoUrl, consumeMediaDownloadResults, createPhotoRequestGate, isMediaUrlInUse, pruneMediaUrlCache, releasePhotoTarget, replacePhotoCacheEntry } from '../media-download-lifecycle.js'

test('consumes current media results and clears every plaintext buffer', async () => {
  const first = new Uint8Array([1, 2])
  const second = new Uint8Array([3, 4])
  const ready = []
  const result = await consumeMediaDownloadResults([
    { status: 'ready', data: first },
    { status: 'ready', data: second },
    { status: 'unavailable' }
  ], { onReady: row => { ready.push(row); return row.data.length === 2 } })

  assert.deepEqual(result, { failed: 1, stale: false })
  assert.equal(ready.length, 2)
  assert.deepEqual([...first], [0, 0])
  assert.deepEqual([...second], [0, 0])
})

test('stale media results are not consumed and all plaintext buffers are cleared', async () => {
  const first = new Uint8Array([1, 2])
  const second = new Uint8Array([3, 4])
  let consumeCount = 0
  const result = await consumeMediaDownloadResults([
    { status: 'ready', data: first },
    { status: 'ready', data: second }
  ], { isCurrent: () => false, onReady: () => { consumeCount += 1 } })

  assert.deepEqual(result, { failed: 0, stale: true })
  assert.equal(consumeCount, 0)
  assert.deepEqual([...first], [0, 0])
  assert.deepEqual([...second], [0, 0])
})

test('clears all media buffers even when preview creation throws', async () => {
  const bytes = new Uint8Array([1, 2, 3])
  await assert.rejects(consumeMediaDownloadResults([{ status: 'ready', data: bytes }], {
    onReady: () => { throw new Error('preview failed') }
  }), /preview failed/)
  assert.deepEqual([...bytes], [0, 0, 0])
})

test('photo request gate fences older responses targeting the same image', () => {
  const gate = createPhotoRequestGate()
  const image = {}
  const oldRequestIsCurrent = gate.begin(image)
  const latestRequestIsCurrent = gate.begin(image)
  assert.equal(oldRequestIsCurrent(), false)
  assert.equal(latestRequestIsCurrent(), true)
  gate.invalidate(image)
  assert.equal(latestRequestIsCurrent(), false)
})

test('replacing a cached photo revokes the previous object URL', () => {
  const cache = new Map([['account:group', { hash: 'old-hash', url: 'blob:old' }]])
  const revoked = []
  replacePhotoCacheEntry(cache, 'account:group', { hash: 'new-hash', url: 'blob:new' }, url => revoked.push(url))
  assert.deepEqual(revoked, ['blob:old'])
  assert.deepEqual(cache.get('account:group'), { hash: 'new-hash', url: 'blob:new' })
})

test('media cache pruning preserves visible previews and evicts dormant URLs in LRU order', () => {
  const cache = new Map([
    ['visible', { url: 'blob:visible', size: 6 }],
    ['dormant', { url: 'blob:dormant', size: 5 }],
    ['also-visible', { url: 'blob:also-visible', size: 4 }]
  ])
  const revoked = []
  const bytes = pruneMediaUrlCache(cache, 10,
    url => url === 'blob:visible' || url === 'blob:also-visible',
    url => revoked.push(url))

  assert.equal(bytes, 10)
  assert.deepEqual([...cache.keys()], ['visible', 'also-visible'])
  assert.deepEqual(revoked, ['blob:dormant'])
})

test('media cache keeps visible previews when they alone exceed the soft byte limit', () => {
  const cache = new Map([['visible', { url: 'blob:visible', size: 12 }]])
  const revoked = []
  const bytes = pruneMediaUrlCache(cache, 10, () => true, url => revoked.push(url))

  assert.equal(bytes, 12)
  assert.equal(cache.has('visible'), true)
  assert.deepEqual(revoked, [])
})

test('media cache pruning treats malformed sizes as zero without poisoning the byte count', () => {
  const cache = new Map([
    ['malformed', { url: 'blob:malformed', size: undefined }],
    ['oversize', { url: 'blob:oversize', size: 12 }],
    ['visible', { url: 'blob:visible', size: 5 }]
  ])
  const revoked = []
  const bytes = pruneMediaUrlCache(cache, 5, () => false, url => revoked.push(url))

  assert.equal(bytes, 5)
  assert.deepEqual([...cache.keys()], ['visible'])
  assert.deepEqual(revoked, ['blob:malformed', 'blob:oversize'])
})

test('media URL usage includes download links as well as rendered previews', () => {
  const url = 'blob:attachment'
  const elements = [
    { tagName: 'A', href: url },
    { tagName: 'IMG', src: 'blob:other', currentSrc: url },
    { tagName: 'VIDEO', src: 'blob:video', currentSrc: 'blob:video' }
  ]
  const documentRef = {
    selector: '',
    querySelectorAll(selector) { this.selector = selector; return elements }
  }

  assert.equal(isMediaUrlInUse(documentRef, url), true)
  assert.match(documentRef.selector, /a\[href\]/)
  assert.equal(isMediaUrlInUse(documentRef, 'blob:missing'), false)
})

test('clearing a cached photo revokes and deletes its cache entry', () => {
  const cache = new Map([['account:group', { hash: 'hash', url: 'blob:photo' }]])
  const revoked = []
  replacePhotoCacheEntry(cache, 'account:group', null, url => revoked.push(url))
  assert.deepEqual(revoked, ['blob:photo'])
  assert.equal(cache.has('account:group'), false)
})

test('assigning a photo revokes the target previous URL but retains a shared cache URL', () => {
  const target = { dataset: { imageUrl: 'blob:old' } }
  const revoked = []
  assignPhotoUrl(target, 'blob:cached', url => revoked.push(url))
  assert.deepEqual(revoked, ['blob:old'])
  assert.equal(target.dataset.imageUrl, 'blob:cached')
})

test('replacing a target does not revoke the previous URL while the cache owns it', () => {
  const target = { dataset: { imageUrl: 'blob:cached' } }
  const revoked = []
  assignPhotoUrl(target, 'blob:new', url => revoked.push(url), url => url === 'blob:cached')
  assert.deepEqual(revoked, [])
  assert.equal(target.dataset.imageUrl, 'blob:new')
})

test('releasing a target preserves cache-owned URLs and revokes unowned URLs', () => {
  const cachedTarget = { dataset: { imageUrl: 'blob:cached' }, style: { removeProperty() {} } }
  const temporaryTarget = { dataset: { imageUrl: 'blob:temporary' }, style: { removeProperty() {} } }
  const revoked = []
  releasePhotoTarget(cachedTarget, url => revoked.push(url), url => url === 'blob:cached')
  releasePhotoTarget(temporaryTarget, url => revoked.push(url), url => url === 'blob:cached')
  assert.deepEqual(revoked, ['blob:temporary'])
  assert.equal('imageUrl' in cachedTarget.dataset, false)
  assert.equal('imageUrl' in temporaryTarget.dataset, false)
})
