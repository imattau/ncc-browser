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

test('profile retry can query through pending onboarding relays before a chat session exists', async () => {
  const connection = null
  const onboardingProfileContext = {
    pubkey: 'account',
    relays: ['wss://relay.example']
  }
  const requests = []
  const cache = createProfileLookupCache({
    getConnection: () => connection || onboardingProfileContext,
    async requestProfile(pubkey, context) {
      requests.push([pubkey, context])
      return { name: 'Pending account profile' }
    }
  })

  const result = await retryProfileDiscovery({
    lookupCache: cache,
    pubkey: 'account',
    retry: async () => ({ ready: false })
  })

  assert.deepEqual(result, {
    onboarding: { ready: false },
    profile: { name: 'Pending account profile' }
  })
  assert.deepEqual(requests, [['account', onboardingProfileContext]])
})

test('connected account profile lookup uses its selected relays for the sidebar profile', async () => {
  const accountRelays = ['wss://account-profile.example']
  const connection = { pubkey: 'account', relays: accountRelays }
  const requests = []
  const rendered = []
  const cache = createProfileLookupCache({
    getConnection: () => connection,
    async requestProfile(pubkey, current) {
      requests.push({ pubkey, relays: current.relays })
      return { name: 'Alice', pictureDataUrl: 'data:image/png;base64,AA==' }
    },
    onProfile: (pubkey, profile) => rendered.push({ pubkey, profile })
  })

  const profile = await cache.get(connection.pubkey)

  assert.deepEqual(requests, [{ pubkey: 'account', relays: accountRelays }])
  assert.deepEqual(profile, { name: 'Alice', pictureDataUrl: 'data:image/png;base64,AA==' })
  assert.deepEqual(rendered, [{ pubkey: 'account', profile }])
})

test('name-only profiles expire so failed avatar downloads can be retried', async () => {
  let now = 10
  let calls = 0
  const connection = { pubkey: 'account', relays: [] }
  const cache = createProfileLookupCache({
    getConnection: () => connection,
    now: () => now,
    profileTtlMs: 50,
    requestProfile: async () => {
      calls += 1
      return calls === 1 ? { name: 'Alice' } : { name: 'Alice', pictureDataUrl: 'data:image/png;base64,AA==' }
    }
  })
  assert.deepEqual(await cache.get('account'), { name: 'Alice' })
  assert.deepEqual(await cache.get('account'), { name: 'Alice' })
  assert.equal(calls, 1)
  now += 51
  assert.deepEqual(await cache.get('account'), { name: 'Alice', pictureDataUrl: 'data:image/png;base64,AA==' })
  assert.equal(calls, 2)
})

test('a missing kind-0 profile can appear before retry and be imported on the fresh lookup', async () => {
  let published = false
  let requestCount = 0
  const connection = { relays: ['wss://relay.example'] }
  const cache = createProfileLookupCache({
    getConnection: () => connection,
    requestProfile: async () => {
      requestCount += 1
      return published ? { name: 'New profile' } : null
    }
  })

  assert.equal(await cache.get('account'), null)
  assert.equal(cache.has('account'), true, 'an empty lookup is cached until an explicit retry')
  published = true
  const result = await retryProfileDiscovery({
    lookupCache: cache,
    pubkey: 'account',
    retry: async () => ({ ready: false, step: 'Profile' })
  })

  assert.equal(requestCount, 2)
  assert.deepEqual(result, {
    onboarding: { ready: false, step: 'Profile' },
    profile: { name: 'New profile' }
  })
  assert.deepEqual(cache.getCached('account'), { name: 'New profile' })
})

test('missing kind-0 lookups expire so a later contact profile becomes visible', async () => {
  let time = 100
  let published = false
  let requestCount = 0
  const connection = { relays: ['wss://relay.example'] }
  const cache = createProfileLookupCache({
    getConnection: () => connection,
    now: () => time,
    negativeTtlMs: 5_000,
    requestProfile: async () => {
      requestCount += 1
      return published ? { name: 'Published later' } : null
    }
  })

  assert.equal(await cache.get('contact'), null)
  assert.equal(await cache.get('contact'), null)
  assert.equal(requestCount, 1, 'the negative result is cached during its retry window')
  published = true
  time += 5_000
  assert.equal(cache.has('contact'), false, 'expired missing profiles are not reported as cached')
  assert.deepEqual(await cache.get('contact'), { name: 'Published later' })
  assert.equal(requestCount, 2)
})

test('profile retry leaves an empty kind-0 lookup uncached for another attempt', async () => {
  let requestCount = 0
  const cache = createProfileLookupCache({
    getConnection: () => ({ relays: ['wss://relay.example'] }),
    requestProfile: async () => {
      requestCount += 1
      return null
    }
  })

  await retryProfileDiscovery({ lookupCache: cache, pubkey: 'account', retry: async () => ({ ready: false }) })
  assert.equal(cache.has('account'), false)
  assert.equal(await cache.get('account'), null)
  assert.equal(requestCount, 2)
})

test('profile retry leaves a transient relay failure uncached for another attempt', async () => {
  let requestCount = 0
  const connection = { relays: ['wss://relay.example'] }
  const cache = createProfileLookupCache({
    getConnection: () => connection,
    requestProfile: async () => {
      requestCount += 1
      if (requestCount === 1) throw new Error('relay temporarily unavailable')
      return { name: 'Recovered profile' }
    }
  })

  await retryProfileDiscovery({ lookupCache: cache, pubkey: 'account', retry: async () => ({ ready: false }) })
  assert.equal(cache.has('account'), false)
  assert.deepEqual(await cache.get('account'), { name: 'Recovered profile' })
  assert.equal(requestCount, 2)
})

test('profile retry stops before the fresh lookup when the onboarding account changes', async () => {
  let active = true
  let requestCount = 0
  const cache = createProfileLookupCache({
    getConnection: () => ({ relays: ['wss://relay.example'] }),
    requestProfile: async () => { requestCount += 1; return { name: 'Wrong account' } }
  })

  const result = await retryProfileDiscovery({
    lookupCache: cache,
    pubkey: 'account-a',
    isCurrent: () => active,
    async retry() {
      active = false
      return { ready: false }
    }
  })

  assert.deepEqual(result, { onboarding: null, profile: null, stale: true })
  assert.equal(requestCount, 0, 'stale onboarding must not start a profile lookup')
  assert.equal(cache.has('account-a'), false)
})

test('profile retry discards a lookup result if the onboarding account changes in flight', async () => {
  let active = true
  const cache = createProfileLookupCache({
    getConnection: () => ({ relays: ['wss://relay.example'] }),
    async requestProfile() {
      active = false
      return { name: 'Wrong account' }
    }
  })

  const result = await retryProfileDiscovery({
    lookupCache: cache,
    pubkey: 'account-a',
    isCurrent: () => active,
    retry: async () => ({ ready: false })
  })

  assert.deepEqual(result, { onboarding: null, profile: null, stale: true })
  assert.equal(cache.has('account-a'), false)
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
