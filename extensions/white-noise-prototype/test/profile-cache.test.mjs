import assert from 'node:assert/strict'
import test from 'node:test'
import { createProfileLookupCache, invalidateProfileLookup, isCurrentProfileLookup, retryProfileDiscovery } from '../profile-cache.js'

test('profile retry invalidates cached and in-flight results', () => {
  const cache = new Map([['account', { name: 'stale' }]])
  const requests = new Map([['account', Promise.resolve({ name: 'stale' })]])
  const staleRequest = requests.get('account')

  invalidateProfileLookup(cache, requests, 'account')

  assert.equal(cache.has('account'), false)
  assert.equal(requests.has('account'), false)
  assert.equal(isCurrentProfileLookup(requests, 'account', staleRequest), false)
})

test('profile lookup remains current until a newer request replaces it', () => {
  const requests = new Map()
  const first = Promise.resolve(null)
  const second = Promise.resolve({ name: 'new' })
  requests.set('account', first)
  assert.equal(isCurrentProfileLookup(requests, 'account', first), true)
  requests.set('account', second)
  assert.equal(isCurrentProfileLookup(requests, 'account', first), false)
  assert.equal(isCurrentProfileLookup(requests, 'account', second), true)
})

test('profile retry completes Rust discovery before starting a fresh metadata lookup', async () => {
  let finishOldLookup
  let requestCount = 0
  const calls = []
  const connection = { relays: ['wss://relay.example'] }
  const cache = createProfileLookupCache({
    getConnection: () => connection,
    requestProfile: () => {
      requestCount += 1
      if (requestCount === 1) {
        calls.push('initial lookup')
        return new Promise(resolve => { finishOldLookup = resolve })
      }
      calls.push('lookup')
      return Promise.resolve({ name: 'published later' })
    }
  })
  const staleRequest = cache.get('account')
  await Promise.resolve()
  assert.equal(cache.hasPending('account'), true)
  const retry = retryProfileDiscovery({
    lookupCache: cache,
    pubkey: 'account',
    async retry() {
      calls.push('retry')
      assert.equal(cache.has('account'), false)
      assert.equal(cache.hasPending('account'), false)
      finishOldLookup({ name: 'stale' })
      await Promise.resolve()
      return { ready: false, step: 'Profile' }
    }
  })
  const result = await retry

  assert.deepEqual(calls, ['initial lookup', 'retry', 'lookup'])
  assert.equal(requestCount, 2)
  assert.equal(await staleRequest, null)
  assert.deepEqual(result, {
    onboarding: { ready: false, step: 'Profile' },
    profile: { name: 'published later' }
  })
  assert.deepEqual(cache.getCached('account'), { name: 'published later' })
})

test('profile lookup errors from a superseded request are ignored', async () => {
  let rejectLookup
  const reported = []
  const cache = createProfileLookupCache({
    getConnection: () => ({ account: 'current' }),
    requestProfile: () => new Promise((resolve, reject) => { rejectLookup = reject }),
    onError: (...args) => reported.push(args)
  })
  const staleRequest = cache.get('account')
  await Promise.resolve()
  cache.invalidate('account')
  rejectLookup(new Error('stale relay failure'))

  assert.equal(await staleRequest, null)
  assert.deepEqual(reported, [])
  assert.equal(cache.has('account'), false)
})
