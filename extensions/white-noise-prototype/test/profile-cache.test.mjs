import assert from 'node:assert/strict'
import test from 'node:test'
import { invalidateProfileLookup, isCurrentProfileLookup, retryProfileDiscovery } from '../profile-cache.js'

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
  const cache = new Map([['account', null]])
  const staleRequest = Promise.resolve(null)
  const requests = new Map([['account', staleRequest]])
  const calls = []
  const result = await retryProfileDiscovery({
    cache,
    requests,
    pubkey: 'account',
    async retry() {
      calls.push('retry')
      assert.equal(cache.has('account'), false)
      assert.equal(requests.has('account'), false)
      return { ready: false, step: 'Profile' }
    },
    async lookup() {
      calls.push('lookup')
      assert.equal(cache.has('account'), false)
      assert.equal(requests.has('account'), false)
      return { name: 'published later' }
    }
  })

  assert.deepEqual(calls, ['retry', 'lookup'])
  assert.deepEqual(result, {
    onboarding: { ready: false, step: 'Profile' },
    profile: { name: 'published later' }
  })
  assert.equal(isCurrentProfileLookup(requests, 'account', staleRequest), false)
})
