import test from 'node:test'
import assert from 'node:assert/strict'
import { applyMarmotAppRelayChange, connectCompatibilitySession, connectMarmotAppAccount, createMarmotAccountOperations, createMarmotAppSession, createMarmotUiOperations, ensureMarmotAppAccount, refreshOptionalAccountMetadata } from '../marmot-app-session.js'
import { MAX_ATTACHMENT_BYTES, MAX_COMPATIBILITY_ATTACHMENT_BYTES } from '../attachment-limits.js'

const validImageTag = [
  'imeta', 'v encrypted-media-v2', 'locator blossom-v1 https://blossom.example/image',
  `ciphertext_sha256 ${'a'.repeat(64)}`, `plaintext_sha256 ${'b'.repeat(64)}`,
  `nonce ${'c'.repeat(24)}`, 'm image/png', 'filename photo.png'
]

test('Marmot account onboarding operations stay bound to the selected account', async () => {
  const calls = []
  const marmot = Object.fromEntries([
    'accountOverview', 'deviceLinkSnapshot', 'onboardingSnapshot', 'cancelOnboarding', 'onboardingAction'
  ].map(method => [method, async (...args) => { calls.push([method, ...args]); return method }]))
  const operations = createMarmotAccountOperations(marmot, 'active-account')
  await operations.accountOverview()
  await operations.deviceLinkSnapshot()
  await operations.onboardingSnapshot()
  await operations.cancelOnboarding()
  await operations.onboardingAction('EditProfile', 'Profile', 5, 2, { name: 'Agent' })
  assert.deepEqual(calls, [
    ['accountOverview', 'active-account'],
    ['deviceLinkSnapshot', 'active-account'],
    ['onboardingSnapshot', 'active-account'],
    ['cancelOnboarding', 'active-account'],
    ['onboardingAction', 'active-account', 'EditProfile', 'Profile', 5, 2, { name: 'Agent' }]
  ])
  assert.throws(() => createMarmotAccountOperations(marmot, ''), /runtime is unavailable/)
})

test('Inbox retry uses selected defaults when no user declaration was discovered', async () => {
  const calls = []
  const marmot = {
    republishAccountInboxRelays: async (...args) => { calls.push(['republish', ...args]) },
    setAccountInboxRelays: async (...args) => { calls.push(['set', ...args]) }
  }
  const defaults = ['wss://relay.eu.whitenoise.chat', 'wss://relay.us.whitenoise.chat']
  const fallbackOperations = createMarmotAccountOperations(marmot, 'account-ref', {
    inboxRelays: defaults,
    inboxKnown: false
  })
  await fallbackOperations.republishAccountInboxRelays()
  const userListOperations = createMarmotAccountOperations(marmot, 'other-account', {
    inboxRelays: ['wss://user-inbox.example'],
    inboxKnown: true
  })
  await userListOperations.republishAccountInboxRelays()

  assert.deepEqual(calls, [
    ['set', 'account-ref', defaults],
    ['republish', 'other-account']
  ])
})

test('optional account metadata refresh retries only skipped steps without changing sign-in readiness', async () => {
  const accountRef = 'a'.repeat(64)
  const calls = []
  const ready = (revision, profileStatus, followsStatus) => ({
    account_id_hex: accountRef,
    revision,
    recovery_epoch: 3,
    ready: true,
    steps: [
      { step: 'Profile', status: profileStatus, actions: profileStatus === 'Skipped' ? ['Retry'] : ['Retry'] },
      { step: 'Follows', status: followsStatus, actions: followsStatus === 'Skipped' ? ['Retry'] : ['Retry'] }
    ]
  })
  const operations = {
    async onboardingSnapshot() { return ready(1, 'Skipped', 'Skipped') },
    async onboardingAction(action, step, revision, epoch) {
      calls.push([action, step, revision, epoch])
      return step === 'Profile'
        ? ready(revision + 1, 'Passed', 'Skipped')
        : ready(revision + 1, 'Passed', 'Passed')
    },
    async runOnboarding() { throw new Error('No continuation is needed for available records.') }
  }
  const updates = []
  const result = await refreshOptionalAccountMetadata({
    accountOperations: operations,
    accountRef,
    snapshot: ready(1, 'Skipped', 'Skipped'),
    onSnapshot: value => updates.push(value)
  })
  assert.deepEqual(calls, [
    ['Retry', 'Profile', 1, 3],
    ['Retry', 'Follows', 2, 3]
  ])
  assert.equal(result.ready, true)
  assert.equal(result.steps.find(step => step.step === 'Profile').status, 'Passed')
  assert.equal(result.steps.find(step => step.step === 'Follows').status, 'Passed')
  assert.equal(updates.length, 2)
})

test('optional metadata refresh uses the account-bound Rust onboarding action facade', async () => {
  const accountRef = 'c'.repeat(64)
  const calls = []
  let snapshot = {
    account_id_hex: accountRef, revision: 1, recovery_epoch: 2, ready: true,
    steps: [
      { step: 'Profile', status: 'Skipped', actions: ['Retry'] },
      { step: 'Follows', status: 'Passed', actions: [] }
    ]
  }
  const marmot = {
    async onboardingSnapshot(ref) { calls.push(['snapshot', ref]); return snapshot },
    async onboardingAction(ref, ...args) {
      calls.push(['action', ref, ...args])
      snapshot = {
        account_id_hex: accountRef, revision: 2, recovery_epoch: 2, ready: true,
        steps: [
          { step: 'Profile', status: 'Passed', actions: [] },
          { step: 'Follows', status: 'Passed', actions: [] }
        ]
      }
      return snapshot
    }
  }
  const accountOperations = createMarmotAccountOperations(marmot, accountRef)
  const result = await refreshOptionalAccountMetadata({ accountOperations, accountRef })
  assert.equal(result.ready, true)
  assert.deepEqual(calls, [
    ['snapshot', accountRef],
    ['action', accountRef, 'Retry', 'Profile', 1, 2, undefined]
  ])
})

test('optional metadata refresh re-skips records that remain unavailable', async () => {
  const accountRef = 'b'.repeat(64)
  const calls = []
  const operations = {
    async onboardingAction(action, step, revision, epoch) {
      calls.push([action, step, revision, epoch])
      if (action === 'Retry') return {
        account_id_hex: accountRef, revision: 2, recovery_epoch: 4, ready: false,
        steps: [{ step: 'Profile', status: 'NeedsInput', actions: ['Retry', 'ContinueWithout'] }]
      }
      return {
        account_id_hex: accountRef, revision: 3, recovery_epoch: 4, ready: true,
        steps: [{ step: 'Profile', status: 'Skipped', actions: ['Retry'] }]
      }
    },
    async runOnboarding() { throw new Error('ContinueWithout completed onboarding.') }
  }
  const result = await refreshOptionalAccountMetadata({
    accountOperations: operations,
    accountRef,
    snapshot: {
      account_id_hex: accountRef, revision: 1, recovery_epoch: 4, ready: true,
      steps: [
        { step: 'Profile', status: 'Skipped', actions: ['Retry'] },
        { step: 'Follows', status: 'Passed', actions: ['Retry'] }
      ]
    }
  })
  assert.deepEqual(calls, [
    ['Retry', 'Profile', 1, 4],
    ['ContinueWithout', 'Profile', 2, 4]
  ])
  assert.equal(result.ready, true)
  assert.equal(result.steps[0].status, 'Skipped')
})

test('optional account overview stays behind the session backend boundary', async () => {
  const calls = []
  const overview = { available: true, chats: [] }
  const marmot = { accountOverview: async accountRef => { calls.push(accountRef); return overview } }
  const accountOperations = createMarmotUiOperations(createMarmotAppSession('pubkey', 'account-ref'), {
    marmot, compatibility: {}
  })
  const compatibilityOperations = createMarmotUiOperations({ backend: 'marmot-wasm', pubkey: 'pubkey', client: {} }, {
    marmot, compatibility: {}
  })

  assert.equal(await accountOperations.accountOverviewIfAvailable(), overview)
  assert.equal(await compatibilityOperations.accountOverviewIfAvailable(), null)
  assert.deepEqual(calls, ['account-ref'])
})

test('configured relay reconnect stays bound to the active MarmotApp account', async () => {
  const calls = []
  const relay = { url: 'wss://inbox.example', status: 'Connected' }
  const marmot = { reconnectAccountRelay: async (...args) => { calls.push(args); return relay } }
  const operations = createMarmotUiOperations(createMarmotAppSession('pubkey', 'account-ref'), {
    marmot, compatibility: {}
  })
  assert.equal(await operations.reconnectAccountRelay('wss://inbox.example'), relay)
  assert.deepEqual(calls, [['account-ref', 'wss://inbox.example']])
  assert.throws(() => operations.reconnectAccountRelay(''), /Choose a configured relay/)
})

test('participant roster page reads stay bound to the MarmotApp account', async () => {
  const calls = []
  const marmot = { groupMemberIdsPage: async (...args) => { calls.push(args); return [{ group_id_hex: 'aa', member_ids_hex: ['bb'] }] } }
  const operations = createMarmotUiOperations(createMarmotAppSession('pubkey', 'account-ref'), { marmot, compatibility: {} })
  const ids = ['aa']
  assert.deepEqual(await operations.groupMemberIdsPage(ids), [{ group_id_hex: 'aa', member_ids_hex: ['bb'] }])
  assert.deepEqual(calls, [['account-ref', ids]])
})

test('group runtime classification follows the projected group capability', () => {
  const rustOperations = createMarmotUiOperations(createMarmotAppSession('pubkey', 'account-ref'), {
    marmot: {}, compatibility: {}
  })
  const compatibilityOperations = createMarmotUiOperations({ client: {} }, {
    marmot: {}, compatibility: {}
  })
  assert.equal(rustOperations.isMarmotAppGroup({ marmotApp: true, idStr: 'rust-group' }), true)
  assert.equal(rustOperations.isMarmotAppGroup({ instance: {}, idStr: 'compat-group' }), false)
  assert.equal(compatibilityOperations.isMarmotAppGroup({ marmotApp: true, idStr: 'rust-group' }), true)
  assert.equal(compatibilityOperations.isMarmotAppGroup({ instance: {}, idStr: 'compat-group' }), false)
  assert.equal(rustOperations.isMarmotAppGroup(null), false)
})

test('account setup restores the matching signer and resumes onboarding through the session boundary', async () => {
  const calls = []
  const publicKey = 'A'.repeat(64)
  const relays = ['wss://relay.example']
  const staged = { account_id_hex: publicKey, ready: false, proposal: { step: 'Relays', inconclusive: true }, revision: 4, recovery_epoch: 2, steps: [{ step: 'Discovery', actions: ['EditDiscoveryRelays'], findings: [{ context: 'RecordDiscovery', issue: 'DiscoveryIncomplete' }] }] }
  const ready = { account_id_hex: publicKey, ready: true, steps: [] }
  const observed = []
  const marmot = {
    listAccounts: async () => [],
    beginExternalSignerOnboarding: async (...args) => { calls.push(['begin', ...args]); return staged },
    runOnboarding: async (...args) => { calls.push(['run', ...args]); return staged },
    onboardingAction: async (...args) => { calls.push(['action', ...args]); return ready }
  }
  const result = await ensureMarmotAppAccount({
    marmot,
    publicKey: publicKey.toLowerCase(),
    relays,
    resolveDiscoveryRelays: async (...args) => { calls.push(['discovery', ...args]); return ['wss://directory.example'] },
    onStatus: value => calls.push(['status', value]),
    onSnapshot: (...args) => observed.push(args)
  })

  assert.deepEqual(result, { accountRef: publicKey, snapshot: ready, inboxRelayDeclarationReady: true })
  assert.deepEqual(calls.map(call => call[0]), ['status', 'discovery', 'begin', 'status', 'run', 'action'])
  assert.deepEqual(calls.find(call => call[0] === 'action'), [
    'action', publicKey, 'EditDiscoveryRelays', 'Discovery', 4, 2, { discovery_relays: ['wss://directory.example'] }
  ])
  assert.equal(observed.length, 2)
  assert.equal(observed[0][0], publicKey)
  assert.equal(observed[0][1].ready, false)
  assert.equal(observed[1][1], ready)
})

test('unknown device discovery retries configured relays without auto-confirming one device', async () => {
  const publicKey = 'D'.repeat(64)
  const calls = []
  const unknown = revision => ({
    account_id_hex: publicKey,
    ready: false,
    revision,
    recovery_epoch: 1,
    proposal: null,
    single_device_notice: { discovery: 'Unknown', discovery_complete: false, other_packages: [] },
    steps: [
      {
        step: 'SingleDevice',
        status: 'NeedsInput',
        findings: [{ context: 'RecordDiscovery', issue: 'Unreachable', endpoint: 'wss://relay.damus.io' }],
        actions: ['ContinueAnyway', 'Retry', 'EditDiscoveryRelays']
      },
      { step: 'KeyPackage', status: 'Pending', actions: ['CancelOnboarding'] }
    ]
  })
  const marmot = {
    listAccounts: async () => [{ account_id_hex: publicKey, unlinked: false }],
    attachExternalSigner: async () => {},
    onboardingSnapshot: async () => unknown(1),
    runOnboarding: async () => { calls.push(['run']); return unknown(2) },
    onboardingAction: async (_account, action, step, revision, epoch, options) => {
      calls.push(['action', action, step, revision, epoch, options])
      return unknown(revision + 1)
    }
  }

  await assert.rejects(ensureMarmotAppAccount({
    marmot,
    publicKey,
    relays: ['wss://relay.eu.whitenoise.chat', 'wss://relay.us.whitenoise.chat'],
    resolveDiscoveryRelays: async () => ['wss://relay.eu.whitenoise.chat']
  }), error => {
    assert.match(error.message, /Secure account setup did not finish/)
    assert.equal(error.code, 'ONBOARDING_INCOMPLETE')
    assert.deepEqual(error.diagnostics.pendingSteps, [{
      step: 'SingleDevice', status: 'NeedsInput', actions: ['ContinueAnyway', 'Retry', 'EditDiscoveryRelays']
    }])
    assert.equal(error.diagnostics.deviceDiscovery, 'Unknown')
    assert.equal(error.diagnostics.deviceDiscoveryComplete, false)
    return true
  })

  assert.deepEqual(calls.filter(([kind]) => kind === 'action').map(([, action]) => action), [
    'EditDiscoveryRelays',
    'Retry'
  ])
  assert.equal(calls.some(([, action]) => action === 'ContinueAnyway'), false)
})

test('unknown or existing-device setup asks before continuing and resumes after approval', async () => {
  const publicKey = 'E'.repeat(64)
  const calls = []
  const pending = revision => ({
    account_id_hex: publicKey,
    ready: false,
    revision,
    recovery_epoch: 'epoch-1',
    proposal: null,
    single_device_notice: {
      discovery: 'OtherInstallationPossible',
      discovery_complete: true,
      other_packages: [{ slot_id: 'opaque-device-slot' }]
    },
    steps: [{ step: 'SingleDevice', status: 'NeedsInput', actions: ['ContinueAnyway', 'Retry'] }]
  })
  const ready = { account_id_hex: publicKey, ready: true, revision: 5, recovery_epoch: 'epoch-1', steps: [] }
  let onboardingRun = 0
  const marmot = {
    listAccounts: async () => [{ account_id_hex: publicKey, unlinked: false }],
    attachExternalSigner: async () => {},
    onboardingSnapshot: async () => pending(1),
    runOnboarding: async () => pending(onboardingRun++ === 0 ? 2 : 4),
    onboardingAction: async (_account, action, step, revision) => {
      calls.push([action, step, revision])
      if (action === 'Retry') return pending(3)
      assert.equal(action, 'ContinueAnyway')
      return ready
    }
  }

  const result = await ensureMarmotAppAccount({
    marmot,
    publicKey,
    relays: ['wss://relay.eu.whitenoise.chat'],
    resolveDiscoveryRelays: async () => ['wss://relay.eu.whitenoise.chat'],
    onConfirmSingleDevice: async snapshot => {
      calls.push(['confirm', snapshot.single_device_notice.discovery, snapshot.revision])
      return true
    }
  })

  assert.equal(result.snapshot.ready, true)
  assert.deepEqual(calls, [
    ['Retry', 'SingleDevice', 2],
    ['confirm', 'OtherInstallationPossible', 4],
    ['ContinueAnyway', 'SingleDevice', 4]
  ])
})

test('new npub-only accounts set the complete White Noise Inbox defaults after onboarding', async () => {
  const publicKey = 'B'.repeat(64)
  const calls = []
  const ready = { account_id_hex: publicKey, ready: true, steps: [] }
  const marmot = {
    listAccounts: async () => [],
    beginExternalSignerOnboarding: async (...args) => { calls.push(['begin', ...args]); return ready },
    setAccountInboxRelays: async (...args) => { calls.push(['set-inbox', ...args]); return {} }
  }

  const result = await ensureMarmotAppAccount({
    marmot,
    publicKey,
    relays: ['wss://relay.eu.whitenoise.chat', 'wss://relay.us.whitenoise.chat'],
    inboxRelays: ['wss://relay.eu.whitenoise.chat', 'wss://relay.us.whitenoise.chat'],
    inboxKnown: false,
    resolveDiscoveryRelays: async () => [],
    onStatus: value => calls.push(['status', value])
  })

  assert.equal(result.snapshot, ready)
  assert.equal(result.inboxRelayDeclarationReady, true)
  assert.deepEqual(calls.map(call => call[0]), ['status', 'begin', 'status', 'set-inbox'])
  assert.deepEqual(calls.at(-1), ['set-inbox', publicKey, ['wss://relay.eu.whitenoise.chat', 'wss://relay.us.whitenoise.chat']])
})

test('restored accounts retry a missing Inbox declaration without blocking sign-in on relay failure', async () => {
  const publicKey = 'C'.repeat(64)
  const calls = []
  const ready = { account_id_hex: publicKey, ready: true, steps: [] }
  const marmot = {
    listAccounts: async () => [{ account_id_hex: publicKey, unlinked: false }],
    attachExternalSigner: async (...args) => calls.push(['attach', ...args]),
    onboardingSnapshot: async (...args) => { calls.push(['snapshot', ...args]); return ready },
    setAccountInboxRelays: async (...args) => { calls.push(['set-inbox', ...args]); throw new Error('relay unavailable') }
  }
  const originalWarn = console.warn
  console.warn = () => {}
  let result
  try {
    result = await ensureMarmotAppAccount({
      marmot,
      publicKey,
      relays: ['wss://relay.eu.whitenoise.chat', 'wss://relay.us.whitenoise.chat'],
      inboxRelays: ['wss://relay.eu.whitenoise.chat', 'wss://relay.us.whitenoise.chat'],
      inboxKnown: false
    })
  } finally {
    console.warn = originalWarn
  }

  assert.equal(result.snapshot, ready)
  assert.equal(result.inboxRelayDeclarationReady, false)
  assert.deepEqual(calls.map(call => call[0]), ['attach', 'snapshot', 'set-inbox'])
})

test('inconclusive relay repair retries through the verified discovery source set', async () => {
  const publicKey = 'A'.repeat(64)
  const relays = ['wss://relay.eu.whitenoise.chat', 'wss://relay.us.whitenoise.chat']
  const calls = []
  const pending = {
    account_id_hex: publicKey, ready: false, revision: 3, recovery_epoch: 1,
    proposal: { step: 'Relays', inconclusive: true },
    steps: [{ step: 'Relays', actions: ['ApproveRepair', 'CancelRepair'] }]
  }
  const editable = {
    account_id_hex: publicKey, ready: false, revision: 4, recovery_epoch: 1, proposal: null,
    steps: [{
      step: 'Relays', status: 'RetryableFailure', actions: ['EditDiscoveryRelays', 'EditRelays'],
      findings: [
        { context: 'RecordDiscovery', issue: 'DiscoveryIncomplete' },
        { context: 'RecordDiscovery', issue: 'Unreachable' }
      ]
    }]
  }
  const afterDiscoveryEdit = { ...editable, revision: 5, steps: [{ step: 'Relays', actions: ['Retry'] }] }
  const ready = { account_id_hex: publicKey, ready: true, steps: [] }
  let runs = 0
  const marmot = {
    listAccounts: async () => [{ account_id_hex: publicKey, unlinked: false }],
    attachExternalSigner: async () => {},
    onboardingSnapshot: async () => pending,
    runOnboarding: async () => { calls.push(['run']); runs += 1; return runs === 1 ? pending : ready },
    onboardingAction: async (...args) => {
      calls.push(['action', ...args.slice(1)])
      if (args[1] === 'CancelRepair') return editable
      if (args[1] === 'EditDiscoveryRelays') return afterDiscoveryEdit
      throw new Error(`Unexpected action: ${args[1]}`)
    }
  }

  const result = await ensureMarmotAppAccount({
    marmot, publicKey, relays,
    resolveDiscoveryRelays: async () => ['wss://relay.eu.whitenoise.chat'],
    onSnapshot: () => {}
  })

  assert.equal(result.snapshot, ready)
  assert.deepEqual(calls[0], ['run'])
  assert.deepEqual(calls[1], ['action', 'CancelRepair', 'Relays', 3, 1])
  assert.deepEqual(calls[2], [
    'action', 'EditDiscoveryRelays', 'Relays', 4, 1,
    { discovery_relays: ['wss://relay.eu.whitenoise.chat'] }
  ])
  assert.deepEqual(calls[3], ['run'])
})

test('a thrown relay setup call refreshes and follows the Rust retry action', async () => {
  const publicKey = 'B'.repeat(64)
  const relays = ['wss://relay.eu.whitenoise.chat', 'wss://relay.us.whitenoise.chat']
  const calls = []
  const retryable = {
    account_id_hex: publicKey, ready: false, revision: 2, recovery_epoch: 1,
    proposal: null,
    steps: [{ step: 'Relays', status: 'NeedsInput', actions: ['Retry', 'EditDiscoveryRelays', 'CancelOnboarding'] }]
  }
  const ready = { account_id_hex: publicKey, ready: true, revision: 4, recovery_epoch: 1, steps: [] }
  let runCount = 0
  const marmot = {
    listAccounts: async () => [{ account_id_hex: publicKey, unlinked: false }],
    attachExternalSigner: async () => {},
    onboardingSnapshot: async () => { calls.push(['snapshot']); return retryable },
    runOnboarding: async () => {
      calls.push(['run'])
      if (++runCount === 1) throw new Error('Secure account setup did not finish.')
      return ready
    },
    onboardingAction: async (...args) => {
      calls.push(['action', ...args.slice(1)])
      if (args[1] === 'Retry') return { ...retryable, revision: 3, steps: [] }
      throw new Error(`Unexpected action: ${args[1]}`)
    }
  }

  const result = await ensureMarmotAppAccount({
    marmot, publicKey, relays,
    resolveDiscoveryRelays: async () => relays
  })

  assert.equal(result.snapshot, ready)
  assert.deepEqual(calls, [
    ['snapshot'],
    ['run'],
    ['snapshot'],
    ['action', 'Retry', 'Relays', 2, 1],
    ['run']
  ])
})

test('a repeated relay retry failure stops after one automatic Rust retry', async () => {
  const publicKey = 'C'.repeat(64)
  const relays = ['wss://relay.eu.whitenoise.chat', 'wss://relay.us.whitenoise.chat']
  const calls = []
  const retryable = {
    account_id_hex: publicKey, ready: false, revision: 2, recovery_epoch: 1,
    proposal: null,
    steps: [{ step: 'Relays', status: 'RetryableFailure', actions: ['Retry', 'CancelOnboarding'] }]
  }
  const marmot = {
    listAccounts: async () => [{ account_id_hex: publicKey, unlinked: false }],
    attachExternalSigner: async () => {},
    onboardingSnapshot: async () => { calls.push(['snapshot']); return retryable },
    runOnboarding: async () => {
      calls.push(['run'])
      throw new Error('relay setup stalled')
    },
    onboardingAction: async (...args) => {
      calls.push(['action', ...args.slice(1)])
      return { ...retryable, revision: retryable.revision + 1 }
    }
  }

  await assert.rejects(ensureMarmotAppAccount({
    marmot, publicKey, relays,
    resolveDiscoveryRelays: async () => relays
  }), /relay setup stalled/)
  assert.equal(calls.filter(([kind]) => kind === 'run').length, 2)
  assert.equal(calls.filter(([kind]) => kind === 'action').length, 1)
})

test('confirmed missing relay lists are repaired with selected White Noise defaults', async () => {
  const publicKey = 'A'.repeat(64)
  const relays = ['wss://relay.eu.whitenoise.chat', 'wss://relay.us.whitenoise.chat']
  const calls = []
  const missing = {
    account_id_hex: publicKey, ready: false, revision: 7, recovery_epoch: null, proposal: null,
    steps: [{
      step: 'Relays', status: 'NeedsInput', actions: ['Retry', 'EditDiscoveryRelays', 'UseRecommendedRelays', 'EditRelays'],
      findings: [{ context: 'RecordDiscovery', issue: 'Missing' }]
    }]
  }
  const proposal = {
    account_id_hex: publicKey, ready: false, revision: 8, recovery_epoch: null,
    proposal: { step: 'Relays', revision: 8, inconclusive: false, read_relays: relays, write_relays: relays },
    steps: [{ step: 'Relays', actions: ['ApproveRepair', 'CancelRepair'] }]
  }
  const approved = { ...proposal, revision: 9, proposal: null }
  const ready = { account_id_hex: publicKey, ready: true, steps: [] }
  let runs = 0
  const marmot = {
    listAccounts: async () => [{ account_id_hex: publicKey, unlinked: false }],
    attachExternalSigner: async () => {},
    onboardingSnapshot: async () => missing,
    runOnboarding: async () => { calls.push(['run']); runs += 1; return runs === 1 ? missing : ready },
    onboardingAction: async (...args) => {
      calls.push(['action', ...args.slice(1)])
      if (args[1] === 'EditRelays') return proposal
      if (args[1] === 'ApproveRepair') return approved
      throw new Error(`Unexpected action: ${args[1]}`)
    }
  }

  const result = await ensureMarmotAppAccount({
    marmot, publicKey, relays,
    resolveDiscoveryRelays: async () => ['wss://relay.eu.whitenoise.chat'],
    onSnapshot: () => {}
  })

  assert.equal(result.snapshot, ready)
  assert.deepEqual(calls[0], ['run'])
  assert.deepEqual(calls[1], ['action', 'EditRelays', 'Relays', 7, null, { read_relays: relays, write_relays: relays }])
  assert.deepEqual(calls[2], ['action', 'ApproveRepair', 'Relays', 8, null])
  assert.deepEqual(calls[3], ['run'])
})

test('account setup rejects a missing or mismatched Rust account reference', async () => {
  const publicKey = 'A'.repeat(64)
  for (const snapshot of [
    { account_id_hex: 'B'.repeat(64), ready: true, steps: [] },
    { account_id_hex: ` ${publicKey} `, ready: true, steps: [] },
    { ready: true, steps: [] }
  ]) {
    let exposed = false
    await assert.rejects(ensureMarmotAppAccount({
      marmot: {
        listAccounts: async () => [],
        beginExternalSignerOnboarding: async () => snapshot
      },
      publicKey,
      relays: ['wss://relay.example'],
      resolveDiscoveryRelays: async () => [],
      onSnapshot: () => { exposed = true }
    }), /account reference that does not match the active browser signer/)
    assert.equal(exposed, false)
  }
})

test('account setup rejects a restored snapshot for another signer before exposing it', async () => {
  const publicKey = 'A'.repeat(64)
  let exposed = false
  await assert.rejects(ensureMarmotAppAccount({
    marmot: {
      listAccounts: async () => [{ account_id_hex: publicKey, unlinked: false }],
      attachExternalSigner: async () => {},
      onboardingSnapshot: async () => ({ account_id_hex: 'B'.repeat(64), ready: true, steps: [] })
    },
    publicKey,
    relays: ['wss://relay.example'],
    resolveDiscoveryRelays: async () => [],
    onSnapshot: () => { exposed = true }
  }), /account reference that does not match the active browser signer/)
  assert.equal(exposed, false)
})

test('account setup rejects a resumed snapshot for another signer before exposing it', async () => {
  const publicKey = 'A'.repeat(64)
  let exposed = 0
  await assert.rejects(ensureMarmotAppAccount({
    marmot: {
      listAccounts: async () => [],
      beginExternalSignerOnboarding: async () => ({ account_id_hex: publicKey, ready: false, steps: [] }),
      runOnboarding: async () => ({ account_id_hex: 'B'.repeat(64), ready: true, steps: [] })
    },
    publicKey,
    relays: ['wss://relay.example'],
    resolveDiscoveryRelays: async () => [],
    onSnapshot: () => { exposed += 1 }
  }), /account reference that does not match the active browser signer/)
  assert.equal(exposed, 1)
})

test('fresh onboarding skips absent profile and follows without requiring metadata publication', async () => {
  const publicKey = 'A'.repeat(64)
  const profile = {
    account_id_hex: publicKey,
    ready: false,
    revision: 1,
    steps: [{ step: 'Profile', status: 'NeedsInput', actions: ['ContinueWithout', 'EditProfile'] }]
  }
  const follows = {
    account_id_hex: publicKey,
    ready: false,
    revision: 2,
    steps: [{ step: 'Follows', status: 'NeedsInput', actions: ['ContinueWithout', 'EditFollows'] }]
  }
  const ready = {
    account_id_hex: publicKey,
    ready: true,
    revision: 3,
    steps: [
      { step: 'Profile', status: 'Skipped' },
      { step: 'Follows', status: 'Skipped' }
    ]
  }
  const runSnapshots = [profile, follows, ready]
  const actions = []
  const marmot = {
    listAccounts: async () => [],
    beginExternalSignerOnboarding: async () => profile,
    runOnboarding: async () => runSnapshots.shift(),
    onboardingAction: async (_account, action, step) => {
      actions.push([action, step])
      return step === 'Profile' ? follows : ready
    }
  }

  const result = await ensureMarmotAppAccount({
    marmot,
    publicKey,
    relays: ['wss://relay.eu.whitenoise.chat'],
    inboxRelays: ['wss://relay.eu.whitenoise.chat'],
    resolveDiscoveryRelays: async () => ['wss://relay.eu.whitenoise.chat']
  })

  assert.equal(result.snapshot.ready, true)
  assert.deepEqual(actions, [
    ['ContinueWithout', 'Profile'],
    ['ContinueWithout', 'Follows']
  ])
})

test('fresh onboarding skips optional profile and follow lookup failures and continues setup', async () => {
  const publicKey = 'D'.repeat(64)
  const profileUnavailable = {
    account_id_hex: publicKey,
    ready: false,
    revision: 1,
    recovery_epoch: 2,
    steps: [{ step: 'Profile', status: 'RetryableFailure', actions: ['Retry', 'ContinueWithout'] }]
  }
  const followsUnavailable = {
    account_id_hex: publicKey,
    ready: false,
    revision: 3,
    recovery_epoch: 2,
    steps: [
      { step: 'Profile', status: 'Skipped', actions: ['Retry'] },
      { step: 'Follows', status: 'RetryableFailure', actions: ['Retry', 'ContinueWithout'] }
    ]
  }
  const ready = {
    account_id_hex: publicKey,
    ready: true,
    revision: 5,
    recovery_epoch: 2,
    steps: [
      { step: 'Profile', status: 'Skipped' },
      { step: 'Follows', status: 'Skipped' }
    ]
  }
  const runSnapshots = [profileUnavailable, followsUnavailable]
  const actions = []
  const marmot = {
    listAccounts: async () => [],
    beginExternalSignerOnboarding: async () => profileUnavailable,
    runOnboarding: async () => runSnapshots.shift(),
    onboardingAction: async (_account, action, step) => {
      actions.push([action, step])
      return step === 'Profile' ? followsUnavailable : ready
    }
  }

  const result = await ensureMarmotAppAccount({
    marmot,
    publicKey,
    relays: ['wss://relay.eu.whitenoise.chat'],
    inboxRelays: ['wss://relay.eu.whitenoise.chat'],
    resolveDiscoveryRelays: async () => ['wss://relay.eu.whitenoise.chat']
  })

  assert.equal(result.snapshot.ready, true)
  assert.deepEqual(actions, [
    ['ContinueWithout', 'Profile'],
    ['ContinueWithout', 'Follows']
  ])
})

test('account onboarding preserves MarmotApp-discovered profile and follows without asking the user', async () => {
  const publicKey = 'C'.repeat(64)
  const ready = {
    account_id_hex: publicKey,
    ready: true,
    revision: 7,
    steps: [
      { step: 'Profile', status: 'Passed', findings: [], actions: ['Retry'] },
      { step: 'Follows', status: 'Passed', findings: [], actions: ['Retry'] }
    ]
  }
  const calls = []
  const marmot = {
    listAccounts: async () => [],
    beginExternalSignerOnboarding: async (_key, options) => {
      calls.push(['begin', options])
      return ready
    },
    onboardingAction: async (...args) => {
      calls.push(['action', ...args])
      throw new Error('Discovered metadata should be accepted without an edit.')
    },
    runOnboarding: async () => {
      throw new Error('A ready metadata import should not restart onboarding.')
    }
  }
  const observed = []
  const result = await ensureMarmotAppAccount({
    marmot,
    publicKey,
    relays: ['wss://relay.eu.whitenoise.chat'],
    inboxRelays: ['wss://relay.us.whitenoise.chat'],
    resolveDiscoveryRelays: async () => ['wss://directory.example'],
    onSnapshot: (_account, snapshot) => observed.push(snapshot)
  })

  assert.equal(result.snapshot.ready, true)
  assert.deepEqual(result.snapshot.steps.slice(0, 2).map(step => [step.step, step.status]), [
    ['Profile', 'Passed'],
    ['Follows', 'Passed']
  ])
  assert.deepEqual(calls, [['begin', {
    default_relays: ['wss://relay.eu.whitenoise.chat'],
    inbox_relays: ['wss://relay.us.whitenoise.chat'],
    discovery_relays: ['wss://directory.example'],
    create_missing_inbox_list: true,
    pass_device_notice_when_none_found: true
  }]])
  assert.deepEqual(observed, [ready])
})

test('account setup rejects an onboarding-action snapshot for another signer before exposing it', async () => {
  const publicKey = 'A'.repeat(64)
  const pending = {
    account_id_hex: publicKey,
    ready: false,
    proposal: null,
    revision: 1,
    recovery_epoch: null,
    steps: [{ step: 'Discovery', actions: ['EditDiscoveryRelays'], findings: [{ context: 'RecordDiscovery', issue: 'Unreachable' }] }]
  }
  let exposed = 0
  await assert.rejects(ensureMarmotAppAccount({
    marmot: {
      listAccounts: async () => [],
      beginExternalSignerOnboarding: async () => pending,
      runOnboarding: async () => pending,
      onboardingAction: async () => ({ account_id_hex: 'B'.repeat(64), ready: true, steps: [] })
    },
    publicKey,
    relays: ['wss://relay.example'],
    resolveDiscoveryRelays: async () => ['wss://directory.example'],
    onSnapshot: () => { exposed += 1 }
  }), /account reference that does not match the active browser signer/)
  assert.equal(exposed, 1)
})

test('account setup rejects an account already unlinked from this device', async () => {
  await assert.rejects(ensureMarmotAppAccount({
    marmot: { listAccounts: async () => [{ account_id_hex: 'account', unlinked: true }] },
    publicKey: 'account',
    relays: [],
    resolveDiscoveryRelays: async () => []
  }), /device was removed/)
})

test('MarmotApp connection configures relays, completes onboarding, and loads account state', async () => {
  const calls = []
  const publicKey = 'A'.repeat(64)
  const relays = ['wss://relay.example']
  const snapshot = { account_id_hex: publicKey, ready: true, steps: [] }
  const accountState = { available: true, marmot_identity_hex: 'marmot-id' }
  const deviceLinkState = { prompts: [] }
  const marmot = {
    configureRelays: async values => calls.push(['configure', values]),
    listAccounts: async () => [],
    beginExternalSignerOnboarding: async (...args) => { calls.push(['begin', ...args]); return snapshot },
    accountOverview: async (...args) => { calls.push(['overview', ...args]); return accountState },
    deviceLinkSnapshot: async (...args) => { calls.push(['devices', ...args]); return deviceLinkState },
    onboardingSnapshot: async (...args) => { calls.push(['snapshot', ...args]); return snapshot }
  }
  const snapshots = []
  const result = await connectMarmotAppAccount({
    marmot,
    publicKey,
    relays,
    resolveDiscoveryRelays: async (...args) => { calls.push(['discovery', ...args]); return ['wss://directory.example'] },
    onStatus: status => calls.push(['status', status]),
    onSnapshot: (...args) => snapshots.push(args)
  })
  assert.equal(result.accountRef, publicKey)
  assert.equal(result.snapshot, snapshot)
  assert.equal(result.accountState, accountState)
  assert.equal(result.deviceLinkState, null)
  assert.equal(calls.some(call => call[0] === 'devices'), false)
  await result.accountOperations.onboardingSnapshot()
  assert.deepEqual(calls.map(call => call[0]), ['status', 'configure', 'status', 'status', 'discovery', 'begin', 'overview', 'snapshot'])
  assert.deepEqual(calls.at(-1), ['snapshot', publicKey])
  assert.equal(snapshots.length, 1)
  assert.deepEqual(calls.find(call => call[0] === 'begin'), [
    'begin', publicKey, {
      default_relays: relays,
      inbox_relays: relays,
      discovery_relays: ['wss://directory.example'],
      create_missing_inbox_list: true,
      pass_device_notice_when_none_found: true
    }
  ])
})

test('account setup silently applies the selected messaging and inbox relays', async () => {
  const publicKey = 'A'.repeat(64)
  const relayList = ['wss://relay.eu.whitenoise.chat', 'wss://relay.us.whitenoise.chat']
  const initial = {
    account_id_hex: publicKey,
    ready: false,
    proposal: null,
    revision: 1,
    recovery_epoch: null,
    steps: [{ step: 'Relays', status: 'NeedsInput', actions: ['EditRelays'] }]
  }
  const proposal = {
    ...initial,
    revision: 2,
    proposal: {
      step: 'Relays', revision: 2, inconclusive: false,
      read_relays: relayList.map(value => `${value}/`),
      write_relays: relayList.map(value => `${value}/`)
    },
    steps: [{ step: 'Relays', status: 'NeedsInput', actions: ['ApproveRepair', 'CancelRepair'] }]
  }
  const ready = { account_id_hex: publicKey, ready: true, proposal: null, steps: [] }
  const calls = []
  const marmot = {
    listAccounts: async () => [],
    beginExternalSignerOnboarding: async () => initial,
    runOnboarding: async () => initial,
    onboardingAction: async (...args) => {
      calls.push(args)
      return args[1] === 'EditRelays' ? proposal : ready
    }
  }

  const result = await ensureMarmotAppAccount({
    marmot,
    publicKey,
    relays: relayList,
    relayReadRelays: relayList,
    relayWriteRelays: relayList,
    inboxRelays: relayList,
    resolveDiscoveryRelays: async () => relayList
  })

  assert.equal(result.snapshot, ready)
  assert.deepEqual(calls, [
    [publicKey, 'EditRelays', 'Relays', 1, null, { read_relays: relayList, write_relays: relayList }],
    [publicKey, 'ApproveRepair', 'Relays', 2, null]
  ])
})

test('MarmotApp onboarding aborts before exposing a session when the active signer changes', async () => {
  const publicKey = 'A'.repeat(64)
  let currentPublicKey = publicKey
  let accountCallbacks = 0
  let snapshotCallbacks = 0
  const marmot = {
    configureRelays: async () => {},
    listAccounts: async () => [],
    beginExternalSignerOnboarding: async () => {
      currentPublicKey = 'B'.repeat(64)
      return { account_id_hex: publicKey, ready: true, steps: [] }
    },
    accountOverview: async () => {
      assert.fail('A stale account must not load its account state')
    }
  }
  await assert.rejects(connectMarmotAppAccount({
    marmot,
    publicKey,
    relays: ['wss://relay.example'],
    resolveDiscoveryRelays: async () => ['wss://directory.example'],
    getCurrentPublicKey: async () => currentPublicKey,
    onAccountOperations: () => { accountCallbacks += 1 },
    onSnapshot: () => { snapshotCallbacks += 1 }
  }), /browser account changed during MarmotApp setup/)
  assert.equal(accountCallbacks, 0)
  assert.equal(snapshotCallbacks, 0)
})

test('incomplete MarmotApp onboarding still publishes its bound operations for retry', async () => {
  const publicKey = 'B'.repeat(64)
  const pending = { account_id_hex: publicKey, ready: false, proposal: null, revision: 3, recovery_epoch: 1, steps: [{ step: 'Profile', status: 'NeedsInput' }] }
  let operations = null
  let snapshotCalls = 0
  const marmot = {
    configureRelays: async () => {},
    listAccounts: async () => [],
    beginExternalSignerOnboarding: async () => pending,
    runOnboarding: async () => pending,
    onboardingSnapshot: async accountRef => { assert.equal(accountRef, publicKey); snapshotCalls += 1; return pending }
  }
  await assert.rejects(connectMarmotAppAccount({
    marmot,
    publicKey,
    relays: ['wss://relay.example'],
    resolveDiscoveryRelays: async () => ['wss://directory.example'],
    onAccountOperations: value => { operations = value }
  }), /Secure account setup did not finish/)
  assert.ok(operations)
  assert.equal(snapshotCalls, 0)
  assert.deepEqual(await operations.onboardingSnapshot(), pending)
  assert.equal(snapshotCalls, 1)
})

test('relay changes restart MarmotApp and reattach the same account signer', async () => {
  const calls = []
  const previousRelays = ['wss://relay.eu.whitenoise.chat']
  const nextRelays = ['wss://relay.primal.net']
  const result = await applyMarmotAppRelayChange({
    configureRelays: async relays => calls.push(['configure', relays]),
    attachExternalSigner: async pubkey => {
      calls.push(['attach', pubkey])
      return 'account-ref'
    },
    previousRelays,
    nextRelays,
    publicKey: 'nostr-pubkey',
    accountRef: 'ACCOUNT-REF'
  })

  assert.equal(result, 'account-ref')
  assert.deepEqual(calls, [
    ['configure', nextRelays],
    ['attach', 'nostr-pubkey']
  ])
})

test('relay change restores old relays and signer if new runtime attachment fails', async () => {
  const calls = []
  let attachCount = 0
  const previousRelays = ['wss://relay.eu.whitenoise.chat']
  const nextRelays = ['wss://relay.primal.net']

  await assert.rejects(applyMarmotAppRelayChange({
    configureRelays: async relays => calls.push(['configure', relays]),
    attachExternalSigner: async pubkey => {
      attachCount += 1
      calls.push(['attach', pubkey])
      if (attachCount === 1) throw new Error('worker unavailable')
      return 'account-ref'
    },
    previousRelays,
    nextRelays,
    publicKey: 'nostr-pubkey',
    accountRef: 'account-ref'
  }), /worker unavailable/)

  assert.deepEqual(calls, [
    ['configure', nextRelays],
    ['attach', 'nostr-pubkey'],
    ['configure', previousRelays],
    ['attach', 'nostr-pubkey']
  ])
})

test('active MarmotApp relay changes stay behind the account session facade', async () => {
  const calls = []
  const session = createMarmotAppSession('nostr-pubkey', 'account-ref')
  const operations = createMarmotUiOperations(session, {
    marmot: {
      configureRelays: async relays => calls.push(['configure', relays]),
      attachExternalSigner: async pubkey => { calls.push(['attach', pubkey]); return 'ACCOUNT-REF' }
    },
    compatibility: {}
  })
  const previous = ['wss://relay.eu.whitenoise.chat']
  const next = ['wss://relay.primal.net']
  assert.equal(await operations.updateRuntimeRelays(previous, next), 'ACCOUNT-REF')
  assert.deepEqual(calls, [
    ['configure', next],
    ['attach', 'nostr-pubkey']
  ])
})

test('an active MarmotApp account selects the Rust runtime without a compatibility client', () => {
  const session = createMarmotAppSession('nostr-pubkey', 'account-ref', 'marmot-identity')
  assert.equal(session.backend, 'marmot-app')
  assert.equal(session.pubkey, 'nostr-pubkey')
  assert.equal(session.accountRef, 'account-ref')
  assert.equal(session.marmotIdentity, 'marmot-identity')
  assert.equal(session.client, null)
  assert.equal(session.live, null)
})

test('an absent MarmotApp account leaves the compatibility runtime available', () => {
  assert.equal(createMarmotAppSession('nostr-pubkey', null), null)
  assert.equal(createMarmotAppSession('nostr-pubkey', '   '), null)
})

test('compatibility connection is centralized and bound to the public key read by onboarding', async () => {
  const calls = []
  const runtime = { backend: 'marmot-wasm' }
  const compatibility = {
    connectWasm: async (...args) => { calls.push(args); return runtime }
  }
  const relays = ['wss://relay.example']
  const onProgress = stage => calls.push(['progress', stage])
  assert.equal(await connectCompatibilitySession({ compatibility, publicKey: 'active-pubkey', relays, onProgress }), runtime)
  assert.deepEqual(calls, [[relays, 'active-pubkey', onProgress]])
  assert.throws(() => connectCompatibilitySession({ compatibility, publicKey: '', relays }), /public key/)
  assert.throws(() => connectCompatibilitySession({ compatibility, publicKey: 'key', relays: [] }), /relay is required/)
})

test('direct conversations dispatch through the account runtime or compatibility client', async () => {
  const calls = []
  const rust = createMarmotAppSession('nostr-pubkey', 'account-ref')
  const rustOps = createMarmotUiOperations(rust, {
    marmot: { startDirectConversation: async (...args) => { calls.push(['rust', ...args]); return { group_id_hex: 'aabb' } } },
    compatibility: {}
  })
  assert.deepEqual(await rustOps.startDirectConversation('peer', 'Peer', ['wss://relay.example']), { group_id_hex: 'aabb' })

  const client = { backend: 'marmot-wasm' }
  const legacyOps = createMarmotUiOperations({ client }, {
    marmot: {},
    compatibility: {
      createDirectChat: async (...args) => {
        calls.push(['compatibility', ...args])
        return { id: new Uint8Array(32).fill(0xab), snapshot: { id: { malformed: 'snapshot object' } } }
      }
    }
  })
  assert.deepEqual(await legacyOps.startDirectConversation('peer', 'Peer', ['wss://relay.example']), { group_id_hex: 'ab'.repeat(32) })
  assert.deepEqual(calls, [
    ['rust', 'account-ref', 'peer'],
    ['compatibility', client, ['wss://relay.example'], 'peer', 'Peer']
  ])
})

test('member invitations dispatch through the shared facade for Rust and compatibility groups', async () => {
  const calls = []
  const pubkeys = ['a'.repeat(64), 'b'.repeat(64)]
  const rust = createMarmotAppSession('nostr-pubkey', 'account-ref')
  const rustOps = createMarmotUiOperations(rust, {
    marmot: { inviteGroupMembers: async (...args) => { calls.push(['rust', ...args]); return { operation: 'committed' } } },
    compatibility: {}
  })
  assert.deepEqual(await rustOps.inviteMembers({ marmotApp: true, idStr: 'group-hex' }, pubkeys, [pubkeys[1]]), { operation: 'committed' })

  const client = { backend: 'marmot-wasm', relays: ['wss://relay.example'] }
  const outcomes = [
    { kind: 'attempted', outcomes: [{ kind: 'succeeded' }] },
    { state: 'waiting', device_count: 1 }
  ]
  const compatOps = createMarmotUiOperations({ client, relays: client.relays }, {
    marmot: {},
    compatibility: { inviteContact: async (...args) => { calls.push(['compat', ...args]); return outcomes.shift() } }
  })
  const group = { id: new Uint8Array([1]) }
  assert.deepEqual(await compatOps.inviteMembers(group, pubkeys), {
    outcomes: [
      { kind: 'succeeded', account: pubkeys[0] },
      { kind: 'delivery', account: pubkeys[1], delivery: { state: 'waiting', device_count: 1 } }
    ]
  })
  assert.deepEqual(calls, [
    ['rust', 'account-ref', 'group-hex', pubkeys, [pubkeys[1]]],
    ['compat', client, group.id, pubkeys[0], client.relays],
    ['compat', client, group.id, pubkeys[1], client.relays]
  ])
  assert.throws(() => rustOps.inviteMembers({ marmotApp: true, idStr: 'group-hex' }, pubkeys, ['c'.repeat(64)]), /selected once from the invitation list/)
  assert.throws(() => rustOps.inviteMembers({ marmotApp: true, idStr: 'group-hex' }, [pubkeys[0], null]), /valid 64-character contact public key/)
  assert.throws(() => rustOps.inviteMembers({ marmotApp: true, idStr: 'group-hex' }, [pubkeys[0], pubkeys[0]]), /duplicate contacts/)
  assert.throws(() => rustOps.inviteMembers({ marmotApp: true, idStr: 'group-hex' }, pubkeys, [pubkeys[1], pubkeys[1]]), /selected once from the invitation list/)

  const selfInviteCalls = []
  const selfInviteSession = createMarmotAppSession(pubkeys[0], 'self-account-ref')
  const selfInviteOps = createMarmotUiOperations(selfInviteSession, {
    marmot: { inviteGroupMembers: async (...args) => selfInviteCalls.push(args) },
    compatibility: {}
  })
  assert.throws(() => selfInviteOps.inviteMembers({ marmotApp: true, idStr: 'group-hex' }, [pubkeys[0]]), /Adding another device for the same account is not supported/)
  assert.deepEqual(selfInviteCalls, [])
})

test('contact sharing dispatches through Rust text or compatibility contact operations', async () => {
  const calls = []
  const pubkey = 'a'.repeat(64)
  const rust = createMarmotAppSession('nostr-pubkey', 'account-ref')
  const rustOps = createMarmotUiOperations(rust, {
    marmot: { sendText: async (...args) => calls.push(['rust', ...args]) },
    compatibility: {},
    encodeNpub: key => `npub:${key}`
  })
  const rustGroup = { marmotApp: true, idStr: 'group-hex' }
  await rustOps.shareContacts(rustGroup, [pubkey])

  const client = { backend: 'marmot-wasm' }
  const legacyGroup = { id: new Uint8Array([1]) }
  const compatOps = createMarmotUiOperations({ client }, {
    marmot: {},
    compatibility: { shareContact: async (...args) => calls.push(['compat', ...args]) },
    encodeNpub: key => `npub:${key}`
  })
  await compatOps.shareContacts(legacyGroup, [pubkey])
  assert.deepEqual(calls, [
    ['rust', 'account-ref', 'group-hex', `nostr:npub:${pubkey}`, [['p', pubkey]]],
    ['compat', client, legacyGroup.id, `npub:${pubkey}`]
  ])
})

test('group-photo read and clear dispatch through the shared facade', async () => {
  const calls = []
  const photoBytes = new Uint8Array([1, 2, 3])
  const rust = createMarmotAppSession('nostr-pubkey', 'account-ref')
  const rustOps = createMarmotUiOperations(rust, {
    marmot: {
      groupDetails: async (...args) => { calls.push(['details', ...args]); return { image_present: true, image_media_type: 'image/webp', image_hash_hex: 'hash' } },
      downloadGroupImage: async (...args) => { calls.push(['download', ...args]); return { plaintext_base64: 'AQID' } },
      updateGroupImage: async (...args) => { calls.push(['clear-rust', ...args]) }
    },
    compatibility: {},
    decodeBase64: value => value === 'AQID' ? photoBytes.slice() : new Uint8Array()
  })
  const rustGroup = { marmotApp: true, idStr: 'rust-group' }
  const downloaded = await rustOps.readGroupImage(rustGroup, [])
  assert.equal(downloaded.kind, 'available')
  assert.deepEqual([...downloaded.bytes], [1, 2, 3])
  assert.equal(downloaded.mediaType, 'image/webp')
  assert.equal(downloaded.imageHash, 'hash')
  await rustOps.clearGroupImage(rustGroup)

  const client = { backend: 'marmot-wasm' }
  const legacyGroup = { id: new Uint8Array([9]) }
  const endpoints = ['https://blossom.example']
  const compatOps = createMarmotUiOperations({ client }, {
    marmot: {},
    compatibility: {
      readGroupImage: async (...args) => { calls.push(['read-compat', ...args]); return { kind: 'no-image' } },
      clearGroupImage: async (...args) => { calls.push(['clear-compat', ...args]) }
    }
  })
  assert.deepEqual(await compatOps.readGroupImage(legacyGroup, endpoints), { kind: 'no-image' })
  await compatOps.clearGroupImage(legacyGroup)
  assert.deepEqual(calls, [
    ['details', 'account-ref', 'rust-group'],
    ['download', 'account-ref', 'rust-group'],
    ['clear-rust', 'account-ref', 'rust-group', '', ''],
    ['read-compat', client, legacyGroup.id, endpoints],
    ['clear-compat', client, legacyGroup.id]
  ])
})

test('legacy groups, history, and invitations are loaded through session operations', async () => {
  const calls = []
  const client = { backend: 'marmot-wasm' }
  const group = { id: new Uint8Array([3]) }
  const history = [{ id: 'message' }]
  const invites = [{ rumor: { id: 'welcome' } }]
  const operations = createMarmotUiOperations({ client }, {
    marmot: {},
    compatibility: {
      listGroups: async (...args) => { calls.push(['groups', ...args]); return [group] },
      history: async (...args) => { calls.push(['history', ...args]); return history },
      getInvites: async (...args) => { calls.push(['invites', ...args]); return invites }
    }
  })
  const projection = { instance: group }
  assert.deepEqual(await operations.compatibilityGroups(), [group])
  assert.deepEqual(await operations.compatibilityHistory(projection), history)
  assert.deepEqual(await operations.compatibilityInvites(), invites)
  assert.deepEqual(calls, [
    ['groups', client],
    ['history', group],
    ['invites', client]
  ])
  const rustOnly = createMarmotUiOperations(createMarmotAppSession('pubkey', 'account-ref'), {
    marmot: {}, compatibility: {}
  })
  assert.deepEqual(await rustOnly.compatibilityGroups(), [])
  assert.deepEqual(await rustOnly.compatibilityInvites(), [])
})

test('compatibility watchers and invitation events are owned and cleaned up by the session facade', () => {
  const calls = []
  const events = new Map()
  const client = {
    backend: 'marmot-ts',
    invites: {
      on(event, listener) { events.set(event, listener); calls.push(['on', event]) },
      off(event, listener) {
        assert.equal(events.get(event), listener)
        events.delete(event)
        calls.push(['off', event])
      }
    }
  }
  const update = () => calls.push(['update'])
  const failure = () => calls.push(['failure'])
  const invitesChanged = event => calls.push(['invite', event])
  const operations = createMarmotUiOperations({ client }, {
    marmot: {},
    compatibility: {
      watchGroups: (actualClient, onChange, onError) => {
        assert.equal(actualClient, client)
        onChange({ type: 'changed' })
        onError(new Error('watch failed'))
        return () => calls.push(['stop-groups'])
      }
    }
  })
  const stop = operations.watchCompatibility(update, failure, invitesChanged)
  assert.deepEqual(calls, [['update'], ['failure'], ['on', 'decrypted'], ['on', 'read']])
  events.get('read')()
  stop()
  stop()
  assert.deepEqual(calls, [
    ['update'], ['failure'], ['on', 'decrypted'], ['on', 'read'],
    ['invite', 'read'], ['stop-groups'], ['off', 'decrypted'], ['off', 'read']
  ])
  assert.equal(events.size, 0)
})

test('compatibility group history listeners are removed together by the session facade', () => {
  const calls = []
  const makeEmitter = label => {
    const listeners = new Map()
    return {
      listeners,
      on(event, listener) { listeners.set(event, listener); calls.push(['on', label, event]) },
      off(event, listener) {
        assert.equal(listeners.get(event), listener)
        listeners.delete(event)
        calls.push(['off', label, event])
      }
    }
  }
  const group = makeEmitter('group')
  group.history = makeEmitter('history')
  const client = { backend: 'marmot-ts' }
  const operations = createMarmotUiOperations({ client }, { marmot: {}, compatibility: {} })
  const callbacks = {
    onChange() {},
    onHistoryChange() {},
    onRumor() {}
  }
  const stop = operations.watchCompatibilityGroup(group, callbacks)
  assert.deepEqual(calls, [
    ['on', 'group', 'changed'],
    ['on', 'history', 'removed'],
    ['on', 'history', 'cleared'],
    ['on', 'history', 'rumor']
  ])
  stop()
  stop()
  assert.deepEqual(calls.slice(4), [
    ['off', 'history', 'rumor'],
    ['off', 'history', 'cleared'],
    ['off', 'history', 'removed'],
    ['off', 'group', 'changed']
  ])
  assert.equal(group.listeners.size, 0)
  assert.equal(group.history.listeners.size, 0)
})

test('compatibility relay changes plan admin access and report per-group outcomes', async () => {
  const calls = []
  const group = { id: new Uint8Array([4]), name: 'Editable' }
  const relays = ['wss://relay.example']
  const client = { groups: { loadAll: async () => { calls.push(['load']); return [group] } } }
  const operations = createMarmotUiOperations({ client, pubkey: 'account-pubkey' }, {
    marmot: {},
    compatibility: {
      planGroupRelayUpdates: (...args) => {
        calls.push(['plan', ...args])
        return { update: [{ group, name: group.name }], adminRequired: ['Read only'] }
      },
      updateGroupRelays: async (...args) => {
        calls.push(['update', ...args])
        return { 'wss://relay.example': { ok: true } }
      }
    }
  })
  assert.deepEqual(await operations.updateCompatibilityGroupRelays(relays), {
    updated: ['Editable'], failed: [], adminRequired: ['Read only']
  })
  assert.deepEqual(calls, [
    ['load'],
    ['plan', [group], 'account-pubkey', relays],
    ['update', client, group.id, relays]
  ])
})

test('compatibility relay subscriptions reconnect behind the session facade', async () => {
  const calls = []
  const oldLive = { unsubscribe: () => calls.push(['stop-live']) }
  const oldInvites = { unsubscribe: () => calls.push(['stop-invites']) }
  const nextLive = { unsubscribe: () => {} }
  const nextInvites = { unsubscribe: () => {} }
  const client = {
    backend: 'marmot-ts',
    groups: {
      loadAll: async () => [],
      connectAll: options => { calls.push(['connect', options]); return nextLive }
    },
    invites: { listen: async relays => { calls.push(['listen', relays]); return nextInvites } }
  }
  const relays = ['wss://relay.new']
  const fallbackRelays = ['wss://relay.new', 'wss://relay.fallback']
  const operations = createMarmotUiOperations({ client, pubkey: 'account' }, {
    marmot: {},
    compatibility: {
      planGroupRelayUpdates: (...args) => { calls.push(['plan', ...args]); return { update: [], adminRequired: [] } },
      updateGroupRelays: async () => { throw new Error('no groups should be updated') }
    }
  })
  const result = await operations.updateCompatibilitySubscriptions({
    relays, fallbackRelays, live: oldLive, inviteListener: oldInvites
  })
  assert.equal(result.live, nextLive)
  assert.equal(result.inviteListener, nextInvites)
  assert.equal(result.refreshGroupWatcher, false)
  assert.deepEqual(result.relayUpdate, { updated: [], failed: [], adminRequired: [] })
  assert.deepEqual(calls, [
    ['stop-live'], ['stop-invites'], ['plan', [], 'account', relays],
    ['connect', { fallbackRelays }], ['listen', relays]
  ])
})

test('WASM relay subscription changes update the account-bound client and request a watcher refresh', async () => {
  const client = { backend: 'marmot-wasm', relays: ['wss://relay.old'] }
  const operations = createMarmotUiOperations({ client }, { marmot: {}, compatibility: {} })
  const live = { unsubscribe() {} }
  const inviteListener = { unsubscribe() {} }
  const result = await operations.updateCompatibilitySubscriptions({
    relays: ['wss://relay.new'], fallbackRelays: ['wss://relay.new', 'wss://relay.fallback'], live, inviteListener
  })
  assert.deepEqual(client.relays, ['wss://relay.new'])
  assert.equal(result.live, live)
  assert.equal(result.inviteListener, inviteListener)
  assert.equal(result.refreshGroupWatcher, true)
  assert.equal(result.relayUpdate, null)
})

test('relay settings apply through one normalized session operation', async () => {
  const calls = []
  const previousRelays = ['wss://relay.old']
  const relays = ['wss://relay.new']
  const fallbackRelays = ['wss://relay.new', 'wss://relay.fallback']
  const live = { unsubscribe() {} }
  const inviteListener = { unsubscribe() {} }
  const rust = createMarmotAppSession('nostr-pubkey', 'account-ref')
  const rustOperations = createMarmotUiOperations(rust, {
    marmot: {
      configureRelays: async values => calls.push(['configure', values]),
      attachExternalSigner: async pubkey => { calls.push(['attach', pubkey]); return 'account-ref' }
    },
    compatibility: {}
  })
  const rustResult = await rustOperations.applyRelaySettings({ previousRelays, relays, fallbackRelays, live, inviteListener })
  assert.equal(rustResult.live, live)
  assert.equal(rustResult.inviteListener, inviteListener)
  assert.equal(rustResult.refreshAccountWatcher, true)
  assert.equal(rustResult.refreshDeviceLinkState, true)
  assert.match(rustResult.summary, /MarmotApp runtime reconnected/)
  assert.deepEqual(calls, [['configure', relays], ['attach', 'nostr-pubkey']])

  const sameRelaysResult = await rustOperations.applyRelaySettings({ previousRelays: relays, relays, fallbackRelays, live, inviteListener })
  assert.equal(sameRelaysResult.refreshAccountWatcher, false)
  assert.equal(calls.length, 2)

  const nextLive = { unsubscribe() {} }
  const nextInviteListener = { unsubscribe() {} }
  const client = {
    backend: 'marmot-ts',
    groups: { loadAll: async () => [], connectAll: () => nextLive },
    invites: { listen: async () => nextInviteListener }
  }
  const compatOperations = createMarmotUiOperations({ client, pubkey: 'pubkey' }, {
    marmot: {},
    compatibility: {
      planGroupRelayUpdates: () => ({ update: [], adminRequired: [] })
    }
  })
  const compatResult = await compatOperations.applyRelaySettings({ previousRelays, relays, fallbackRelays, live, inviteListener })
  assert.equal(compatResult.live, nextLive)
  assert.equal(compatResult.inviteListener, nextInviteListener)
  assert.equal(compatResult.refreshGroupWatcher, false)
  assert.equal(compatResult.refreshAccountWatcher, false)
  assert.equal(compatResult.summary, 'Active group subscriptions refreshed. 0 group(s) updated.')
})

test('local chat lifecycle stays behind session operations', async () => {
  const calls = []
  const client = {
    groups: { destroy: async (...args) => { calls.push(['destroy', ...args]); return true } }
  }
  const history = { purgeMessages: async () => calls.push(['purge']) }
  const legacyGroup = { id: new Uint8Array([6]), instance: { history } }
  const compatibilityOperations = createMarmotUiOperations({ client }, { marmot: {}, compatibility: {} })
  await compatibilityOperations.clearLocalHistory(legacyGroup)
  await compatibilityOperations.deleteLocalChat(legacyGroup)

  const rust = createMarmotAppSession('pubkey', 'account-ref')
  const rustOperations = createMarmotUiOperations(rust, {
    marmot: { chatAction: async (...args) => { calls.push(['delete-rust', ...args]); return { deleted: true } } },
    compatibility: {}
  })
  assert.deepEqual(await rustOperations.deleteLocalChat({ marmotApp: true, idStr: 'group-hex' }), { deleted: true })
  assert.deepEqual(calls, [
    ['purge'],
    ['destroy', legacyGroup.id],
    ['delete-rust', 'account-ref', 'group-hex', 'delete_local']
  ])
  assert.throws(() => rustOperations.clearLocalHistory({ marmotApp: true }), /unavailable/)
})

test('invitation key-package publishing uses Rust account or compatibility session through one operation', async () => {
  const calls = []
  const rust = createMarmotAppSession('pubkey', 'account-ref')
  const rustOperations = createMarmotUiOperations(rust, {
    marmot: { publishKeyPackage: async (...args) => { calls.push(['rust', ...args]); return { key_package_bytes: 321 } } },
    compatibility: {}
  })
  assert.deepEqual(await rustOperations.publishKeyPackage(['wss://relay.example']), {
    summary: 'Your MarmotApp key package is ready for invitations.', error: false, warning: false
  })

  const client = { backend: 'marmot-wasm' }
  const relays = ['wss://relay.example']
  const compatibilityOperations = createMarmotUiOperations({ client, relays }, {
    marmot: {},
    compatibility: { createKeyPackage: async (...args) => {
      calls.push(['compatibility', ...args])
      return {
        publication: { responses: {
          'wss://relay.example': { ok: true },
          'wss://slow.example': { pending: true },
          'wss://bad.example': { message: 'offline' }
        } },
        inboxPublication: { 'wss://inbox.example': { ok: true } }
      }
    } }
  })
  assert.deepEqual(await compatibilityOperations.publishKeyPackage(), {
    summary: 'You can now be invited to a group. Your invitation is available on 1 relay(s), and incoming invites are set to 1 relay(s). Share your profile address with a contact. Still waiting for slow.example. Some relays are unavailable: bad.example (offline)',
    error: false,
    warning: true
  })
  assert.deepEqual(calls, [
    ['rust', 'account-ref'],
    ['compatibility', client, relays]
  ])

  const unavailableOperations = createMarmotUiOperations({ client, relays }, {
    marmot: {},
    compatibility: { createKeyPackage: async () => ({ publication: { responses: {} } }) }
  })
  assert.deepEqual(await unavailableOperations.publishKeyPackage(), {
    summary: 'Could not make invitations available. No relay accepted them. No relay response was received.',
    error: true,
    warning: false
  })

  const emptyRustOperations = createMarmotUiOperations(rust, {
    marmot: { publishKeyPackage: async () => null },
    compatibility: {}
  })
  assert.deepEqual(await emptyRustOperations.publishKeyPackage(), {
    summary: 'MarmotApp did not return a key package. Try again after account setup completes.',
    error: true,
    warning: false
  })
})

test('reaction summaries project Rust state or compatibility history through one operation', () => {
  const rust = createMarmotAppSession('A'.repeat(64), 'account-ref')
  const rustOperations = createMarmotUiOperations(rust, { marmot: {}, compatibility: {} })
  assert.deepEqual(rustOperations.summarizeReactions({ marmotApp: true }, {
    marmotReactions: { by_emoji: { '❤️': ['a'.repeat(64), 'b'.repeat(64)], '👍': ['b'.repeat(64)] } }
  }, []), [
    { emoji: '❤️', count: 2, reacted: true, reactors: ['a'.repeat(64), 'b'.repeat(64)] },
    { emoji: '👍', count: 1, reacted: false, reactors: ['b'.repeat(64)] }
  ])

  const client = { backend: 'marmot-wasm' }
  const history = [{ id: 'target' }]
  const target = { id: 'target' }
  let received
  const compatibilityOperations = createMarmotUiOperations({ client, pubkey: 'compat-pubkey' }, {
    marmot: {},
    compatibility: { summarizeReactions: (...args) => { received = args; return [{ emoji: '🔥', count: 1, reacted: true, reactors: ['compat-pubkey'] }] } }
  })
  assert.deepEqual(compatibilityOperations.summarizeReactions({ id: new Uint8Array([1]) }, target, history), [
    { emoji: '🔥', count: 1, reacted: true, reactors: ['compat-pubkey'] }
  ])
  assert.deepEqual(received, [history, 'target', 'compat-pubkey'])
})

test('recovery backup and restore stay bound to the session account', async () => {
  const calls = []
  const account = 'a'.repeat(64)
  const session = createMarmotAppSession(account, 'account-ref')
  const operations = createMarmotUiOperations(session, {
    marmot: {},
    compatibility: { createRecoveryBackup: async () => { throw new Error('must not use compatibility') } },
    recovery: {
      createBackup: async (...args) => { calls.push(['backup', ...args]); return { createdAt: 100 } },
      restoreBackup: async (...args) => { calls.push(['restore', ...args]); return { createdAt: 101 } }
    }
  })
  const servers = ['https://blossom.example']
  assert.deepEqual(await operations.createRecoveryBackup(servers), { createdAt: 100 })
  assert.deepEqual(await operations.restoreRecoveryBackup(account.toUpperCase()), { createdAt: 101 })
  assert.deepEqual(calls, [
    ['backup', account, servers],
    ['restore', account]
  ])
  assert.throws(() => operations.restoreRecoveryBackup('b'.repeat(64)), /currently connected account/)
  const noRecovery = createMarmotUiOperations(session, {
    marmot: {}, compatibility: { createRecoveryBackup: async () => ({ createdAt: 1 }) }
  })
  assert.throws(() => noRecovery.createRecoveryBackup(servers), /account recovery runtime is unavailable/)
})

test('device-link snapshots and mutations stay bound to the active MarmotApp account', async () => {
  const calls = []
  const session = createMarmotAppSession('pubkey', 'account-ref')
  const overview = { devices: [{ slot_id_hex: 'slot' }] }
  const linkSnapshot = { pending: [] }
  const methods = [
    'startDeviceLink', 'confirmDeviceLinkMatch', 'cancelDeviceLink', 'linkDevice',
    'declineDeviceLink', 'renameLinkedDevice', 'updateLinkedDeviceSettings', 'removeLinkedDevice',
    'linkedDevices', 'waitForUpdate', 'checkAccountRelays'
  ]
  const marmot = Object.fromEntries(methods.map(method => [method, async (...args) => { calls.push([method, ...args]); return method }]))
  marmot.accountOverview = async (...args) => { calls.push(['accountOverview', ...args]); return overview }
  marmot.deviceLinkSnapshot = async (...args) => { calls.push(['deviceLinkSnapshot', ...args]); return linkSnapshot }
  const operations = createMarmotUiOperations(session, { marmot, compatibility: {} })
  assert.deepEqual(await operations.deviceLinkState(), { linkState: linkSnapshot, devices: 'linkedDevices' })
  await operations.startDeviceLink()
  await operations.deviceLinkAction('confirm')
  await operations.deviceLinkAction('cancel')
  await operations.deviceLinkAction('link', { promptId: 'prompt', label: 'Desktop', addAllChats: true, bringHistory: false })
  await operations.deviceLinkAction('decline', { promptId: 'other-prompt' })
  await operations.updateLinkedDevice('rename', 'slot', 'Phone')
  await operations.updateLinkedDevice('settings', 'slot', { bringHistory: true })
  await operations.updateLinkedDevice('remove', 'slot')
  assert.deepEqual(await operations.accountOverview(), overview)
  await operations.waitForUpdate()
  await operations.checkAccountRelays()
  assert.throws(() => operations.deviceLinkAction('unknown'), /Unsupported device-link action/)
  assert.throws(() => operations.updateLinkedDevice('unknown', 'slot'), /Unsupported linked-device action/)
  assert.deepEqual(calls, [
    ['deviceLinkSnapshot', 'account-ref'],
    ['linkedDevices', 'account-ref'],
    ['startDeviceLink', 'account-ref'],
    ['confirmDeviceLinkMatch', 'account-ref'],
    ['cancelDeviceLink', 'account-ref'],
    ['linkDevice', 'account-ref', 'prompt', 'Desktop', true, false],
    ['declineDeviceLink', 'account-ref', 'other-prompt'],
    ['renameLinkedDevice', 'account-ref', 'slot', 'Phone'],
    ['updateLinkedDeviceSettings', 'account-ref', 'slot', { bringHistory: true }],
    ['removeLinkedDevice', 'account-ref', 'slot'],
    ['accountOverview', 'account-ref'],
    ['waitForUpdate'],
    ['checkAccountRelays', 'account-ref']
  ])
})

test('group creation and optional photo fallback stay behind the session facade', async () => {
  const calls = []
  const client = { backend: 'marmot-wasm' }
  const operations = createMarmotUiOperations({ client }, {
    marmot: {},
    decodeBase64: () => new Uint8Array([1, 2, 3]),
    compatibility: {
      createGroup: async (...args) => {
        calls.push(['create', ...args])
        return { snapshot: { id: new Uint8Array([10, 11]) } }
      },
      replaceGroupImage: async (...args) => {
        calls.push(['photo', ...args])
        throw new Error('Blossom upload failed')
      }
    }
  })
  const result = await operations.createGroup('Name', 'Description', 3600,
    { plaintext_base64: 'AQID', media_type: 'image/png' },
    { relays: ['wss://relay.example'], blossomReady: Promise.resolve([]), blossomServers: ['https://blossom.example'] })

  assert.deepEqual(result, { group_id_hex: '0a0b', photo_warning: 'Blossom upload failed' })
  assert.deepEqual(calls[0], ['create', client, ['wss://relay.example'], 'Name', 'Description', 3600, { seedNote: false }])
  assert.deepEqual(calls[1].slice(0, 2), ['photo', client])
  assert.deepEqual([...calls[1][3]], [0, 0, 0])
  assert.equal(calls[1][4], 'image/png')
  assert.deepEqual(calls[1][5], ['https://blossom.example'])
})

test('message sends and failed-send lookup use the active backend behind one facade', async () => {
  const calls = []
  const rust = createMarmotAppSession('nostr-pubkey', 'account-ref')
  const rustGroup = { marmotApp: true, idStr: 'rust-group' }
  const sourceBytes = new Uint8Array([1, 2, 3])
  const rustOperations = createMarmotUiOperations(rust, {
    encodeBase64: bytes => Buffer.from(bytes).toString('base64'),
    marmot: {
      sendText: async (...args) => { calls.push(['rust-text', ...args]); return { message_ids: ['rust-text-id'], accept_disposition: 'accepted_pending', published: 0 } },
      uploadMedia: async (...args) => { calls.push(['rust-media', ...args]); return { sent: { message_ids: ['rust-media-id'], accept_disposition: 'accepted_pending', published: 0 } } },
      timelineMessages: async (...args) => { calls.push(['rust-history', ...args]); return { messages: [{ message_id_hex: 'rust-text-id' }] } }
    },
    compatibility: {}
  })
  const file = { name: 'a.txt', type: 'text/plain', size: 3, arrayBuffer: async () => sourceBytes.buffer }
  await assert.rejects(rustOperations.sendMessage(rustGroup, 'too big', null, [
    { ...file, size: 13 * 1024 * 1024 }, { ...file, size: 13 * 1024 * 1024 }
  ]), /25 MB or less per message/)
  const prepared = []
  assert.deepEqual(await rustOperations.sendMessage(rustGroup, 'hello', { id: 'parent', pubkey: 'peer' }, [], id => prepared.push(id)), {
    saved: true, rumorId: 'rust-text-id', acceptDisposition: 'accepted_pending', published: 0
  })
  assert.deepEqual(await rustOperations.sendMessage(rustGroup, 'caption', { id: 'parent', pubkey: 'peer' }, [file], id => prepared.push(id)), {
    saved: true, rumorId: 'rust-media-id', acceptDisposition: 'accepted_pending', published: 0
  })
  assert.equal(await rustOperations.containsMessage(rustGroup, 'rust-text-id'), true)
  assert.deepEqual(prepared, ['rust-text-id', 'rust-media-id'])
  assert.deepEqual([...sourceBytes], [0, 0, 0])
  assert.deepEqual(calls, [
    ['rust-text', 'account-ref', 'rust-group', 'hello', [], 'parent'],
    ['rust-media', 'account-ref', 'rust-group', [{ file_name: 'a.txt', media_type: 'text/plain', plaintext_base64: 'AQID' }], 'caption', [['q', 'parent', '', 'peer']]],
    ['rust-history', 'account-ref', 'rust-group', { limit: 200 }]
  ])

  const client = { backend: 'marmot-wasm' }
  const history = []
  const queuedCallbacks = []
  const legacyGroup = { id: new Uint8Array([1]), instance: { history: { saveRumor: async rumor => history.push(rumor) } } }
  const transport = { upload: true }
  const legacyOperations = createMarmotUiOperations({ client, mediaTransport: transport }, {
    marmot: {},
    compatibility: {
      send: async (...args) => { calls.push(['legacy-text', ...args.slice(0, 4)]); args[4]('legacy-text-id'); args[5]?.('legacy-queued-id'); return { id: 'legacy-text-id' } },
      sendMedia: async (...args) => { calls.push(['legacy-media', ...args.slice(0, 6)]); args[6]('legacy-media-id'); return { id: 'legacy-media-id' } },
      history: async () => [{ id: 'legacy-text-id' }]
    }
  })
  const legacyPrepared = []
  await assert.rejects(legacyOperations.sendMessage(legacyGroup, 'too big', null, [
    { ...file, size: 13 * 1024 * 1024 }, { ...file, size: 13 * 1024 * 1024 }
  ]), /25 MB or less per message/)
  assert.deepEqual(await legacyOperations.sendMessage(legacyGroup, 'hello', null, [], id => legacyPrepared.push(id), id => queuedCallbacks.push(id)), { saved: true, rumorId: 'legacy-text-id' })
  assert.deepEqual(await legacyOperations.sendMessage(legacyGroup, 'caption', null, [file], id => legacyPrepared.push(id)), { saved: true, rumorId: 'legacy-media-id' })
  assert.equal(await legacyOperations.containsMessage(legacyGroup, 'legacy-text-id'), true)
  assert.deepEqual(legacyPrepared, ['legacy-text-id', 'legacy-media-id'])
  assert.deepEqual(queuedCallbacks, ['legacy-queued-id'])
  assert.deepEqual(history, [{ id: 'legacy-text-id' }])
})

test('Rust media send preserves image, video, audio, and generic file metadata', async () => {
  const calls = []
  const sourceBuffers = []
  const session = createMarmotAppSession('nostr-pubkey', 'account-ref')
  const group = { marmotApp: true, idStr: 'rust-group' }
  const operations = createMarmotUiOperations(session, {
    encodeBase64: bytes => Buffer.from(bytes).toString('base64'),
    marmot: {
      uploadMedia: async (...args) => {
        calls.push(args)
        return { sent: { message_ids: ['media-batch-id'], accept_disposition: 'published', published: 1 } }
      }
    },
    compatibility: {}
  })
  const media = [
    ['image.png', 'image/png', [1, 2]],
    ['clip.webm', 'video/webm', [3, 4, 5]],
    ['voice.ogg', 'audio/ogg', [6]],
    ['archive.bin', 'application/octet-stream', [7, 8]]
  ].map(([name, type, values]) => {
    const bytes = new Uint8Array(values)
    sourceBuffers.push(bytes)
    return { name, type, size: bytes.length, arrayBuffer: async () => bytes.buffer }
  })

  const result = await operations.sendMessage(group, 'caption', null, media)
  assert.deepEqual(result, {
    saved: true, rumorId: 'media-batch-id', acceptDisposition: 'published', published: 1
  })
  assert.deepEqual(calls, [[
    'account-ref', 'rust-group', [
      { file_name: 'image.png', media_type: 'image/png', plaintext_base64: 'AQI=' },
      { file_name: 'clip.webm', media_type: 'video/webm', plaintext_base64: 'AwQF' },
      { file_name: 'voice.ogg', media_type: 'audio/ogg', plaintext_base64: 'Bg==' },
      { file_name: 'archive.bin', media_type: 'application/octet-stream', plaintext_base64: 'Bwg=' }
    ], 'caption', []
  ]])
  assert.ok(sourceBuffers.every(bytes => bytes.every(byte => byte === 0)))
})

test('Rust media send rejects an invalid file name before reading file bytes', async () => {
  let reads = 0
  let uploads = 0
  const session = createMarmotAppSession('nostr-pubkey', 'account-ref')
  const operations = createMarmotUiOperations(session, {
    encodeBase64: () => { throw new Error('must not encode an invalid file') },
    marmot: {
      uploadMedia: async () => { uploads += 1; throw new Error('must not upload an invalid file') }
    },
    compatibility: {}
  })
  const group = { marmotApp: true, idStr: 'rust-group' }
  const file = {
    name: 'é'.repeat(128),
    type: 'application/octet-stream',
    size: 1,
    arrayBuffer: async () => { reads += 1; return new Uint8Array([1]).buffer }
  }

  await assert.rejects(operations.sendMessage(group, '', null, [file]), /invalid file name/i)
  assert.equal(reads, 0)
  assert.equal(uploads, 0)
})

test('Rust media keeps the full plaintext allowance and compatibility send rejects ciphertext overflow', async () => {
  let reads = 0
  let uploads = 0
  const session = createMarmotAppSession('nostr-pubkey', 'account-ref')
  const operations = createMarmotUiOperations(session, {
    encodeBase64: bytes => Buffer.from(bytes).toString('base64'),
    marmot: { uploadMedia: async () => { uploads += 1; return { sent: {} } } },
    compatibility: { sendMedia: async () => { uploads += 1; return { id: 'unexpected' } } }
  })
  const rustFile = { name: 'rust-limit.bin', type: 'application/octet-stream', size: MAX_ATTACHMENT_BYTES, arrayBuffer: async () => new Uint8Array([1]).buffer }
  await operations.sendMessage({ marmotApp: true, idStr: 'rust-group' }, '', null, [rustFile])
  assert.equal(uploads, 1)

  const compatibilityFile = {
    name: 'ciphertext-over-limit.bin', type: 'application/octet-stream', size: MAX_COMPATIBILITY_ATTACHMENT_BYTES + 1,
    arrayBuffer: async () => { reads += 1; throw new Error('must not read an over-limit file') }
  }
  await assert.rejects(operations.sendMessage({ id: new Uint8Array([1]) }, '', null, [compatibilityFile]), /25 MB or smaller/)
  assert.equal(reads, 0)
  assert.equal(uploads, 1)
})

test('group settings save supported Rust components or compatibility metadata APIs', async () => {
  const calls = []
  const rust = createMarmotAppSession('nostr-pubkey', 'account-ref')
  const rustOperations = createMarmotUiOperations(rust, {
    marmot: Object.fromEntries(['updateGroupImage', 'updateGroupProfile', 'updateMessageRetention']
      .map(method => [method, async (...args) => { calls.push([method, ...args]); return { accept_disposition: 'accepted_pending' } }])),
    compatibility: {}
  })
  const rustGroup = { marmotApp: true, idStr: 'rust-group' }
  assert.deepEqual(await rustOperations.saveGroupSettings(rustGroup, {
    name: 'New name', description: 'New description', retentionSeconds: 3600,
    photo: { plaintext_base64: 'AQID', media_type: 'image/png' }
  }), { acceptDisposition: 'accepted_pending' })
  assert.deepEqual(calls, [
    ['updateGroupImage', 'account-ref', 'rust-group', 'AQID', 'image/png'],
    ['updateGroupProfile', 'account-ref', 'rust-group', 'New name', 'New description'],
    ['updateMessageRetention', 'account-ref', 'rust-group', 3600]
  ])

  const client = { backend: 'marmot-wasm' }
  const photoBytes = new Uint8Array([1, 2, 3])
  const legacyOperations = createMarmotUiOperations({ client }, {
    decodeBase64: () => photoBytes,
    marmot: {},
    compatibility: {
      replaceGroupImage: async (...args) => { calls.push(['replace', ...args]) },
      updateGroupMetadata: async (...args) => { calls.push(['metadata', ...args]) },
      updateGroupRelays: async (...args) => { calls.push(['relays', ...args]) }
    }
  })
  const legacyGroup = { id: new Uint8Array([1]) }
  assert.deepEqual(await legacyOperations.saveGroupSettings(legacyGroup, {
    name: 'Legacy name', description: 'Legacy description', retentionSeconds: 0,
    relays: ['wss://relay.example'], photo: { plaintext_base64: 'AQID', media_type: 'image/png' },
    blossomReady: Promise.resolve([]), blossomServers: ['https://blossom.example']
  }), { acceptDisposition: 'complete' })
  assert.deepEqual([...photoBytes], [0, 0, 0])
  assert.deepEqual(calls.slice(-3), [
    ['replace', client, legacyGroup.id, photoBytes, 'image/png', ['https://blossom.example']],
    ['metadata', client, legacyGroup.id, { name: 'Legacy name', description: 'Legacy description', messageRetention: 0 }],
    ['relays', client, legacyGroup.id, ['wss://relay.example']]
  ])
})

test('missing Rust mutation dispositions resolve to completion unknown', async () => {
  const session = createMarmotAppSession('pubkey', 'account-ref')
  const marmot = {
    chatAction: async () => ({}),
    removeGroupMember: async () => ({}),
    setGroupMemberAdmin: async () => ({ accept_disposition: 'future-status' }),
    enableGroupMedia: async () => undefined,
    updateGroupProfile: async () => ({}),
    updateMessageRetention: async () => ({ accept_disposition: 'published' })
  }
  const operations = createMarmotUiOperations(session, { marmot, compatibility: {} })
  const group = { marmotApp: true, idStr: 'group-id', name: 'Group' }

  assert.deepEqual(await operations.leaveGroup(group), { status: 'unknown' })
  assert.deepEqual(await operations.updateGroupMember(group, 'member-id', 'remove'), {
    accept_disposition: 'completion_unknown'
  })
  assert.deepEqual(await operations.updateGroupMember(group, 'member-id', 'set-admin', true), {
    accept_disposition: 'completion_unknown'
  })
  assert.deepEqual(await operations.enableGroupMedia(group, ['https://blossom.example']), {
    accept_disposition: 'completion_unknown'
  })
  assert.deepEqual(await operations.saveGroupSettings(group, {
    name: 'Group', description: '', retentionSeconds: 0
  }), { acceptDisposition: 'completion_unknown' })
})

test('group photo clearing is staged with the shared settings save operation', async () => {
  const calls = []
  const rust = createMarmotAppSession('nostr-pubkey', 'account-ref')
  const rustOperations = createMarmotUiOperations(rust, {
    marmot: Object.fromEntries(['updateGroupImage', 'updateGroupProfile', 'updateMessageRetention']
      .map(method => [method, async (...args) => { calls.push([method, ...args]); return { accept_disposition: 'published' } }])),
    compatibility: {}
  })
  await rustOperations.saveGroupSettings({ marmotApp: true, idStr: 'rust-group' }, {
    name: 'Group', description: '', retentionSeconds: 0, clearPhoto: true
  })
  assert.deepEqual(calls.slice(0, 1), [['updateGroupImage', 'account-ref', 'rust-group', '', '']])

  const client = { backend: 'marmot-wasm' }
  const legacyGroup = { id: new Uint8Array([1]) }
  const legacyOperations = createMarmotUiOperations({ client }, {
    marmot: {},
    compatibility: {
      clearGroupImage: async (...args) => calls.push(['clear-legacy', ...args]),
      updateGroupMetadata: async (...args) => calls.push(['metadata', ...args])
    }
  })
  await legacyOperations.saveGroupSettings(legacyGroup, {
    name: 'Group', description: '', retentionSeconds: 0, clearPhoto: true
  })
  assert.deepEqual(calls.slice(-2), [
    ['clear-legacy', client, legacyGroup.id],
    ['metadata', client, legacyGroup.id, { name: 'Group', description: '', messageRetention: 0 }]
  ])
})

test('Rust group relay edits fail before any supported settings mutation', async () => {
  const calls = []
  let rejectProfile = false
  const rust = createMarmotAppSession('nostr-pubkey', 'account-ref')
  const operations = createMarmotUiOperations(rust, {
    marmot: {
      async updateGroupImage(...args) { calls.push('photo'); return { accept_disposition: 'accepted_pending' } },
      async updateGroupProfile(...args) {
        calls.push('profile')
        if (rejectProfile) throw new Error('profile update rejected')
      },
      async updateMessageRetention(...args) { calls.push('retention') },
      async updateGroupRelays(...args) { calls.push('relays') }
    },
    compatibility: {}
  })

  await assert.rejects(operations.saveGroupSettings({ marmotApp: true, idStr: 'rust-group' }, {
    name: 'Group', description: '', retentionSeconds: 0,
    relays: ['wss://relay.example'], photo: { plaintext_base64: 'AQID', media_type: 'image/png' }
  }), /Shared group relay changes are not supported by the MarmotApp runtime yet\./)
  assert.deepEqual(calls, [])

  rejectProfile = true
  await assert.rejects(operations.saveGroupSettings({ marmotApp: true, idStr: 'rust-group' }, {
    name: 'Group', description: '', retentionSeconds: 0,
    photo: { plaintext_base64: 'AQID', media_type: 'image/png' }
  }), /Some group changes may already have been submitted\. The update stopped at group profile: profile update rejected\. Review the group before retrying\./)
  assert.deepEqual(calls, ['photo', 'profile'])
})

test('compatibility group settings report earlier submissions when a later step fails', async () => {
  const calls = []
  const client = { backend: 'marmot-wasm' }
  const group = { id: new Uint8Array([1]) }
  const operations = createMarmotUiOperations({ client }, {
    marmot: {},
    compatibility: {
      async updateGroupMetadata(...args) { calls.push('metadata') },
      async updateGroupRelays(...args) { calls.push('relays'); throw new Error('relay update rejected') }
    }
  })

  await assert.rejects(operations.saveGroupSettings(group, {
    name: 'Group', description: '', retentionSeconds: 0, relays: ['wss://relay.example']
  }), /Some group changes may already have been submitted\. The update stopped at relay settings: relay update rejected\. Review the group before retrying\./)
  assert.deepEqual(calls, ['metadata', 'relays'])
})

test('invitation delivery inspection and retry stay bound to the active MarmotApp account', async () => {
  const calls = []
  const session = createMarmotAppSession('nostr-pubkey', 'account-ref')
  const operations = createMarmotUiOperations(session, {
    marmot: {
      groupInviteDeliveries: async (...args) => { calls.push(['deliveries', ...args]); return [] },
      allInviteDeliveries: async (...args) => {
        calls.push(['all-deliveries', ...args])
        return [{ devices: [
          { delivery_id_hex: 'welcome-message-id', state: { sending: {} } },
          { delivery_id_hex: 'stale-welcome-id', state: 'undeliverable' }
        ] }]
      },
      pendingWelcomeDeliveries: async (...args) => { calls.push(['pending', ...args]); return [] },
      redeliverWelcome: async (...args) => { calls.push(['retry', ...args]); return {} }
    },
    compatibility: {}
  })
  const group = { marmotApp: true, idStr: 'group-hex' }

  await operations.inviteDeliveries(group)
  await operations.allInviteDeliveries()
  await operations.pendingWelcomeDeliveries()
  await operations.redeliverWelcome('welcome-message-id')
  await assert.rejects(operations.redeliverWelcome('stale-welcome-id'), /no longer queued for retry/)

  assert.deepEqual(calls, [
    ['deliveries', 'account-ref', 'group-hex'],
    ['all-deliveries', 'account-ref'],
    ['pending', 'account-ref'],
    ['all-deliveries', 'account-ref'],
    ['retry', 'account-ref', 'welcome-message-id'],
    ['all-deliveries', 'account-ref']
  ])
})

test('unavailable Welcome retries persist per account and clear when Rust drops the stale row', async () => {
  const data = {}
  const storage = {
    async get(key) { return { [key]: data[key] } },
    async set(values) { Object.assign(data, values) }
  }
  const session = createMarmotAppSession('nostr-pubkey', 'account-ref')
  const operations = createMarmotUiOperations(session, { marmot: {}, compatibility: {}, storage })
  const pending = [{ message_id_hex: 'welcome-live' }, { message_id_hex: 'welcome-stale' }]

  await operations.markWelcomeRetryUnavailable('welcome-live')
  await operations.markWelcomeRetryUnavailable('welcome-stale')
  assert.deepEqual(await operations.unavailableWelcomeRetryIds(pending), ['welcome-live', 'welcome-stale'])
  assert.deepEqual(data['marmot:unavailable-welcome-retries:account-ref'], ['welcome-live', 'welcome-stale'])
  assert.deepEqual(await operations.unavailableWelcomeRetryIds([{ message_id_hex: 'welcome-live' }]), ['welcome-live'])
  assert.deepEqual(data['marmot:unavailable-welcome-retries:account-ref'], ['welcome-live'])

  const anotherAccount = createMarmotUiOperations(createMarmotAppSession('other-pubkey', 'other-account'), {
    marmot: {}, compatibility: {}, storage
  })
  assert.deepEqual(await anotherAccount.unavailableWelcomeRetryIds(pending), [])
})

test('Welcome redelivery fails closed when current delivery status cannot be loaded', async () => {
  const calls = []
  const session = createMarmotAppSession('nostr-pubkey', 'account-ref')
  const operations = createMarmotUiOperations(session, {
    marmot: {
      allInviteDeliveries: async () => { calls.push('status'); throw new Error('status unavailable') },
      redeliverWelcome: async () => { calls.push('retry'); return {} }
    },
    compatibility: {}
  })

  await assert.rejects(operations.redeliverWelcome('welcome-id'), /status unavailable/)
  assert.deepEqual(calls, ['status'])
})

test('invitation decisions use the active Rust account or compatibility client behind one operation', async () => {
  const calls = []
  const rustSession = createMarmotAppSession('nostr-pubkey', 'account-ref')
  const rustOperations = createMarmotUiOperations(rustSession, {
    marmot: { chatAction: async (...args) => { calls.push(['rust', ...args]); return 'rust-result' } },
    compatibility: {}
  })
  const rustInvite = { row: { group_id_hex: 'group-hex' } }
  assert.equal(await rustOperations.respondToInvite('marmot-app', rustInvite, 'accept'), 'rust-result')
  assert.equal(await rustOperations.respondToInvite('marmot-app', rustInvite, 'decline'), 'rust-result')

  const client = { backend: 'marmot-wasm' }
  const compatibilitySession = { client }
  const compatibilityOperations = createMarmotUiOperations(compatibilitySession, {
    marmot: {},
    compatibility: {
      joinInvite: async (...args) => { calls.push(['join', ...args]); return 'joined' },
      dismissInvite: async (...args) => { calls.push(['dismiss', ...args]); return 'dismissed' }
    }
  })
  const compatibilityInvite = { rumor: { id: 'welcome-id' } }
  assert.equal(await compatibilityOperations.respondToInvite('compatibility', compatibilityInvite, 'accept'), 'joined')
  assert.equal(await compatibilityOperations.respondToInvite('compatibility', compatibilityInvite, 'decline'), 'dismissed')
  assert.throws(() => compatibilityOperations.respondToInvite('compatibility', compatibilityInvite, 'retry'), /accept or decline/)

  assert.deepEqual(calls, [
    ['rust', 'account-ref', 'group-hex', 'accept_invite'],
    ['rust', 'account-ref', 'group-hex', 'decline_invite'],
    ['join', client, compatibilityInvite.rumor],
    ['dismiss', client, compatibilityInvite.rumor]
  ])
})

test('shared group rename preserves the Rust group description and delegates compatibility groups', async () => {
  const calls = []
  const session = createMarmotAppSession('nostr-pubkey', 'account-ref')
  const operations = createMarmotUiOperations(session, {
    marmot: {
      groupDetails: async (...args) => { calls.push(['details', ...args]); return { description: 'Keep this description' } },
      updateGroupProfile: async (...args) => { calls.push(['profile', ...args]); return 'rust-result' }
    },
    compatibility: { renameGroup: async (...args) => { calls.push(['compat', ...args]); return 'compat-result' } }
  })
  const rustGroup = { marmotApp: true, idStr: 'rust-group' }
  const compatibilityGroup = { id: new Uint8Array([1, 2]), idStr: 'compat-group' }
  const client = { backend: 'marmot-wasm' }
  session.client = client

  assert.equal(await operations.renameGroup(rustGroup, '  New Rust name  '), 'rust-result')
  assert.equal(await operations.renameGroup(compatibilityGroup, 'New compatibility name'), 'compat-result')
  assert.deepEqual(calls, [
    ['details', 'account-ref', 'rust-group'],
    ['profile', 'account-ref', 'rust-group', 'New Rust name', 'Keep this description'],
    ['compat', client, compatibilityGroup.id, 'New compatibility name']
  ])
})

test('shared group relay updates reject unsupported Rust calls and retain compatibility support', async () => {
  const calls = []
  const relays = ['wss://relay.example', 'wss://relay2.example']
  const rustSession = createMarmotAppSession('nostr-pubkey', 'account-ref')
  const rustOperations = createMarmotUiOperations(rustSession, {
    marmot: {
      updateGroupRelays: async (...args) => { calls.push(['rust', ...args]); return 'rust-result' },
      enableGroupMedia: async (...args) => { calls.push(['rust-media', ...args]); return { accept_disposition: 'published' } }
    },
    compatibility: {}
  })
  const rustGroup = { marmotApp: true, idStr: 'rust-group' }
  await assert.rejects(rustOperations.updateGroupRelays(rustGroup, relays),
    /Shared group relay changes are not supported by the MarmotApp runtime yet\./)
  assert.deepEqual(await rustOperations.enableGroupMedia(rustGroup, ['https://blossom.example']), { accept_disposition: 'published' })

  const client = { backend: 'marmot-wasm' }
  const legacyGroup = { id: new Uint8Array([7, 8]), idStr: 'legacy-group' }
  const compatibilityOperations = createMarmotUiOperations({ client }, {
    marmot: {},
    compatibility: {
      updateGroupRelays: async (...args) => { calls.push(['compatibility', ...args]); return 'compat-result' },
      enableGroupMedia: async (...args) => { calls.push(['compatibility-media', ...args]); return 'compat-media-result' }
    }
  })
  assert.equal(await compatibilityOperations.updateGroupRelays(legacyGroup, relays), 'compat-result')
  assert.equal(await compatibilityOperations.enableGroupMedia(legacyGroup, ['https://blossom.example']), 'compat-media-result')
  assert.deepEqual(calls, [
    ['rust-media', 'account-ref', 'rust-group', ['https://blossom.example']],
    ['compatibility', client, legacyGroup.id, relays],
    ['compatibility-media', client, legacyGroup.id, ['https://blossom.example']]
  ])
})

test('message deletion is account scoped and requires a MarmotApp group', async () => {
  const calls = []
  const operations = createMarmotUiOperations(createMarmotAppSession('pubkey', 'account-ref'), {
    marmot: { deleteMessage: async (...args) => { calls.push(args); return 'submitted' } },
    compatibility: {}
  })
  assert.equal(await operations.deleteMessage({ marmotApp: true, idStr: 'group-hex' }, { id: 'message-id' }), 'submitted')
  assert.deepEqual(calls, [['account-ref', 'group-hex', 'message-id']])
  assert.throws(() => operations.deleteMessage({ idStr: 'compat-group' }, { id: 'message-id' }), /account-backed group/)
})

test('failed-send discard is account scoped and requires a MarmotApp group', async () => {
  const calls = []
  const operations = createMarmotUiOperations(createMarmotAppSession('pubkey', 'account-ref'), {
    marmot: { discardFailedSend: async (...args) => { calls.push(args); return { outcome: 'discarded' } } },
    compatibility: {}
  })
  assert.deepEqual(await operations.discardFailedSend({ marmotApp: true, idStr: 'group-hex' }, { id: 'message-id' }), { outcome: 'discarded' })
  assert.deepEqual(calls, [['account-ref', 'group-hex', 'message-id']])
  assert.throws(() => operations.discardFailedSend({ idStr: 'compat-group' }, { id: 'message-id' }), /account-backed group/)
})

test('shared leave plan and action normalize outcomes across the account and compatibility runtimes', async () => {
  const calls = []
  const ownPubkey = 'a'.repeat(64)
  const session = createMarmotAppSession(ownPubkey, 'account-ref')
  const marmot = {
    groupDetails: async (...args) => {
      calls.push(['rust-details', ...args])
      return {
        self_is_admin: true,
        members: [
          { member_id_hex: ownPubkey, is_self: true, is_admin: true },
          { member_id_hex: 'b'.repeat(64), is_self: false, is_admin: false }
        ]
      }
    },
    chatAction: async (...args) => { calls.push(['rust', ...args]); return { accept_disposition: 'accepted_pending' } }
  }
  const compatibility = {
    leaveGroup: async (...args) => { calls.push(['compat', ...args]); return { variant: 'LeaveRequested' } }
  }
  const operations = createMarmotUiOperations(session, { marmot, compatibility })
  const rustGroup = { marmotApp: true, idStr: 'rust-group', name: 'Rust group' }
  const compatibilityGroup = {
    id: new Uint8Array([3, 4]), idStr: 'compat-group', name: 'Compat group',
    instance: { snapshot: { groupData: { adminPubkeys: [ownPubkey] } } }
  }
  const client = { backend: 'marmot-wasm' }
  session.client = client

  assert.deepEqual(await operations.leavePlan(rustGroup), { requiresAdminHandoff: true, confirmation: null })
  assert.deepEqual(await operations.leaveGroup(rustGroup), { status: 'pending' })
  assert.match((await operations.leavePlan(compatibilityGroup)).confirmation, /step down your admin role/)
  assert.deepEqual(await operations.leaveGroup(compatibilityGroup), { status: 'requested' })

  session.client = { backend: 'marmot-ts' }
  assert.deepEqual(await operations.leavePlan(compatibilityGroup), { requiresAdminHandoff: true, confirmation: null })
  assert.deepEqual(calls, [
    ['rust-details', 'account-ref', 'rust-group'],
    ['rust', 'account-ref', 'rust-group', 'leave'],
    ['compat', client, compatibilityGroup.id]
  ])
})

test('MarmotApp leave planning trusts the Rust self flag when selecting a handoff successor', async () => {
  const session = createMarmotAppSession('browser-signer-key-does-not-match-roster', 'account-ref')
  const operations = createMarmotUiOperations(session, {
    marmot: {
      groupDetails: async () => ({
        self_is_admin: true,
        members: [
          { member_id_hex: 'a'.repeat(64), is_self: true, is_admin: true }
        ]
      })
    },
    compatibility: {}
  })

  assert.deepEqual(await operations.leavePlan({ marmotApp: true, idStr: 'group-id', name: 'Rust group' }), {
    requiresAdminHandoff: false,
    confirmation: 'Leave “Rust group”? MarmotApp will submit the request to the group. The request may be blocked when you are the last active admin.'
  })
})

test('shared reaction action binds add and remove to the MarmotApp account', async () => {
  const calls = []
  const session = createMarmotAppSession('nostr-pubkey', 'account-ref')
  const operations = createMarmotUiOperations(session, {
    marmot: {
      reactToMessage: async (...args) => calls.push(['add', ...args]),
      unreactFromMessage: async (...args) => calls.push(['remove', ...args])
    },
    compatibility: { react: async () => { throw new Error('wrong backend') } }
  })
  const group = { marmotApp: true, idStr: 'group-hex' }
  const target = { id: 'event-id' }

  assert.equal(await operations.toggleReaction(group, target, '❤️', false), 'added')
  assert.equal(await operations.toggleReaction(group, target, '❤️', true), 'removed')
  assert.deepEqual(calls, [
    ['add', 'account-ref', 'group-hex', 'event-id', '❤️'],
    ['remove', 'account-ref', 'group-hex', 'event-id', '❤️']
  ])
})

test('shared reaction action delegates compatibility sessions to their client', async () => {
  const client = { backend: 'marmot-wasm' }
  let args
  const operations = createMarmotUiOperations({ client }, {
    marmot: { reactToMessage: async () => { throw new Error('wrong backend') } },
    compatibility: {
      react: async (...values) => {
        args = values
        return { action: 'added' }
      }
    }
  })
  const group = { id: new Uint8Array([1, 2]) }
  const target = { id: 'event-id' }

  assert.equal(await operations.toggleReaction(group, target, '🎉', false), 'added')
  assert.deepEqual(args, [client, group.id, target, '🎉'])
})

test('shared poll actions normalize and bind MarmotApp calls to the account', async () => {
  const calls = []
  const session = createMarmotAppSession('nostr-pubkey', 'account-ref')
  const operations = createMarmotUiOperations(session, {
    marmot: {
      createPoll: async (...args) => calls.push(['create', ...args]),
      castPollVote: async (...args) => calls.push(['vote', ...args])
    },
    compatibility: {}
  })
  const group = { marmotApp: true, idStr: 'group-hex' }

  await operations.createPoll(group, ' Question ', [' First ', 'Second '], 'singlechoice')
  await operations.castPollVote(group, 'poll-id', ['option-id'])
  assert.deepEqual(calls, [
    ['create', 'account-ref', 'group-hex', 'Question', ['First', 'Second'], 'singlechoice'],
    ['vote', 'account-ref', 'group-hex', 'poll-id', ['option-id']]
  ])
})

test('shared poll actions delegate compatibility calls without changing their inputs', async () => {
  const client = { backend: 'marmot-wasm' }
  const calls = []
  const operations = createMarmotUiOperations({ client }, {
    marmot: {},
    compatibility: {
      createPoll: async (...args) => calls.push(['create', ...args]),
      votePoll: async (...args) => calls.push(['vote', ...args])
    }
  })
  const group = { id: new Uint8Array([3, 4]) }
  const options = [' First ', 'Second ']
  await operations.createPoll(group, ' Question ', options, 'singlechoice')
  await operations.castPollVote(group, 'poll-id', ['option-id'])
  assert.deepEqual(calls, [
    ['create', client, group.id, ' Question ', options, 'singlechoice'],
    ['vote', client, group.id, 'poll-id', ['option-id']]
  ])
})

test('timeline and media reads bind Rust requests to the active account', async () => {
  const calls = []
  const session = createMarmotAppSession('nostr-pubkey', 'account-ref')
  const group = { marmotApp: true, idStr: 'group-hex' }
  const rumor = { source_epoch: 7, tags: [['imeta', 'first'], ['imeta', 'second']] }
  const attachment = { filename: 'photo.png' }
  const options = { limit: 50, attachment_type: 'image' }
  const row = {
    message_id_hex: 'event-id', sender: 'sender-key', kind: 9, plaintext: 'hello', tags: [['t', 'test']],
    timeline_at: 123, source_epoch: 4, retention_expires_at: 456
  }
  const operations = createMarmotUiOperations(session, {
    marmot: {
      timelineMessages: async (...args) => { calls.push(['timeline', ...args]); return { messages: [row], has_more_before: true } },
      pollVotes: async (...args) => { calls.push(['votes', ...args]); return { votes: [] } },
      downloadMedia: async (...args) => { calls.push(['download', ...args]); return { plaintext_base64: 'encoded' } }
    },
    compatibility: {},
    decodeBase64: value => new Uint8Array([value.length])
  })

  assert.deepEqual(await operations.timelinePage(group, options), {
    messages: [{
      id: 'event-id', pubkey: 'sender-key', kind: 9, content: 'hello', tags: [['t', 'test']],
      created_at: 123, source_epoch: 4, sticker: null, retention_expires_at: 456, deleted: undefined,
      invalidated: false, invalidationStatus: null, marmotReactions: null, marmotPoll: null, timeline_at: 123, message_id_hex: 'event-id'
    }],
    has_more_before: true
  })
  assert.deepEqual(await operations.pollVotes(group, 'poll-id', { voted_at: 12, voter: 'pubkey' }, 100), { votes: [] })
  const results = await operations.downloadAttachments(group, rumor, [{ attachmentIndex: 1, attachment }])
  assert.deepEqual(results, [{ status: 'ready', attachment, data: new Uint8Array([7]) }])
  assert.deepEqual(calls, [
    ['timeline', 'account-ref', 'group-hex', options],
    ['votes', 'account-ref', 'group-hex', 'poll-id', { voted_at: 12, voter: 'pubkey' }, 100],
    ['download', 'account-ref', 'group-hex', ['imeta', 'second'], 7]
  ])
})

test('Rust attachment downloads preserve successful siblings and ordered failures', async () => {
  const session = createMarmotAppSession('nostr-pubkey', 'account-ref')
  const group = { marmotApp: true, idStr: 'group-hex' }
  const rumor = { source_epoch: 4, tags: [['imeta', 'first'], ['imeta', 'second'], ['imeta', 'third']] }
  const attachments = ['first.png', 'second.mp4', 'third.txt'].map(filename => ({ filename }))
  const operations = createMarmotUiOperations(session, {
    marmot: {
      downloadMedia: async (_accountRef, _groupId, tag) => {
        if (tag[1] === 'second') throw new Error('Unsupported media locator')
        return { plaintext_base64: tag[1] }
      }
    },
    compatibility: {},
    decodeBase64: value => new Uint8Array([value.length])
  })

  const results = await operations.downloadAttachments(group, rumor, attachments.map((attachment, attachmentIndex) => ({
    attachment,
    attachmentIndex
  })))

  assert.deepEqual(results.map(result => result.status), ['ready', 'unavailable', 'ready'])
  assert.deepEqual(results.map(result => result.attachment), attachments)
  assert.deepEqual(results.map(result => result.data?.[0] ?? result.error.message), [5, 'Unsupported media locator', 5])
})

test('timeline and attachment reads preserve the compatibility client contract', async () => {
  const client = { backend: 'marmot-wasm' }
  const mediaTransport = { type: 'test' }
  const session = { client, mediaTransport }
  const group = {
    id: new Uint8Array([8]),
    instance: { snapshot: { groupData: { messageRetention: 3600n } } }
  }
  const history = [{ id: 'event-id', created_at: 100, content: 'hello' }]
  const rumor = { id: 'event-id' }
  const outcomes = [{ attachmentIndex: 0, attachment: { filename: 'file' } }]
  const expected = [{ status: 'ready', data: new Uint8Array([1]) }]
  let received
  const operations = createMarmotUiOperations(session, {
    marmot: {},
    compatibility: {
      history: async instance => {
        assert.equal(instance, group.instance)
        return history
      },
      downloadMedia: async (...args) => { received = args; return expected }
    }
  })

  assert.deepEqual(await operations.timelinePage(group, { limit: 50 }), {
    messages: [{ ...history[0], timeline_at: 100, message_id_hex: 'event-id', retention_expires_at: 3700 }],
    has_more_before: false,
    retention_seconds: 3600
  })
  assert.equal(await operations.downloadAttachments(group, rumor, outcomes), expected)
  assert.deepEqual(received, [client, group.id, rumor, mediaTransport])
})

test('shared-media paging projects the same gallery records for Rust and compatibility rows', async () => {
  const rust = createMarmotAppSession('pubkey', 'account-ref')
  const rustRow = {
    message_id_hex: 'rust-event', sender: 'sender', kind: 9, plaintext: 'caption', tags: [validImageTag, ['r', 'https://example.com']],
    timeline_at: 123, source_epoch: 2
  }
  const rustOperations = createMarmotUiOperations(rust, {
    marmot: {
      timelineMessages: async (...args) => {
        assert.deepEqual(args, ['account-ref', 'rust-group', { limit: 50, attachment_type: 'image' }])
        return { messages: [rustRow], has_more_before: true }
      }
    },
    compatibility: {}
  })
  const rustPage = await rustOperations.sharedMediaPage({ marmotApp: true, idStr: 'rust-group' }, { limit: 50 }, 'Image')
  assert.equal(rustPage.items.length, 1)
  assert.equal(rustPage.items[0].rumor.id, 'rust-event')
  assert.equal(rustPage.items[0].index, 0)
  assert.equal(rustPage.items[0].label, 'photo.png')
  assert.deepEqual(rustPage.cursor, { timeline_at: 123, message_id_hex: 'rust-event' })
  assert.equal(rustPage.hasMoreBefore, true)

  const client = { backend: 'marmot-ts' }
  const compatGroup = {
    id: new Uint8Array([1]),
    instance: { snapshot: { groupData: { messageRetention: 0n } } }
  }
  const compatOperations = createMarmotUiOperations({ client }, {
    marmot: {},
    compatibility: {
      history: async () => [{
        id: 'compat-event', pubkey: 'sender', kind: 9, content: 'caption', tags: [validImageTag, ['r', 'https://example.com/article']], created_at: 456
      }]
    }
  })
  const compatPage = await compatOperations.sharedMediaPage(compatGroup, { limit: 50 }, 'Image')
  assert.equal(compatPage.items.length, 1)
  assert.equal(compatPage.items[0].rumor.id, 'compat-event')
  assert.equal(compatPage.items[0].attachment.mediaType, 'image/png')
  assert.deepEqual(compatPage.cursor, { timeline_at: 456, message_id_hex: 'compat-event' })
  assert.equal(compatPage.hasMoreBefore, false)
  const links = await compatOperations.sharedMediaPage(compatGroup, { limit: 50 }, 'Any')
  assert.deepEqual(links.items.map(item => ({ index: item.index, label: item.label, category: item.category })), [{
    index: 'compat-event:link:https://example.com/article', label: 'https://example.com/article', category: 'Links'
  }])
  await assert.rejects(compatOperations.sharedMediaPage(compatGroup, {}, 'Unknown'), /supported shared-media category/)
})

test('compatibility timeline cursor pages preserve events sharing a timestamp', async () => {
  const session = { client: { backend: 'marmot-ts' } }
  const group = { id: new Uint8Array([1]), instance: { snapshot: { groupData: { messageRetention: 0n } } } }
  const history = [
    { id: 'cc'.repeat(32), created_at: 10, kind: 9 },
    { id: 'bb'.repeat(32), created_at: 10, kind: 9 },
    { id: 'aa'.repeat(32), created_at: 10, kind: 9 },
    { id: 'dd'.repeat(32), created_at: 9, kind: 9 }
  ]
  const operations = createMarmotUiOperations(session, {
    marmot: {},
    compatibility: { history: async () => history }
  })

  const first = await operations.timelinePage(group, { limit: 2 })
  assert.deepEqual(first.messages.map(item => item.id), ['cc'.repeat(32), 'bb'.repeat(32)])
  assert.equal(first.has_more_before, true)
  const second = await operations.timelinePage(group, {
    limit: 2,
    before: first.messages.at(-1).timeline_at,
    before_message_id: first.messages.at(-1).message_id_hex
  })
  assert.deepEqual(second.messages.map(item => item.id), ['aa'.repeat(32), 'dd'.repeat(32)])
  assert.equal(second.has_more_before, false)
})

test('compatibility attachment preview selects the accepted attachment result by tag index', async () => {
  const session = { client: { backend: 'marmot-ts' }, mediaTransport: {} }
  const group = { id: new Uint8Array([2]) }
  const rumor = { tags: [['imeta', 'bad'], ['imeta', 'good']] }
  const expected = new Uint8Array([4, 5])
  const operations = createMarmotUiOperations(session, {
    marmot: {},
    compatibility: {
      mediaAttachmentOutcomes: () => [
        { kind: 'rejected', attachmentIndex: 0 },
        { kind: 'accepted', attachmentIndex: 1, attachment: { filename: 'good.png' } }
      ],
      downloadMedia: async () => [{ status: 'ready', data: expected }]
    }
  })

  assert.equal(await operations.downloadAttachment(group, rumor, 1), expected)
  await assert.rejects(operations.downloadAttachment(group, rumor, 0), /attachment tag is unavailable/)
})

test('MarmotApp group details and chat actions bind to the active account', async () => {
  const calls = []
  const session = createMarmotAppSession('nostr-pubkey', 'account-ref')
  const group = { marmotApp: true, idStr: 'group-hex' }
  const details = { member_count: 2 }
  const operations = createMarmotUiOperations(session, {
    marmot: {
      groupDetails: async (...args) => { calls.push(['details', ...args]); return details },
      chatAction: async (...args) => { calls.push(['action', ...args]); return { deleted: true } }
    },
    compatibility: {}
  })

  assert.deepEqual(await operations.groupDetails(group), { ...details, supports_admin_changes: true })
  assert.deepEqual(await operations.chatAction(group.idStr, 'mark_read', false, 'message-id'), { deleted: true })
  assert.deepEqual(calls, [
    ['details', 'account-ref', 'group-hex'],
    ['action', 'account-ref', 'group-hex', 'mark_read', false, 'message-id']
  ])
})

test('unread changes use account actions for Rust chats and local UI storage for compatibility chats', async () => {
  const calls = []
  const rust = createMarmotUiOperations(createMarmotAppSession('pubkey', 'account-ref'), {
    marmot: { chatAction: async (...args) => { calls.push(['rust', ...args]) } },
    compatibility: {}
  })
  const storage = {
    values: { 'marmot:chat-ui:pubkey:compat': { pinned: true } },
    async get(key) { return { [key]: this.values[key] } },
    async set(value) { Object.assign(this.values, value) }
  }
  const compatibility = createMarmotUiOperations({ client: {}, pubkey: 'pubkey' }, {
    marmot: {}, compatibility: {}, storage
  })
  await rust.updateUnread({ marmotApp: true, idStr: 'rust' }, false)
  await rust.updateUnread({ marmotApp: true, idStr: 'rust' }, true)
  await compatibility.updateUnread({ idStr: 'compat' }, false)
  assert.deepEqual(calls, [
    ['rust', 'account-ref', 'rust', 'mark_read', false],
    ['rust', 'account-ref', 'rust', 'mark_unread', true]
  ])
  assert.deepEqual(storage.values['marmot:chat-ui:pubkey:compat'], { pinned: true, unread: false })
})

test('group details normalize both backends for the shared sidebar view', async () => {
  const session = createMarmotAppSession('self-key', 'account-ref')
  const legacyGroup = {
    name: 'Legacy group',
    instance: {
      snapshot: {
        members: ['self-key', 'other-key'],
        groupData: {
          description: 'Shared description',
          relays: ['wss://relay.example'],
          messageRetention: 3600n,
          adminPubkeys: ['self-key'],
          encryptedMedia: { allowedLocatorKinds: ['blossom-v1'] }
        }
      }
    }
  }
  const rustDetails = { name: 'Rust group', members: [], self_is_admin: true }
  const operations = createMarmotUiOperations(session, {
    marmot: { groupDetails: async () => rustDetails },
    compatibility: {}
  })
  assert.deepEqual(await operations.groupDetails(legacyGroup), {
    name: 'Legacy group',
    description: 'Shared description',
    member_count: 2,
    relays: ['wss://relay.example'],
    retention_seconds: 3600n,
    media_enabled: true,
    media_locator_kinds: ['blossom-v1'],
    self_is_admin: true,
    supports_admin_changes: false,
    members: [
      { member_id_hex: 'self-key', is_self: true, is_admin: true },
      { member_id_hex: 'other-key', is_self: false, is_admin: false }
    ]
  })
  assert.deepEqual(await operations.groupDetails({ marmotApp: true, idStr: 'group-id' }), {
    ...rustDetails,
    supports_admin_changes: true
  })
})

test('group recovery state and retries stay behind the session facade', async () => {
  let retries = 0
  const rustCalls = []
  const group = {
    idStr: 'compat-group',
    instance: {
      status: 'recovery required',
      hydrationQuarantineReason: 'openmls load failed',
      retryHydration() { retries++; return true }
    }
  }
  const operations = createMarmotUiOperations(createMarmotAppSession('self-key', 'account-ref'), {
    marmot: {
      quarantinedGroups: async (...args) => { rustCalls.push(['list', ...args]); return [{ group_id_hex: 'rust-group', reason: 'openmls_group_missing' }] },
      retryGroupHydration: async (...args) => { rustCalls.push(['retry', ...args]); return true }
    }, compatibility: {}
  })

  assert.deepEqual(operations.groupRecoveryState(group), {
    required: true,
    reason: 'openmls load failed'
  })
  const rustGroup = {
    marmotApp: true,
    idStr: 'rust-group',
    recoveryRequired: true,
    hydrationQuarantineReason: 'openmls_group_missing'
  }
  assert.deepEqual(operations.groupRecoveryState(rustGroup), {
    required: true,
    reason: 'openmls_group_missing'
  })
  assert.deepEqual(await operations.quarantinedGroups(), [{ group_id_hex: 'rust-group', reason: 'openmls_group_missing' }])
  assert.equal(await operations.retryGroupRecovery(rustGroup), true)
  assert.deepEqual(rustCalls, [
    ['list', 'account-ref'],
    ['retry', 'account-ref', 'rust-group']
  ])
  assert.equal(operations.retryGroupRecovery(group), true)
  assert.equal(retries, 1)
  assert.throws(() => operations.retryGroupRecovery({ idStr: 'missing' }), /group recovery is unavailable/i)
})

test('invite roster combines Rust members and active delivery recipients behind the session facade', async () => {
  const calls = []
  const session = createMarmotAppSession('self-key', 'account-ref')
  const operations = createMarmotUiOperations(session, {
    marmot: {
      groupDetails: async (...args) => {
        calls.push(['rust-details', ...args])
        return { members: [{ member_id_hex: 'member-key' }] }
      },
      groupInviteDeliveries: async (...args) => {
        calls.push(['rust-deliveries', ...args])
        return [
          { recipient_hex: 'pending-key', state: 'waiting' },
          { recipient_hex: 'failed-key', state: { undeliverable: { cause: 'no_relay' } } }
        ]
      }
    },
    compatibility: {}
  })
  assert.deepEqual(await operations.inviteRoster({ marmotApp: true, idStr: 'rust-group' }), {
    members: [{ member_id_hex: 'member-key' }],
    pending_member_ids: ['pending-key']
  })

  const legacy = createMarmotUiOperations({ client: {}, pubkey: 'self-key' }, {
    marmot: {}, compatibility: {}
  })
  assert.deepEqual(await legacy.inviteRoster({
    idStr: 'legacy-group',
    instance: { snapshot: { members: ['self-key', 'legacy-member'] } }
  }), {
    members: [
      { member_id_hex: 'self-key', is_self: true, is_admin: false },
      { member_id_hex: 'legacy-member', is_self: false, is_admin: false }
    ],
    pending_member_ids: []
  })
  assert.deepEqual(calls, [
    ['rust-details', 'account-ref', 'rust-group'],
    ['rust-deliveries', 'account-ref', 'rust-group']
  ])
})

test('shared group and messaging operations bind every Rust call to the session account', async () => {
  const calls = []
  const session = createMarmotAppSession('pubkey', 'account-ref')
  const group = { marmotApp: true, idStr: 'group-id' }
  const marmot = Object.fromEntries([
    'setGroupMemberAdmin', 'removeGroupMember', 'updateGroupImage', 'downloadGroupImage',
    'updateGroupProfile', 'updateMessageRetention', 'startDirectConversation', 'createGroup',
    'sendText', 'inviteGroupMembers', 'uploadMedia'
  ].map(method => [method, (...args) => { calls.push([method, ...args]); return method }]))
  const operations = createMarmotUiOperations(session, { marmot, compatibility: {} })

  operations.updateGroupMember(group, 'member', 'set-admin', true)
  operations.updateGroupMember(group, 'member', 'remove')
  operations.updateGroupImage(group, 'base64', 'image/png')
  operations.downloadGroupImage(group)
  operations.updateGroupProfile(group, 'name', 'description')
  operations.updateMessageRetention(group, 3600)
  operations.startDirectConversation('peer')
  operations.createGroup('name', 'description', 0, null)
  operations.sendText(group, 'text', [['p', 'peer']], 'reply')
  const invitePubkeys = ['a'.repeat(64), 'b'.repeat(64)]
  operations.inviteMembers(group, invitePubkeys)
  operations.uploadMedia(group, [{ file_name: 'a.txt' }], 'caption', [])

  assert.deepEqual(calls, [
    ['setGroupMemberAdmin', 'account-ref', 'group-id', 'member', true],
    ['removeGroupMember', 'account-ref', 'group-id', 'member'],
    ['updateGroupImage', 'account-ref', 'group-id', 'base64', 'image/png'],
    ['downloadGroupImage', 'account-ref', 'group-id'],
    ['updateGroupProfile', 'account-ref', 'group-id', 'name', 'description'],
    ['updateMessageRetention', 'account-ref', 'group-id', 3600],
    ['startDirectConversation', 'account-ref', 'peer'],
    ['createGroup', 'account-ref', 'name', 'description', 0, null],
    ['sendText', 'account-ref', 'group-id', 'text', [['p', 'peer']], 'reply'],
    ['inviteGroupMembers', 'account-ref', 'group-id', invitePubkeys, []],
    ['uploadMedia', 'account-ref', 'group-id', [{ file_name: 'a.txt' }], 'caption', []]
  ])
})

test('compatibility member removal dispatches through the common operation and admin handoff stays inside the facade', async () => {
  const calls = []
  const client = { backend: 'marmot-wasm' }
  const group = { id: new Uint8Array([5, 6]), idStr: 'legacy-group' }
  const operations = createMarmotUiOperations({ client }, {
    marmot: {},
    compatibility: {
      removeGroupMember: async (...args) => { calls.push(['remove', ...args]); return 'removed' },
      transferAdminAndLeave: async (...args) => { calls.push(['handoff', ...args]); return 'left' }
    }
  })

  assert.equal(await operations.updateGroupMember(group, 'member-pubkey', 'remove'), 'removed')
  assert.throws(() => operations.updateGroupMember(group, 'member-pubkey', 'set-admin', true), /unavailable for this group runtime/)
  assert.equal(await operations.transferAdminAndLeave(group, 'successor-pubkey'), 'left')
  assert.deepEqual(calls, [
    ['remove', client, group.id, 'member-pubkey'],
    ['handoff', client, group.id, 'successor-pubkey']
  ])
})

test('MarmotApp admin handoff confirms successor promotion before requesting leave', async () => {
  const calls = []
  const successor = 'b'.repeat(64)
  let promoted = false
  const details = () => ({
    self_is_admin: true,
    members: [
      { member_id_hex: 'self-pubkey', is_self: true, is_admin: true },
      { member_id_hex: successor, is_self: false, is_admin: promoted }
    ]
  })
  const session = createMarmotAppSession('self-pubkey', 'account-ref')
  const operations = createMarmotUiOperations(session, {
    marmot: {
      groupDetails: async (...args) => { calls.push(['details', ...args]); return details() },
      setGroupMemberAdmin: async (...args) => { calls.push(['promote', ...args]); promoted = true },
      chatAction: async (...args) => { calls.push(['leave', ...args]); return { accept_disposition: 'accepted_pending' } }
    },
    compatibility: {}
  })

  assert.deepEqual(await operations.transferAdminAndLeave({ marmotApp: true, idStr: 'group-id' }, successor), {
    status: 'pending',
    successorPromoted: true
  })
  assert.deepEqual(calls, [
    ['details', 'account-ref', 'group-id'],
    ['promote', 'account-ref', 'group-id', successor, true],
    ['details', 'account-ref', 'group-id'],
    ['leave', 'account-ref', 'group-id', 'leave']
  ])
})

test('MarmotApp admin handoff does not leave on an unconfirmed promotion and explains partial failure', async () => {
  const successor = 'b'.repeat(64)
  let detailsReads = 0
  const session = createMarmotAppSession('self-pubkey', 'account-ref')
  const operations = createMarmotUiOperations(session, {
    marmot: {
      groupDetails: async () => {
        detailsReads += 1
        return {
          self_is_admin: true,
          members: [
            { member_id_hex: 'self-pubkey', is_self: true, is_admin: true },
            { member_id_hex: successor, is_self: false, is_admin: detailsReads > 1 }
          ]
        }
      },
      setGroupMemberAdmin: async () => {},
      chatAction: async () => { throw new Error('runtime refused leave') }
    },
    compatibility: {}
  })

  await assert.rejects(
    operations.transferAdminAndLeave({ marmotApp: true, idStr: 'group-id' }, successor),
    /successor is an admin, but the leave request failed: runtime refused leave/i
  )
  assert.equal(detailsReads, 2)

  detailsReads = 0
  const unconfirmed = createMarmotUiOperations(session, {
    marmot: {
      groupDetails: async () => {
        detailsReads += 1
        return {
          self_is_admin: true,
          members: [
            { member_id_hex: 'self-pubkey', is_self: true, is_admin: true },
            { member_id_hex: successor, is_self: false, is_admin: false }
          ]
        }
      },
      setGroupMemberAdmin: async () => {},
      chatAction: async () => { throw new Error('leave must not run') }
    },
    compatibility: {}
  })
  await assert.rejects(
    unconfirmed.transferAdminAndLeave({ marmotApp: true, idStr: 'group-id' }, successor),
    /Admin transfer was not confirmed. The group was not left\./
  )
  assert.equal(detailsReads, 2)
})

test('media forwarding materializes once, sends fresh copies per destination, and clears plaintext bytes', async () => {
  const calls = []
  const decoded = []
  const sent = []
  let targetTwoAttempts = 0
  const session = createMarmotAppSession('nostr-pubkey', 'account-ref')
  const operations = createMarmotUiOperations(session, {
    marmot: {
      downloadMedia: async (...args) => { calls.push(['download', ...args]); return { plaintext_base64: 'encoded' } },
      uploadMedia: async (...args) => {
        calls.push(['upload', args[1], args[2]])
        if (args[1] === 'target-two' && targetTwoAttempts++ === 0) throw new Error('temporary upload failure')
        sent.push(args[2])
        return { sent: { message_ids: [`sent-${args[1]}`] } }
      }
    },
    compatibility: {},
    encodeBase64: bytes => [...bytes],
    decodeBase64: () => {
      const bytes = new Uint8Array([3, 4, 5])
      decoded.push(bytes)
      return bytes
    }
  })
  const sourceGroup = { idStr: 'source-group', marmotApp: true }
  const rumor = { id: 'source-message', source_epoch: 8, tags: [['imeta', 'url https://media.example/file']] }
  const message = {
    kind: 'media', rumor, text: 'caption',
    attachments: [{ kind: 'accepted', attachmentIndex: 0, attachment: { filename: 'voice.ogg', mediaType: 'audio/ogg' } }]
  }

  const targets = [{ idStr: 'target-one', marmotApp: true }, { idStr: 'target-two', marmotApp: true }]
  const outcomes = await operations.forwardMessages(sourceGroup, targets, [message])
  assert.deepEqual(outcomes.map(item => [item.saved, item.complete]), [[1, true], [0, false]])
  const retried = await operations.forwardMessages(sourceGroup, targets, [message], () => true, outcomes)

  assert.deepEqual(retried.map(item => [item.saved, item.complete]), [[1, true], [1, true]])
  assert.equal(calls.filter(([kind]) => kind === 'download').length, 2)
  assert.deepEqual(sent.map(items => items[0].plaintext_base64), [[3, 4, 5], [3, 4, 5]])
  assert.ok(sent.every(items => items[0].file_name === 'voice.ogg' && items[0].media_type === 'audio/ogg'))
  assert.ok(decoded.every(bytes => bytes.every(byte => byte === 0)))
  assert.equal(calls.filter(([kind, groupId]) => kind === 'upload' && groupId === 'target-one').length, 1)
})

test('media forwarding enforces the shared message budget and clears downloaded plaintext on rejection', async () => {
  const decoded = []
  const session = createMarmotAppSession('nostr-pubkey', 'account-ref')
  const operations = createMarmotUiOperations(session, {
    marmot: {
      downloadMedia: async () => ({ plaintext_base64: 'encoded' }),
      uploadMedia: async () => { throw new Error('must not upload an invalid batch') }
    },
    compatibility: {},
    decodeBase64: () => {
      const bytes = new Uint8Array(13 * 1024 * 1024)
      decoded.push(bytes)
      return bytes
    }
  })
  const sourceGroup = { idStr: 'source-group', marmotApp: true }
  const rumor = { id: 'source-message', source_epoch: 8, tags: [['imeta'], ['imeta']] }
  const message = {
    kind: 'media', rumor, text: '',
    attachments: [0, 1].map(attachmentIndex => ({
      kind: 'accepted', attachmentIndex,
      attachment: { filename: `file-${attachmentIndex}.bin`, mediaType: 'application/octet-stream' }
    }))
  }

  await assert.rejects(operations.forwardMessages(
    sourceGroup,
    [{ idStr: 'target', marmotApp: true }],
    [message]
  ), /message is too large to forward/)
  assert.equal(decoded.length, 2)
  assert.ok(decoded.every(bytes => bytes.every(byte => byte === 0)))
})
