import assert from 'node:assert/strict'
import test from 'node:test'
import { runFencedOnboardingAction } from '../onboarding-operation.js'

test('onboarding editor sends the reviewed revision and recovery epoch', async () => {
  const calls = []
  const accountOperations = {
    onboardingAction: async (...args) => { calls.push(args); return { ready: false, revision: 8 } }
  }
  const result = await runFencedOnboardingAction({
    accountRef: 'account-a', accountOperations, revision: 7, recoveryEpoch: 3,
    action: 'EditProfile', step: 'Profile', edit: { name: 'Agent' },
    getAccountRef: () => 'account-a', getAccountOperations: () => accountOperations
  })
  assert.deepEqual(calls, [['EditProfile', 'Profile', 7, 3, { name: 'Agent' }]])
  assert.deepEqual(result, { stale: false, snapshot: { ready: false, revision: 8 } })
})

test('discards a completed onboarding edit after its operation set changes', async () => {
  let finish
  const accountOperations = {
    onboardingAction: () => new Promise(resolve => { finish = resolve })
  }
  let currentOperations = accountOperations
  const pending = runFencedOnboardingAction({
    accountRef: 'account-a', accountOperations, revision: 7, recoveryEpoch: 3,
    action: 'EditDiscoveryRelays', step: 'Discovery', edit: { relays: ['wss://relay.example'] },
    getAccountRef: () => 'account-a', getAccountOperations: () => currentOperations
  })
  currentOperations = { onboardingAction() {} }
  finish({ ready: false, revision: 8 })
  assert.deepEqual(await pending, { stale: true })
})
