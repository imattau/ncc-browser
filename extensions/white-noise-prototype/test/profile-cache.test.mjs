import assert from 'node:assert/strict'
import test from 'node:test'
import { invalidateProfileLookup, isCurrentProfileLookup } from '../profile-cache.js'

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
