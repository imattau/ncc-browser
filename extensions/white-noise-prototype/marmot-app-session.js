import { summarizeMarmotReactions } from './marmot-reactions.js'
import { projectMarmotTimelineRow } from './marmot-timeline-projection.js'
import { getMediaAttachmentOutcomes } from './media-attachments.js'
import { attachmentLimitError, MAX_ATTACHMENT_BYTES, MAX_COMPATIBILITY_ATTACHMENT_BYTES, MAX_MESSAGE_ATTACHMENT_BYTES, MAX_MESSAGE_ATTACHMENTS } from './attachment-limits.js'
import { currentInviteRecipientIds } from './invite-selection.js'
import { normalizeMarmotAcceptDisposition } from './marmot-accept-disposition.js'
import { decodeBoundedBase64 } from './bounded-media.js'

const bytesToHex = value => typeof value === 'string'
  ? value
  : [...value].map(byte => Number(byte).toString(16).padStart(2, '0')).join('')

function sameRelaySelection(actual, expected) {
  const normalize = values => (values || []).map(value => {
    try { return new URL(value).toString().replace(/\/$/, '').toLowerCase() } catch { return '' }
  }).filter(Boolean).sort()
  const left = normalize(actual)
  const right = normalize(expected)
  return left.length === right.length && left.every((relay, index) => relay === right[index])
}

function hasIncompleteRecordDiscovery(step) {
  return (step?.findings || []).some(finding =>
    finding.context === 'RecordDiscovery' &&
    ['DiscoveryIncomplete', 'Unreachable'].includes(finding.issue)
  )
}

function projectSharedMediaItems(messages, category) {
  const items = []
  for (const rumor of messages || []) {
    if (rumor.deleted || rumor.invalidated) continue
    if (category === 'Any') {
      for (const tag of rumor.tags || []) {
        if (tag[0] !== 'r' || !/^https?:\/\//i.test(tag[1] || '')) continue
        items.push({ rumor, index: `${rumor.id}:link:${tag[1]}`, label: tag[1], category: 'Links' })
      }
      continue
    }
    for (const outcome of getMediaAttachmentOutcomes(rumor.tags || [])) {
      if (outcome.kind !== 'accepted') continue
      const attachment = outcome.attachment
      const mime = String(attachment.mediaType || '').toLowerCase()
      const matchesCategory = category === 'Image' ? mime.startsWith('image/')
        : category === 'Video' ? mime.startsWith('video/')
          : category === 'Audio' ? mime.startsWith('audio/')
            : category === 'File' ? !/^(image|video|audio)\//.test(mime)
              : false
      if (!matchesCategory) continue
      items.push({ rumor, index: outcome.attachmentIndex, attachment, label: attachment.filename || 'Attachment', mime })
    }
  }
  return items
}

export function createMarmotAppSession(publicKey, accountRef, marmotIdentity = accountRef) {
  if (typeof accountRef !== 'string' || !accountRef.trim()) return null
  return {
    backend: 'marmot-app',
    pubkey: publicKey,
    accountRef,
    marmotIdentity: marmotIdentity || accountRef,
    client: null,
    live: null,
    blossomReady: Promise.resolve([])
  }
}

/** Connect the compatibility engine only when the MarmotApp session is unavailable. */
export function connectCompatibilitySession({ compatibility, publicKey, relays, onProgress = () => {} }) {
  if (!compatibility || typeof compatibility.connectWasm !== 'function') {
    throw new Error('The compatibility messaging runtime is unavailable.')
  }
  if (typeof publicKey !== 'string' || !publicKey.trim()) throw new Error('The active account public key is unavailable.')
  if (!Array.isArray(relays) || !relays.length) throw new Error('At least one messaging relay is required.')
  if (typeof onProgress !== 'function') throw new TypeError('The connection progress callback must be a function.')
  return compatibility.connectWasm(relays, publicKey, onProgress)
}

/** Restore or onboard the active signer, keeping the staged onboarding state observable to the shell. */
export async function ensureMarmotAppAccount({
  marmot,
  publicKey,
  relays,
  relayReadRelays = relays,
  relayWriteRelays = relays,
  inboxRelays = relays,
  inboxKnown = true,
  resolveDiscoveryRelays,
  getCurrentPublicKey,
  onStatus = () => {},
  onSnapshot = () => {},
  onConfirmSingleDevice
}) {
  if (!marmot) throw new Error('The MarmotApp account runtime is unavailable.')
  if (typeof publicKey !== 'string' || !publicKey.trim()) throw new Error('The active account public key is unavailable.')
  const assertActiveSigner = async () => {
    if (typeof getCurrentPublicKey !== 'function') return
    const current = await getCurrentPublicKey()
    if (typeof current !== 'string' || current.toLowerCase() !== publicKey.toLowerCase()) {
      throw new Error('The browser account changed during MarmotApp setup. Reconnect the active account and retry.')
    }
  }
  const assertAccountReference = value => {
    if (typeof value !== 'string' || value !== value.trim() || value.toLowerCase() !== publicKey.trim().toLowerCase()) {
      throw new Error('MarmotApp returned an account reference that does not match the active browser signer. Reconnect the account and retry.')
    }
  }
  const assertSnapshotAccount = value => assertAccountReference(value?.account_id_hex)
  const maxAutomaticOnboardingRuns = 2
  let discoveryRelaysEdited = false
  let singleDeviceRetryAttempted = false
  const runOnboarding = async () => {
    for (let attempt = 0; attempt < maxAutomaticOnboardingRuns; attempt += 1) {
      try {
        await assertActiveSigner()
        const result = await marmot.runOnboarding(accountRef)
        await assertActiveSigner()
        assertSnapshotAccount(result)
        return result
      } catch (error) {
        await assertActiveSigner()
        let refreshed
        try {
          refreshed = await marmot.onboardingSnapshot(accountRef)
          await assertActiveSigner()
          assertSnapshotAccount(refreshed)
        } catch {
          throw error
        }
        const relayStep = (refreshed.steps || []).find(item => item.step === 'Relays')
        const retryableRelays = relayStep?.actions?.includes('Retry')
        if (relayStep?.actions?.includes('EditRelays') || relayStep?.actions?.includes('UseRecommendedRelays')) {
          return refreshed
        }
        if (!retryableRelays || attempt === maxAutomaticOnboardingRuns - 1) throw error
        const retried = await marmot.onboardingAction(
          accountRef,
          'Retry',
          'Relays',
          refreshed.revision,
          refreshed.recovery_epoch
        )
        await assertActiveSigner()
        assertSnapshotAccount(retried)
        onSnapshot(accountRef, retried)
      }
    }
    throw new Error('MarmotApp onboarding retry limit was reached.')
  }
  await assertActiveSigner()
  const accounts = await marmot.listAccounts()
  await assertActiveSigner()
  const account = accounts.find(item => String(item.account_id_hex || '').toLowerCase() === publicKey.toLowerCase())
  let accountRef
  let snapshot
  let discoveryRelays
  if (account) {
    accountRef = account.account_id_hex
    if (account.unlinked) throw new Error('This device was removed from the Marmot account. Start a fresh device link from an already linked device.')
    onStatus('Restoring MarmotApp account…')
    await marmot.attachExternalSigner(publicKey)
    await assertActiveSigner()
    snapshot = await marmot.onboardingSnapshot(accountRef)
  } else {
    onStatus('Starting MarmotApp onboarding…')
    discoveryRelays = await resolveDiscoveryRelays(publicKey, relays)
    await assertActiveSigner()
    snapshot = await marmot.beginExternalSignerOnboarding(publicKey, {
      default_relays: relays,
      inbox_relays: inboxRelays,
      discovery_relays: discoveryRelays,
      create_missing_inbox_list: true,
      pass_device_notice_when_none_found: true
    })
    await assertActiveSigner()
    accountRef = snapshot.account_id_hex
  }
  assertAccountReference(accountRef)
  assertSnapshotAccount(snapshot)
  await assertActiveSigner()
  onSnapshot(accountRef, snapshot)
  if (snapshot && !snapshot.ready) {
    onStatus('Resuming MarmotApp onboarding…')
    await assertActiveSigner()
    snapshot = await runOnboarding()
    if (!snapshot.ready) {
      discoveryRelays ||= await resolveDiscoveryRelays(publicKey, relays)
      const discoveryActionStep = (snapshot.steps || [])
        .find(step => step.actions?.includes('EditDiscoveryRelays') && hasIncompleteRecordDiscovery(step))?.step
      if (discoveryActionStep) {
        await assertActiveSigner()
        snapshot = await marmot.onboardingAction(
          accountRef,
          'EditDiscoveryRelays',
          discoveryActionStep,
          snapshot.revision,
          snapshot.recovery_epoch,
          { discovery_relays: discoveryRelays }
        )
        await assertActiveSigner()
        assertSnapshotAccount(snapshot)
        discoveryRelaysEdited = true
      }
    }
    await assertActiveSigner()
    onSnapshot(accountRef, snapshot)
  }
  for (let attempt = 0; snapshot && !snapshot.ready && attempt < 6; attempt += 1) {
    const pendingProposal = snapshot.proposal
    if (pendingProposal && ['Relays', 'InboxRelays'].includes(pendingProposal.step)) {
      const expected = pendingProposal.step === 'Relays'
        ? { read_relays: relayReadRelays, write_relays: relayWriteRelays }
        : { read_relays: inboxRelays, write_relays: [] }
      const proposalStep = (snapshot.steps || []).find(item => item.step === pendingProposal.step)
      const matches = !pendingProposal.inconclusive &&
        sameRelaySelection(pendingProposal.read_relays, expected.read_relays) &&
        sameRelaySelection(pendingProposal.write_relays, expected.write_relays)
      if (matches && proposalStep?.actions?.includes('ApproveRepair')) {
        onStatus('Setting up secure messaging…')
        await assertActiveSigner()
        snapshot = await marmot.onboardingAction(
          accountRef,
          'ApproveRepair',
          pendingProposal.step,
          pendingProposal.revision,
          snapshot.recovery_epoch
        )
        await assertActiveSigner()
        assertSnapshotAccount(snapshot)
        onSnapshot(accountRef, snapshot)
        snapshot = await runOnboarding()
        onSnapshot(accountRef, snapshot)
        continue
      }
      if (proposalStep?.actions?.includes('CancelRepair')) {
        await assertActiveSigner()
        snapshot = await marmot.onboardingAction(
          accountRef,
          'CancelRepair',
          pendingProposal.step,
          snapshot.revision,
          snapshot.recovery_epoch
        )
        await assertActiveSigner()
        assertSnapshotAccount(snapshot)
        onSnapshot(accountRef, snapshot)
        continue
      }
      break
    }
    const actionable = (snapshot.steps || []).find(item =>
      !['Passed', 'Skipped', 'Pending'].includes(item.status) && Array.isArray(item.actions)
    )
    const step = actionable?.step
    const actions = actionable?.actions || []
    const selectedRelayLists = step === 'Relays'
      ? { read_relays: relayReadRelays, write_relays: relayWriteRelays }
      : step === 'InboxRelays'
        ? { read_relays: inboxRelays, write_relays: [] }
        : null
    const action = ['Profile', 'Follows'].includes(step) && actions.includes('ContinueWithout')
      ? 'ContinueWithout'
      : actions.includes('EditDiscoveryRelays') &&
          hasIncompleteRecordDiscovery(actionable) && !discoveryRelaysEdited
          ? 'EditDiscoveryRelays'
        : step === 'SingleDevice' && actions.includes('Retry') && !singleDeviceRetryAttempted
          ? 'Retry'
        : step === 'SingleDevice' && actions.includes('ContinueAnyway') &&
            typeof onConfirmSingleDevice === 'function'
            ? 'ContinueAnyway'
        : selectedRelayLists && actions.includes('EditRelays')
          ? 'EditRelays'
        : step === 'Relays' && actions.includes('Retry')
          ? 'Retry'
          : null
    if (!action) break
    if (action === 'ContinueAnyway') {
      onStatus('Finishing account setup…')
      const confirmed = await onConfirmSingleDevice(snapshot)
      await assertActiveSigner()
      if (!confirmed) {
        const error = new Error('Account setup is paused. Choose Connect account to continue when you are ready.')
        error.code = 'ONBOARDING_CONTINUATION_DECLINED'
        throw error
      }
    }
    onStatus('Setting up secure messaging…')
    await assertActiveSigner()
    snapshot = await marmot.onboardingAction(
      accountRef,
      action,
      step,
      snapshot.revision,
      snapshot.recovery_epoch,
      action === 'EditDiscoveryRelays'
        ? { discovery_relays: discoveryRelays }
        : action === 'EditRelays' ? selectedRelayLists : undefined
    )
    await assertActiveSigner()
    assertSnapshotAccount(snapshot)
    onSnapshot(accountRef, snapshot)
    if (action === 'EditDiscoveryRelays') discoveryRelaysEdited = true
    if (step === 'SingleDevice' && action === 'Retry') singleDeviceRetryAttempted = true
    if (action === 'EditRelays') {
      const proposal = snapshot.proposal
      const proposalStep = (snapshot.steps || []).find(item => item.step === step)
      const matchesSelectedRelays = proposal?.step === step && !proposal.inconclusive &&
        sameRelaySelection(proposal.read_relays, selectedRelayLists.read_relays) &&
        sameRelaySelection(proposal.write_relays, selectedRelayLists.write_relays) &&
        proposalStep?.actions?.includes('ApproveRepair')
      if (!matchesSelectedRelays) break
      onStatus('Setting up secure messaging…')
      await assertActiveSigner()
      snapshot = await marmot.onboardingAction(
        accountRef,
        'ApproveRepair',
        step,
        proposal.revision,
        snapshot.recovery_epoch
      )
      await assertActiveSigner()
      assertSnapshotAccount(snapshot)
      onSnapshot(accountRef, snapshot)
    }
    if (!snapshot.ready) {
      snapshot = await runOnboarding()
      onSnapshot(accountRef, snapshot)
    }
  }
  await assertActiveSigner()
  if (snapshot && !snapshot.ready) {
    const error = new Error('Secure account setup did not finish. Try connecting again.')
    error.code = 'ONBOARDING_INCOMPLETE'
    error.diagnostics = {
      pendingSteps: (snapshot.steps || [])
        .filter(item => !['Passed', 'Skipped', 'Pending'].includes(item.status))
        .map(item => ({ step: item.step, status: item.status, actions: item.actions || [] })),
      deviceDiscovery: snapshot.single_device_notice?.discovery || null,
      deviceDiscoveryComplete: snapshot.single_device_notice?.discovery_complete ?? null
    }
    throw error
  }
  let inboxRelayDeclarationReady = inboxKnown
  // MarmotApp can finish local InboxRelays setup without the public kind-10050
  // declaration when optional Profile/Follows discovery was skipped. Ensure
  // its selected Inbox relay list is announced when discovery found no
  // declaration. MarmotApp's automatic missing-list path can choose only one
  // recommended relay, so explicitly set the selected White Noise defaults
  // here. Known user lists and their existing relay choices are left alone.
  if (!inboxKnown) {
    onStatus('Setting up secure messaging…')
    await assertActiveSigner()
    if (typeof marmot.setAccountInboxRelays !== 'function' || !Array.isArray(inboxRelays) || !inboxRelays.length) {
      inboxRelayDeclarationReady = false
      console.warn('[white-noise] MarmotApp cannot publish the selected Inbox relay declaration; it can be retried from Account settings.')
    } else {
      try {
        await marmot.setAccountInboxRelays(accountRef, inboxRelays)
        inboxRelayDeclarationReady = true
      } catch (error) {
        inboxRelayDeclarationReady = false
        // Relay trouble must not turn profile-free sign-in into a requirement.
        // The connected shell retries in the background, and Account settings
        // also keeps a manual retry action available.
        console.warn('[white-noise] Inbox relay declaration publish failed; it can be retried.', error?.message || error)
      }
    }
    await assertActiveSigner()
  }
  return { accountRef, snapshot, inboxRelayDeclarationReady }
}

/** Bind account lifecycle operations once so onboarding UI cannot mix account ids. */
export function createMarmotAccountOperations(marmot, accountRef, { inboxRelays = [], inboxKnown = true } = {}) {
  if (!marmot || typeof accountRef !== 'string' || !accountRef.trim()) {
    throw new Error('The MarmotApp account runtime is unavailable.')
  }
  const accountCall = (name, ...args) => {
    if (typeof marmot[name] !== 'function') throw new Error(`The MarmotApp operation ${name} is unavailable.`)
    return marmot[name](accountRef, ...args)
  }
  return Object.freeze({
    accountOverview: () => accountCall('accountOverview'),
    deviceLinkSnapshot: () => accountCall('deviceLinkSnapshot'),
    onboardingSnapshot: () => accountCall('onboardingSnapshot'),
    accountInboxRelays: () => accountCall('accountInboxRelays'),
    republishAccountInboxRelays: () => inboxKnown
      ? accountCall('republishAccountInboxRelays')
      : accountCall('setAccountInboxRelays', inboxRelays),
    cancelOnboarding: () => accountCall('cancelOnboarding'),
    onboardingAction: (action, step, revision, recoveryEpoch, edit) =>
      accountCall('onboardingAction', action, step, revision, recoveryEpoch, edit)
  })
}

/** Recheck skipped optional metadata without making it a sign-in requirement. */
export async function refreshOptionalAccountMetadata({
  accountOperations,
  accountRef,
  snapshot,
  isCurrent = () => true,
  onSnapshot = () => {}
}) {
  if (!accountOperations || typeof accountRef !== 'string' || !accountRef.trim()) {
    throw new Error('The MarmotApp account runtime is unavailable.')
  }
  const assertCurrent = () => {
    if (!isCurrent()) throw new Error('The active account changed during profile discovery. Reconnect and try again.')
  }
  const assertSnapshot = value => {
    if (typeof value?.account_id_hex !== 'string' || value.account_id_hex.toLowerCase() !== accountRef.toLowerCase()) {
      throw new Error('MarmotApp returned setup information for a different account. Reconnect and try again.')
    }
  }
  let current = snapshot || await accountOperations.onboardingSnapshot()
  assertCurrent()
  assertSnapshot(current)
  for (const step of ['Profile', 'Follows']) {
    const state = (current.steps || []).find(item => item.step === step)
    if (state?.status !== 'Skipped' || !state.actions?.includes('Retry')) continue
    current = await accountOperations.onboardingAction(
      'Retry', step, current.revision, current.recovery_epoch
    )
    assertCurrent()
    assertSnapshot(current)
    onSnapshot(current)

    const refreshedStep = (current.steps || []).find(item => item.step === step)
    if (!current.ready && refreshedStep?.actions?.includes('ContinueWithout')) {
      current = await accountOperations.onboardingAction(
        'ContinueWithout', step, current.revision, current.recovery_epoch
      )
      assertCurrent()
      assertSnapshot(current)
      onSnapshot(current)
    }
  }
  return current
}

/** Configure, onboard, and restore the Rust account before the sidebar builds its UI session. */
export async function connectMarmotAppAccount({
  marmot,
  publicKey,
  relays,
  relayReadRelays = relays,
  relayWriteRelays = relays,
  inboxRelays = relays,
  inboxKnown = true,
  resolveDiscoveryRelays,
  getCurrentPublicKey,
  onStatus = () => {},
  onSnapshot = () => {},
  onAccountOperations = () => {},
  onDeviceLinkError = () => {},
  onConfirmSingleDevice
}) {
  const timeStage = async (stage, task) => {
    const started = performance.now()
    try { return await task() }
    finally { console.debug(`[white-noise] startup timing: ${stage} ${Math.round(performance.now() - started)} ms`) }
  }
  if (!marmot || typeof marmot.configureRelays !== 'function') throw new Error('The MarmotApp account runtime is unavailable.')
  if (!Array.isArray(relays) || !relays.length) throw new Error('At least one messaging relay is required.')
  onStatus('Configuring MarmotApp relays…')
  await timeStage('configure relays', () => marmot.configureRelays(relays))
  const assertActiveSigner = async () => {
    if (typeof getCurrentPublicKey !== 'function') return
    const current = await getCurrentPublicKey()
    if (typeof current !== 'string' || current.toLowerCase() !== publicKey.toLowerCase()) {
      throw new Error('The browser account changed during MarmotApp setup. Reconnect the active account and retry.')
    }
  }
  await assertActiveSigner()
  onStatus('Setting up MarmotApp account…')
  let boundAccountRef = null
  let boundAccountOperations = null
  const { accountRef, snapshot, inboxRelayDeclarationReady } = await timeStage('restore or onboard account', () => ensureMarmotAppAccount({
    marmot,
    publicKey,
    relays,
    relayReadRelays,
    relayWriteRelays,
    inboxRelays,
    inboxKnown,
    resolveDiscoveryRelays,
    getCurrentPublicKey,
    onStatus,
    onConfirmSingleDevice,
    onSnapshot: (nextAccountRef, nextSnapshot) => {
      if (boundAccountRef !== nextAccountRef) {
        boundAccountRef = nextAccountRef
        boundAccountOperations = createMarmotAccountOperations(marmot, nextAccountRef, { inboxRelays, inboxKnown })
      }
      onAccountOperations(boundAccountOperations)
      onSnapshot(nextAccountRef, nextSnapshot)
    }
  }))
  await assertActiveSigner()
  const accountOperations = boundAccountOperations || createMarmotAccountOperations(marmot, accountRef, { inboxRelays, inboxKnown })
  onAccountOperations(accountOperations)
  const accountState = await timeStage('initial account and chat snapshot', () => accountOperations.accountOverview())
  await assertActiveSigner()
  return { accountRef, snapshot, accountState, deviceLinkState: null, accountOperations, inboxRelayDeclarationReady }
}

/** Restart the sidecar on a new relay set and restore its external signer. */
export async function applyMarmotAppRelayChange({
  configureRelays,
  attachExternalSigner,
  previousRelays,
  nextRelays,
  publicKey,
  accountRef
}) {
  try {
    await configureRelays(nextRelays)
    const attachedAccountRef = await attachExternalSigner(publicKey)
    if (typeof attachedAccountRef !== 'string' || attachedAccountRef.toLowerCase() !== String(accountRef).toLowerCase()) {
      throw new Error('The Marmot runtime reconnected to a different account. Reconnect the browser account before saving relay changes.')
    }
    return attachedAccountRef
  } catch (error) {
    try {
      await configureRelays(previousRelays)
      const restoredAccountRef = await attachExternalSigner(publicKey)
      if (typeof restoredAccountRef !== 'string' || restoredAccountRef.toLowerCase() !== String(accountRef).toLowerCase()) {
        throw new Error('The previous Marmot account could not be restored after the relay change.')
      }
    } catch (restoreError) {
      throw new AggregateError([error, restoreError], 'Relay change failed and the previous Marmot runtime could not be restored.')
    }
    throw error
  }
}

export function createMarmotUiOperations(session, { marmot, compatibility, recovery, storage, encodeNpub = value => value, decodeBase64 = value => value, encodeBase64 = value => value }) {
  if (!session) throw new TypeError('A connected Marmot session is required.')
  const forGroup = (group, rust, fallback) => {
    if (group?.marmotApp) {
      if (!session.accountRef || !marmot) throw new Error('The MarmotApp account runtime is unavailable.')
      return rust()
    }
    if (!session.client || !compatibility) throw new Error('The compatibility group runtime is unavailable.')
    return fallback()
  }
  const normalizeInviteRecipients = (pubkeys, initialAdminPubkeys) => {
    const validPubkeys = values => Array.isArray(values) && values.every(value =>
      typeof value === 'string' && /^[0-9a-f]{64}$/i.test(value))
    if (!validPubkeys(pubkeys) || !pubkeys.length) {
      throw new Error('Choose at least one valid 64-character contact public key to invite.')
    }
    if (!validPubkeys(initialAdminPubkeys)) {
      throw new Error('Initial admins must be valid 64-character contact public keys.')
    }
    const recipients = pubkeys.map(value => value.toLowerCase())
    if (new Set(recipients).size !== recipients.length) {
      throw new Error('Remove duplicate contacts before submitting the invitation.')
    }
    const activePubkey = typeof session.pubkey === 'string' ? session.pubkey.toLowerCase() : ''
    if (/^[0-9a-f]{64}$/.test(activePubkey) && recipients.includes(activePubkey)) {
      throw new Error('This account is already in the group. Adding another device for the same account is not supported yet.')
    }
    const admins = initialAdminPubkeys.map(value => value.toLowerCase())
    if (admins.some(pubkey => !recipients.includes(pubkey)) || new Set(admins).size !== admins.length) {
      throw new Error('Initial admins must be selected once from the invitation list.')
    }
    return { recipients, admins }
  }
  const isMarmotAppGroup = group => Boolean(group?.marmotApp)
  const downloadAttachment = async (group, rumor, attachmentIndex) => {
    if (!Number.isSafeInteger(attachmentIndex) || attachmentIndex < 0) throw new Error('The attachment index is invalid.')
    if (group?.marmotApp) {
      if (!session.accountRef || !marmot) throw new Error('The MarmotApp account runtime is unavailable.')
      if (!Number.isSafeInteger(rumor?.source_epoch)) throw new Error('The message source epoch is unavailable for this attachment.')
      const tag = (rumor.tags || []).filter(row => row[0] === 'imeta')[attachmentIndex]
      if (!tag) throw new Error('The attachment tag is unavailable in this message.')
      const downloaded = await marmot.downloadMedia(session.accountRef, group.idStr, tag, rumor.source_epoch)
      return decodeBoundedBase64(downloaded.plaintext_base64, MAX_ATTACHMENT_BYTES, decodeBase64)
    }
    if (!session.client || !compatibility) throw new Error('The compatibility group runtime is unavailable.')
    const outcomes = compatibility.mediaAttachmentOutcomes(rumor)
    const accepted = outcomes.filter(item => item.kind === 'accepted')
    const outcomeIndex = accepted.findIndex(item => item.attachmentIndex === attachmentIndex)
    if (outcomeIndex < 0) throw new Error('The attachment tag is unavailable in this message.')
    const results = await compatibility.downloadMedia(session.client, group.id, rumor, session.mediaTransport)
    const result = results[outcomeIndex]
    if (!result || result.status !== 'ready') throw result?.error || new Error('The attachment could not be downloaded.')
    return result.data
  }
  return Object.freeze({
    isMarmotAppGroup,
    summarizeReactions(group, target, history) {
      return forGroup(group,
        () => summarizeMarmotReactions(target?.marmotReactions, session.pubkey),
        () => compatibility.summarizeReactions(history, target.id, session.pubkey))
    },
    accountOverview() {
      if (!session.accountRef || !marmot) throw new Error('The MarmotApp account runtime is unavailable.')
      return marmot.accountOverview(session.accountRef)
    },
    accountOverviewIfAvailable() {
      if (!session.accountRef || !marmot) return null
      return marmot.accountOverview(session.accountRef)
    },
    groupMemberIdsPage(groupIdsHex) {
      if (!session.accountRef || !marmot) throw new Error('The MarmotApp account runtime is unavailable.')
      return marmot.groupMemberIdsPage(session.accountRef, groupIdsHex)
    },
    smartFolderChatIds(filter) {
      if (!session.accountRef || !marmot || typeof marmot.smartFolderChatIds !== 'function') return null
      return marmot.smartFolderChatIds(session.accountRef, filter)
    },
    waitForUpdate() {
      if (!session.accountRef || !marmot) throw new Error('The MarmotApp account runtime is unavailable.')
      return marmot.waitForUpdate()
    },
    checkAccountRelays() {
      if (!session.accountRef || !marmot) throw new Error('The MarmotApp account runtime is unavailable.')
      return marmot.checkAccountRelays(session.accountRef)
    },
    reconnectAccountRelay(url) {
      if (!session.accountRef || !marmot) throw new Error('The MarmotApp account runtime is unavailable.')
      if (typeof url !== 'string' || !url.trim()) throw new TypeError('Choose a configured relay to reconnect.')
      return marmot.reconnectAccountRelay(session.accountRef, url)
    },
    updateRuntimeRelays(previousRelays, nextRelays) {
      if (!session.accountRef || !session.pubkey || !marmot) throw new Error('The MarmotApp account runtime is unavailable.')
      return applyMarmotAppRelayChange({
        configureRelays: relays => marmot.configureRelays(relays),
        attachExternalSigner: pubkey => marmot.attachExternalSigner(pubkey),
        previousRelays,
        nextRelays,
        publicKey: session.pubkey,
        accountRef: session.accountRef
      })
    },
    async applyRelaySettings({ previousRelays, relays, fallbackRelays, live, inviteListener }) {
      if (!Array.isArray(previousRelays) || !Array.isArray(relays) || !Array.isArray(fallbackRelays)) {
        throw new Error('The relay settings are invalid.')
      }
      if (session.backend === 'marmot-app') {
        const changed = JSON.stringify(previousRelays) !== JSON.stringify(relays)
        if (changed) await this.updateRuntimeRelays(previousRelays, relays)
        return {
          live,
          inviteListener,
          refreshGroupWatcher: false,
          refreshAccountWatcher: changed,
          refreshDeviceLinkState: true,
          summary: changed ? 'MarmotApp runtime reconnected to the selected relays.' : 'Relay settings saved.'
        }
      }
      const subscriptions = await this.updateCompatibilitySubscriptions({ relays, fallbackRelays, live, inviteListener })
      if (subscriptions.relayUpdate) {
        const relayUpdate = subscriptions.relayUpdate
        const summary = [`Active group subscriptions refreshed. ${relayUpdate.updated.length} group(s) updated.`]
        if (relayUpdate.adminRequired.length) {
          summary.push(`${relayUpdate.adminRequired.length} group(s) kept their shared relay list because only a group admin can change it.`)
        }
        if (relayUpdate.failed.length) summary.push(`Failed: ${relayUpdate.failed.join('; ')}`)
        return {
          ...subscriptions,
          refreshAccountWatcher: false,
          refreshDeviceLinkState: false,
          summary: summary.join(' '),
          error: relayUpdate.failed.length > 0
        }
      }
      return {
        ...subscriptions,
        refreshAccountWatcher: false,
        refreshDeviceLinkState: false,
        summary: 'WASM chat subscriptions refreshed.',
        error: false
      }
    },
    deviceLinkState() {
      if (!session.accountRef || !marmot) throw new Error('The MarmotApp account runtime is unavailable.')
      return Promise.all([
        marmot.deviceLinkSnapshot(session.accountRef),
        marmot.linkedDevices(session.accountRef)
      ]).then(([linkState, devices]) => ({ linkState, devices }))
    },
    startDeviceLink() {
      if (!session.accountRef || !marmot) throw new Error('The MarmotApp account runtime is unavailable.')
      return marmot.startDeviceLink(session.accountRef)
    },
    deviceLinkAction(action, { promptId, label, addAllChats, bringHistory } = {}) {
      if (!session.accountRef || !marmot) throw new Error('The MarmotApp account runtime is unavailable.')
      if (action === 'confirm') return marmot.confirmDeviceLinkMatch(session.accountRef)
      if (action === 'cancel') return marmot.cancelDeviceLink(session.accountRef)
      if (action === 'link') return marmot.linkDevice(session.accountRef, promptId, label, addAllChats, bringHistory)
      if (action === 'decline') return marmot.declineDeviceLink(session.accountRef, promptId)
      throw new Error('Unsupported device-link action.')
    },
    updateLinkedDevice(action, slotIdHex, value) {
      if (!session.accountRef || !marmot) throw new Error('The MarmotApp account runtime is unavailable.')
      if (action === 'rename') return marmot.renameLinkedDevice(session.accountRef, slotIdHex, value)
      if (action === 'settings') return marmot.updateLinkedDeviceSettings(session.accountRef, slotIdHex, value)
      if (action === 'remove') return marmot.removeLinkedDevice(session.accountRef, slotIdHex)
      throw new Error('Unsupported linked-device action.')
    },
    compatibilityGroups() {
      if (!session.client || !compatibility) return []
      return compatibility.listGroups(session.client)
    },
    compatibilityHistory(group) {
      if (!session.client || !compatibility) throw new Error('The compatibility group runtime is unavailable.')
      const instance = group?.instance || group
      if (!instance) throw new Error('The compatibility group is unavailable.')
      return compatibility.history(instance)
    },
    watchCompatibilityGroup(group, { onChange, onHistoryChange, onRumor }) {
      if (!session.client || !compatibility) throw new Error('The compatibility group runtime is unavailable.')
      const instance = group?.instance || group
      if (!instance?.history || [onChange, onHistoryChange, onRumor].some(callback => typeof callback !== 'function')) {
        throw new TypeError('A compatibility group and event callbacks are required.')
      }
      const subscriptions = []
      const subscribe = (emitter, event, listener) => {
        if (typeof emitter?.on !== 'function') return
        emitter.on(event, listener)
        subscriptions.push(() => {
          if (typeof emitter.off === 'function') emitter.off(event, listener)
          else emitter.removeListener?.(event, listener)
        })
      }
      subscribe(instance, 'changed', onChange)
      subscribe(instance.history, 'removed', onHistoryChange)
      subscribe(instance.history, 'cleared', onHistoryChange)
      subscribe(instance.history, 'rumor', onRumor)
      let stopped = false
      return () => {
        if (stopped) return
        stopped = true
        for (const unsubscribe of subscriptions.splice(0).reverse()) unsubscribe()
      }
    },
    compatibilityInvites() {
      if (!session.client || !compatibility) return []
      return compatibility.getInvites(session.client)
    },
    watchCompatibility(onChange, onError, onInvitesChanged = () => {}) {
      if (!session.client || !compatibility) return () => {}
      if (typeof onChange !== 'function' || typeof onError !== 'function' || typeof onInvitesChanged !== 'function') {
        throw new TypeError('Compatibility watch callbacks must be functions.')
      }
      const stopGroups = compatibility.watchGroups(session.client, onChange, onError)
      const listeners = []
      if (session.client.backend !== 'marmot-wasm' && session.client.invites?.on) {
        for (const event of ['decrypted', 'read']) {
          const listener = () => onInvitesChanged(event)
          session.client.invites.on(event, listener)
          listeners.push([event, listener])
        }
      }
      let stopped = false
      return () => {
        if (stopped) return
        stopped = true
        if (typeof stopGroups === 'function') stopGroups()
        for (const [event, listener] of listeners) {
          if (typeof session.client.invites.off === 'function') session.client.invites.off(event, listener)
          else if (typeof session.client.invites.removeListener === 'function') session.client.invites.removeListener(event, listener)
        }
      }
    },
    publishKeyPackage(relays) {
      if (session.accountRef) {
        if (!marmot) throw new Error('The MarmotApp account runtime is unavailable.')
        return marmot.publishKeyPackage(session.accountRef).then(result => ({
          summary: result?.key_package_bytes > 0
            ? 'Your MarmotApp key package is ready for invitations.'
            : 'MarmotApp did not return a key package. Try again after account setup completes.',
          error: !(result?.key_package_bytes > 0),
          warning: false
        }))
      }
      if (!session.client || !compatibility) throw new Error('The invitation runtime is unavailable.')
      return compatibility.createKeyPackage(session.client, relays || session.relays || [])
        .then(result => {
          const labelRelay = relay => {
            try { return new URL(relay).hostname }
            catch { return String(relay) }
          }
          const responses = Object.entries(result?.publication?.responses || {})
          const accepted = responses.filter(([, response]) => response?.ok).map(([relay]) => labelRelay(relay))
          const pending = responses.filter(([, response]) => response?.pending).map(([relay]) => labelRelay(relay))
          const failed = responses.filter(([, response]) => !response?.ok && !response?.pending)
            .map(([relay, response]) => `${labelRelay(relay)}${response?.message ? ` (${response.message})` : ''}`)
          const inboxAccepted = Object.values(result?.inboxPublication || {}).filter(response => response?.ok).length
          if (!accepted.length) {
            return {
              summary: `Could not make invitations available. No relay accepted them.${failed.length ? ` ${failed.join('; ')}` : ' No relay response was received.'}`,
              error: true,
              warning: false
            }
          }
          const awaiting = pending.length ? ` Still waiting for ${pending.join('; ')}.` : ''
          return {
            summary: `You can now be invited to a group. Your invitation is available on ${accepted.length} relay(s), and incoming invites are set to ${inboxAccepted} relay(s). Share your profile address with a contact.${awaiting}${failed.length ? ` Some relays are unavailable: ${failed.join('; ')}` : ''}`,
            error: false,
            warning: failed.length > 0 || pending.length > 0
          }
        })
    },
    createRecoveryBackup(servers) {
      if (!session.pubkey || typeof recovery?.createBackup !== 'function') throw new Error('The account recovery runtime is unavailable.')
      return recovery.createBackup(session.pubkey, servers)
    },
    restoreRecoveryBackup(pubkey = session.pubkey) {
      if (!session.pubkey || String(pubkey).toLowerCase() !== String(session.pubkey).toLowerCase()) {
        throw new Error('Recovery must use the currently connected account.')
      }
      if (typeof recovery?.restoreBackup !== 'function') throw new Error('The account recovery runtime is unavailable.')
      return recovery.restoreBackup(session.pubkey)
    },
    clearLocalHistory(group) {
      if (group?.marmotApp || !group?.instance?.history) throw new Error('Local history clearing is unavailable for this chat.')
      return group.instance.history.purgeMessages()
    },
    deleteLocalChat(group) {
      return forGroup(group,
        () => marmot.chatAction(session.accountRef, group.idStr, 'delete_local'),
        () => session.client.groups.destroy(group.id))
    },
    async updateCompatibilityGroupRelays(relays) {
      if (!session.client || !compatibility) throw new Error('The compatibility group runtime is unavailable.')
      const groups = await session.client.groups.loadAll()
      const plan = compatibility.planGroupRelayUpdates(groups, session.pubkey, relays)
      const updated = []
      const failed = []
      for (const { group, name } of plan.update) {
        try {
          const result = await compatibility.updateGroupRelays(session.client, group.id, relays)
          if (Object.values(result || {}).some(relay => relay.ok)) updated.push(name)
          else failed.push(`${name} (no relay acknowledged)`)
        } catch (error) {
          failed.push(`${name} (${error?.message || String(error)})`)
        }
      }
      return { updated, failed, adminRequired: plan.adminRequired }
    },
    async updateCompatibilitySubscriptions({ relays, fallbackRelays, live, inviteListener }) {
      if (!session.client || !compatibility) throw new Error('The compatibility group runtime is unavailable.')
      if (!Array.isArray(relays) || !Array.isArray(fallbackRelays)) throw new Error('The compatibility relay lists are invalid.')
      if (session.client.backend === 'marmot-wasm') {
        session.client.relays = [...relays]
        return { live, inviteListener, refreshGroupWatcher: true, relayUpdate: null }
      }
      live?.unsubscribe?.()
      inviteListener?.unsubscribe?.()
      const relayUpdate = await this.updateCompatibilityGroupRelays(relays)
      const nextLive = session.client.groups.connectAll({ fallbackRelays })
      let nextInviteListener
      try {
        nextInviteListener = await session.client.invites.listen(relays)
      } catch (error) {
        nextLive?.unsubscribe?.()
        throw error
      }
      return {
        live: nextLive,
        inviteListener: nextInviteListener,
        refreshGroupWatcher: false,
        relayUpdate
      }
    },
    groupDetails(group) {
      if (group?.marmotApp) {
        if (!session.accountRef || !marmot) throw new Error('The MarmotApp account runtime is unavailable.')
        return marmot.groupDetails(session.accountRef, group.idStr).then(details => ({
          ...details,
          supports_admin_changes: true
        }))
      }
      const snapshot = group?.instance?.snapshot
      if (!snapshot) throw new Error('The compatibility group details are unavailable.')
      const members = snapshot.members || []
      const admins = new Set(snapshot.groupData?.adminPubkeys || [])
      return {
        name: snapshot.groupData?.name || group.name,
        description: snapshot.groupData?.description || '',
        member_count: members.length,
        relays: snapshot.groupData?.relays || [],
        retention_seconds: snapshot.groupData?.messageRetention ?? 0,
        media_enabled: Boolean(snapshot.groupData?.encryptedMedia),
        media_locator_kinds: snapshot.groupData?.encryptedMedia?.allowedLocatorKinds || [],
        self_is_admin: admins.has(session.pubkey),
        supports_admin_changes: false,
        members: members.map(memberId => ({
          member_id_hex: memberId,
          is_self: memberId === session.pubkey,
          is_admin: admins.has(memberId)
        }))
      }
    },
    groupRecoveryState(group) {
      if (group?.marmotApp) return {
        required: Boolean(group.recoveryRequired),
        reason: group.hydrationQuarantineReason || null
      }
      const instance = group?.instance || group
      return {
        required: instance?.status === 'recovery required',
        reason: instance?.hydrationQuarantineReason || null
      }
    },
    retryGroupRecovery(group) {
      if (group?.marmotApp) {
        if (!session.accountRef || !marmot) throw new Error('The MarmotApp account runtime is unavailable.')
        return marmot.retryGroupHydration(session.accountRef, group.idStr)
      }
      const instance = group?.instance || group
      if (typeof instance?.retryHydration !== 'function') throw new Error('Group recovery is unavailable.')
      return instance.retryHydration()
    },
    quarantinedGroups() {
      if (!session.accountRef || !marmot) return Promise.resolve([])
      return marmot.quarantinedGroups(session.accountRef)
    },
    async inviteRoster(group) {
      const [details, deliveries] = await Promise.all([
        this.groupDetails(group),
        group?.marmotApp ? this.inviteDeliveries(group) : Promise.resolve([])
      ])
      return {
        members: details.members || [],
        pending_member_ids: currentInviteRecipientIds(deliveries)
      }
    },
    async updateGroupRelays(group, relays) {
      if (group?.marmotApp) {
        throw new Error('Shared group relay changes are not supported by the MarmotApp runtime yet.')
      }
      if (!group?.id || !session.client || !compatibility) {
        throw new Error('The compatibility group runtime is unavailable.')
      }
      return compatibility.updateGroupRelays(session.client, group.id, relays)
    },
    enableGroupMedia(group, servers) {
      return forGroup(group,
        async () => {
          const result = await marmot.enableGroupMedia(session.accountRef, group.idStr, servers)
          return { ...result, accept_disposition: normalizeMarmotAcceptDisposition(result?.accept_disposition) }
        },
        () => compatibility.enableGroupMedia(session.client, group.id, servers))
    },
    renameGroup(group, name) {
      return forGroup(group,
        async () => {
          const details = await marmot.groupDetails(session.accountRef, group.idStr)
          return marmot.updateGroupProfile(session.accountRef, group.idStr, name.trim(), details.description || '')
        },
        () => compatibility.renameGroup(session.client, group.id, name))
    },
    async leavePlan(group) {
      if (group?.marmotApp) {
        if (!session.accountRef || !marmot) throw new Error('The MarmotApp account runtime is unavailable.')
        const details = await this.groupDetails(group)
        const hasSuccessor = (details.members || []).some(member =>
          /^[0-9a-f]{64}$/i.test(member.member_id_hex || '') &&
          member.is_self !== true &&
          String(member.member_id_hex).toLowerCase() !== session.pubkey.toLowerCase())
        return {
          requiresAdminHandoff: Boolean(details.self_is_admin && hasSuccessor),
          confirmation: details.self_is_admin && hasSuccessor
            ? null
            : `Leave “${group.name}”? MarmotApp will submit the request to the group.${details.self_is_admin ? ' The request may be blocked when you are the last active admin.' : ''}`
        }
      }
      if (!session.client || !compatibility || !group?.instance?.snapshot) {
        throw new Error('The compatibility group runtime is unavailable.')
      }
      const isAdmin = (group.instance.snapshot.groupData?.adminPubkeys || []).includes(session.pubkey)
      const usesWasm = session.client.backend === 'marmot-wasm'
      return {
        requiresAdminHandoff: isAdmin && !usesWasm,
        confirmation: isAdmin && !usesWasm
          ? null
          : usesWasm
            ? isAdmin
              ? `Request to leave “${group.name}”? The group engine will step down your admin role and block the request if you are the last active admin.`
              : `Leave “${group.name}”? The group engine will publish your removal request.`
            : `Leave “${group.name}”? Its chat data will be removed from this device after the request is delivered.`
      }
    },
    async leaveGroup(group) {
      if (group?.marmotApp) {
        if (!session.accountRef || !marmot) throw new Error('The MarmotApp account runtime is unavailable.')
        const result = await marmot.chatAction(session.accountRef, group.idStr, 'leave')
        const disposition = normalizeMarmotAcceptDisposition(result?.accept_disposition)
        return {
          status: disposition === 'completion_unknown' ? 'unknown'
            : disposition === 'accepted_pending' ? 'pending' : 'sent'
        }
      }
      if (!session.client || !compatibility) throw new Error('The compatibility group runtime is unavailable.')
      const result = await compatibility.leaveGroup(session.client, group.id)
      if (session.client.backend === 'marmot-wasm') {
        return {
          status: result?.variant === 'Queued' ? 'queued'
            : result?.variant === 'LeaveRequested' ? 'requested' : 'sent'
        }
      }
      return { status: 'acknowledged' }
    },
    chatAction(groupId, action, value, lastMessageId) {
      if (!session.accountRef || !marmot) throw new Error('The MarmotApp account runtime is unavailable.')
      return marmot.chatAction(session.accountRef, groupId, action, value, lastMessageId)
    },
    async updateUnread(group, unread) {
      return forGroup(group,
        () => marmot.chatAction(session.accountRef, group.idStr, unread ? 'mark_unread' : 'mark_read', Boolean(unread)),
        async () => {
          if (!storage?.get || !storage?.set) throw new Error('Chat UI state storage is unavailable.')
          const key = `marmot:chat-ui:${session.pubkey}:${group.idStr}`
          const current = (await storage.get(key))[key] || {}
          await storage.set({ [key]: { ...current, unread: Boolean(unread) } })
        })
    },
    respondToInvite(kind, item, decision) {
      if (decision !== 'accept' && decision !== 'decline') throw new Error('Choose whether to accept or decline the invitation.')
      if (kind === 'marmot-app') {
        const groupId = item?.row?.group_id_hex
        if (!groupId) throw new Error('The MarmotApp invitation has no group id.')
        if (!session.accountRef || !marmot) throw new Error('The MarmotApp account runtime is unavailable.')
        return marmot.chatAction(session.accountRef, groupId, decision === 'accept' ? 'accept_invite' : 'decline_invite')
      }
      if (kind !== 'compatibility' || !session.client || !compatibility) throw new Error('The invitation runtime is unavailable.')
      if (!item?.rumor) throw new Error('The compatibility invitation is unavailable.')
      return decision === 'accept'
        ? compatibility.joinInvite(session.client, item.rumor)
        : compatibility.dismissInvite(session.client, item.rumor)
    },
    updateGroupMember(group, memberId, action, isAdmin) {
      if (action === 'remove') {
        return forGroup(group,
          async () => {
            const result = await marmot.removeGroupMember(session.accountRef, group.idStr, memberId)
            return { ...result, accept_disposition: normalizeMarmotAcceptDisposition(result?.accept_disposition) }
          },
          () => compatibility.removeGroupMember(session.client, group.id, memberId))
      }
      if (action === 'set-admin') {
        if (typeof isAdmin !== 'boolean') throw new Error('Choose the member admin role.')
        if (!group?.marmotApp) throw new Error('Admin-role changes are unavailable for this group runtime.')
        if (!session.accountRef || !marmot) throw new Error('The MarmotApp account runtime is unavailable.')
        return (async () => {
          const result = await marmot.setGroupMemberAdmin(session.accountRef, group.idStr, memberId, isAdmin)
          return { ...result, accept_disposition: normalizeMarmotAcceptDisposition(result?.accept_disposition) }
        })()
      }
      throw new Error('Unsupported member action.')
    },
    async transferAdminAndLeave(group, successorId) {
      if (group?.marmotApp) {
        if (!session.accountRef || !session.pubkey || !marmot) throw new Error('The MarmotApp account runtime is unavailable.')
        const details = await this.groupDetails(group)
        if (!details?.self_is_admin) throw new Error('You are no longer an admin of this group.')
        const successor = (details.members || []).find(member =>
          String(member.member_id_hex || '').toLowerCase() === String(successorId || '').toLowerCase())
        const successorPubkey = String(successor?.member_id_hex || '').toLowerCase()
        if (!successor || !/^[0-9a-f]{64}$/.test(successorPubkey) || successor.is_self || successorPubkey === session.pubkey.toLowerCase()) {
          throw new Error('Choose another existing group member as the new admin.')
        }
        let promoted = false
        if (!successor.is_admin) {
          await marmot.setGroupMemberAdmin(session.accountRef, group.idStr, successorPubkey, true)
          const refreshed = await marmot.groupDetails(session.accountRef, group.idStr)
          const confirmed = (refreshed.members || []).find(member =>
            String(member.member_id_hex || '').toLowerCase() === successorPubkey)
          if (!confirmed?.is_admin) throw new Error('Admin transfer was not confirmed. The group was not left.')
          promoted = true
        }
        try {
          const result = await marmot.chatAction(session.accountRef, group.idStr, 'leave')
          const disposition = normalizeMarmotAcceptDisposition(result?.accept_disposition)
          return {
            status: disposition === 'completion_unknown' ? 'unknown'
              : disposition === 'accepted_pending' ? 'pending' : 'sent',
            successorPromoted: promoted
          }
        } catch (error) {
          const detail = error instanceof Error ? error.message : String(error)
          throw new Error(`The successor is an admin, but the leave request failed: ${detail}`)
        }
      }
      if (!session.client || !compatibility) throw new Error('The compatibility group runtime is unavailable.')
      return compatibility.transferAdminAndLeave(session.client, group.id, successorId)
    },
    updateGroupImage(group, plaintextBase64, mediaType) {
      if (!group?.marmotApp) throw new Error('Group images require an account-backed group.')
      if (!session.accountRef || !marmot) throw new Error('The MarmotApp account runtime is unavailable.')
      return marmot.updateGroupImage(session.accountRef, group.idStr, plaintextBase64, mediaType)
    },
    downloadGroupImage(group) {
      if (!group?.marmotApp) throw new Error('Group images require an account-backed group.')
      if (!session.accountRef || !marmot) throw new Error('The MarmotApp account runtime is unavailable.')
      return marmot.downloadGroupImage(session.accountRef, group.idStr)
    },
    readGroupImage(group, endpoints) {
      return forGroup(group,
        async () => {
          const details = await marmot.groupDetails(session.accountRef, group.idStr)
          if (!details.image_present) return { kind: 'no-image' }
          const downloaded = await marmot.downloadGroupImage(session.accountRef, group.idStr)
          return {
            kind: 'available',
            bytes: decodeBase64(downloaded.plaintext_base64),
            mediaType: details.image_media_type || 'image/png',
            imageHash: details.image_hash_hex
          }
        },
        () => compatibility.readGroupImage(session.client, group.id, endpoints))
    },
    clearGroupImage(group) {
      return forGroup(group,
        () => marmot.updateGroupImage(session.accountRef, group.idStr, '', ''),
        () => compatibility.clearGroupImage(session.client, group.id))
    },
    updateGroupProfile(group, name, description) {
      if (!group?.marmotApp) throw new Error('Group profile updates require an account-backed group.')
      if (!session.accountRef || !marmot) throw new Error('The MarmotApp account runtime is unavailable.')
      return marmot.updateGroupProfile(session.accountRef, group.idStr, name, description)
    },
    updateMessageRetention(group, seconds) {
      if (!group?.marmotApp) throw new Error('Retention updates require an account-backed group.')
      if (!session.accountRef || !marmot) throw new Error('The MarmotApp account runtime is unavailable.')
      return marmot.updateMessageRetention(session.accountRef, group.idStr, seconds)
    },
    async saveGroupSettings(group, { name, description, retentionSeconds, relays, photo, clearPhoto, blossomReady, blossomServers }) {
      if (group?.marmotApp && relays !== undefined && relays !== null) {
        throw new Error('Shared group relay changes are not supported by the MarmotApp runtime yet.')
      }
      return forGroup(group,
        async () => {
          const summaries = []
          const apply = async (label, operation, completed) => {
            try { summaries.push(await operation()) }
            catch (error) {
              if (!completed.length) throw error
              const detail = error instanceof Error ? error.message : String(error)
              throw new Error(`Some group changes may already have been submitted. The update stopped at ${label}: ${detail}. Review the group before retrying.`, { cause: error })
            }
            completed.push(label)
          }
          const completed = []
          if (relays) await apply('relay settings', () => marmot.updateGroupRelays(session.accountRef, group.idStr, relays), completed)
          if (photo) await apply('group photo', () => marmot.updateGroupImage(session.accountRef, group.idStr, photo.plaintext_base64, photo.media_type), completed)
          else if (clearPhoto) await apply('group photo', () => marmot.updateGroupImage(session.accountRef, group.idStr, '', ''), completed)
          await apply('group profile', () => marmot.updateGroupProfile(session.accountRef, group.idStr, name, description), completed)
          await apply('message retention', () => marmot.updateMessageRetention(session.accountRef, group.idStr, retentionSeconds), completed)
          const dispositions = summaries.map(summary => normalizeMarmotAcceptDisposition(summary?.accept_disposition))
          const acceptDisposition = dispositions.some(disposition => disposition === 'completion_unknown')
            ? 'completion_unknown'
            : dispositions.some(disposition => disposition === 'accepted_pending')
              ? 'accepted_pending'
              : 'published'
          return { acceptDisposition }
        },
        async () => {
          const completed = []
          const apply = async (label, operation) => {
            try { await operation() }
            catch (error) {
              if (!completed.length) throw error
              const detail = error instanceof Error ? error.message : String(error)
              throw new Error(`Some group changes may already have been submitted. The update stopped at ${label}: ${detail}. Review the group before retrying.`, { cause: error })
            }
            completed.push(label)
          }
          if (photo) {
            const bytes = decodeBase64(photo.plaintext_base64)
            try {
              await apply('group photo', async () => {
                await blossomReady
                await compatibility.replaceGroupImage(session.client, group.id, bytes, photo.media_type, blossomServers)
              })
            } finally { bytes.fill(0) }
          } else if (clearPhoto) await apply('group photo', () => compatibility.clearGroupImage(session.client, group.id))
          await apply('group profile and retention', () => compatibility.updateGroupMetadata(session.client, group.id, {
            name,
            description,
            messageRetention: retentionSeconds
          }))
          if (relays) await apply('relay settings', () => compatibility.updateGroupRelays(session.client, group.id, relays))
          return { acceptDisposition: 'complete' }
        })
    },
    startDirectConversation(pubkey, name, relays) {
      return forGroup({ marmotApp: session.backend === 'marmot-app' },
        () => marmot.startDirectConversation(session.accountRef, pubkey),
        async () => {
          const created = await compatibility.createDirectChat(session.client, relays, pubkey, name)
          // Compatibility group handles expose their byte id at `id`; the
          // snapshot itself is not an ID and must never be converted to bytes.
          const groupId = created?.id
          if (!groupId) throw new Error('The compatibility runtime did not return the new conversation id.')
          const groupIdHex = typeof groupId === 'string'
            ? groupId
            : bytesToHex(groupId)
          if (!/^(?:[0-9a-f]{2}){32}$/i.test(groupIdHex)) throw new Error('The compatibility runtime returned an invalid conversation id.')
          return { group_id_hex: groupIdHex }
        })
    },
    async createGroup(name, description, retention, initialImage, compatibilityOptions = {}) {
      return forGroup({ marmotApp: session.backend === 'marmot-app' },
        () => marmot.createGroup(session.accountRef, name, description, retention, initialImage),
        async () => {
          const created = await compatibility.createGroup(
            session.client,
            compatibilityOptions.relays,
            name,
            description,
            retention,
            { seedNote: false }
          )
          const groupId = created?.snapshot?.id
          if (!groupId) throw new Error('The compatibility runtime did not return the new group id.')
          let photoWarning = ''
          if (initialImage) {
            const bytes = decodeBase64(initialImage.plaintext_base64)
            try {
              await compatibilityOptions.blossomReady
              await compatibility.replaceGroupImage(
                session.client,
                groupId,
                bytes,
                initialImage.media_type,
                compatibilityOptions.blossomServers
              )
            } catch (error) {
              photoWarning = error?.message || String(error)
            } finally {
              bytes.fill(0)
            }
          }
          return { group_id_hex: bytesToHex(groupId), photo_warning: photoWarning }
        })
    },
    sendText(group, text, tags = [], replyId = null) {
      if (!group?.marmotApp) throw new Error('Text sending requires an account-backed group.')
      if (!session.accountRef || !marmot) throw new Error('The MarmotApp account runtime is unavailable.')
      return marmot.sendText(session.accountRef, group.idStr, text, tags, replyId)
    },
    inviteMembers(group, pubkeys, initialAdminPubkeys = []) {
      const recipients = normalizeInviteRecipients(pubkeys, initialAdminPubkeys)
      return forGroup(group,
        () => marmot.inviteGroupMembers(session.accountRef, group.idStr, recipients.recipients, recipients.admins),
        async () => {
          if (recipients.admins.length) throw new Error('Initial admin selection is unavailable for this group runtime.')
          const outcomes = []
          for (const pubkey of recipients.recipients) {
            try {
              const invite = await compatibility.inviteContact(session.client, group.id, pubkey, session.relays || [])
              if (invite?.kind === 'attempted') {
                if (invite.outcomes.length) outcomes.push(...invite.outcomes.map(item => ({ ...item, account: pubkey })))
                else outcomes.push({ kind: 'failed', account: pubkey, error: 'Invitation outcome was empty.' })
              } else if (invite && typeof invite === 'object') {
                outcomes.push({ kind: 'delivery', account: pubkey, delivery: invite })
              } else {
                outcomes.push({ kind: 'failed', account: pubkey, error: 'Invitation delivery status is not available.' })
              }
            } catch (error) {
              outcomes.push({ kind: 'failed', account: pubkey, error: error?.message || String(error) })
            }
          }
          return { outcomes }
        })
    },
    shareContacts(group, pubkeys) {
      return forGroup(group,
        async () => {
          for (const pubkey of pubkeys) {
            await marmot.sendText(session.accountRef, group.idStr, `nostr:${encodeNpub(pubkey)}`, [['p', pubkey]])
          }
        },
        async () => {
          for (const pubkey of pubkeys) {
            await compatibility.shareContact(session.client, group.id, encodeNpub(pubkey))
          }
        })
    },
    inviteDeliveries(group) {
      if (!group?.marmotApp) throw new Error('Invitation delivery status requires an account-backed group.')
      if (!session.accountRef || !marmot) throw new Error('The MarmotApp account runtime is unavailable.')
      return marmot.groupInviteDeliveries(session.accountRef, group.idStr)
    },
    allInviteDeliveries() {
      if (!session.accountRef || !marmot) throw new Error('The MarmotApp account runtime is unavailable.')
      return marmot.allInviteDeliveries(session.accountRef)
    },
    pendingWelcomeDeliveries() {
      if (!session.accountRef || !marmot) throw new Error('The MarmotApp account runtime is unavailable.')
      return marmot.pendingWelcomeDeliveries(session.accountRef)
    },
    async unavailableWelcomeRetryIds(pendingWelcomes = []) {
      if (!session.accountRef || !storage) throw new Error('The MarmotApp account storage is unavailable.')
      const key = `marmot:unavailable-welcome-retries:${session.accountRef}`
      const saved = await storage.get(key)
      const storedIds = Array.isArray(saved?.[key]) ? saved[key].filter(id => typeof id === 'string') : []
      const pendingIds = new Set((Array.isArray(pendingWelcomes) ? pendingWelcomes : [])
        .map(item => item?.message_id_hex)
        .filter(id => typeof id === 'string'))
      const retained = [...new Set(storedIds.filter(id => pendingIds.has(id)))].slice(-256)
      if (retained.length !== storedIds.length || retained.some((id, index) => id !== storedIds[index])) {
        await storage.set({ [key]: retained })
      }
      return retained
    },
    async markWelcomeRetryUnavailable(messageIdHex) {
      if (!session.accountRef || !storage || typeof messageIdHex !== 'string' || !messageIdHex) {
        throw new Error('The MarmotApp account storage is unavailable.')
      }
      const key = `marmot:unavailable-welcome-retries:${session.accountRef}`
      const saved = await storage.get(key)
      const storedIds = Array.isArray(saved?.[key]) ? saved[key].filter(id => typeof id === 'string') : []
      await storage.set({ [key]: [...new Set([...storedIds, messageIdHex])].slice(-256) })
    },
    redeliverWelcome(messageIdHex) {
      if (!session.accountRef || !marmot) throw new Error('The MarmotApp account runtime is unavailable.')
      return Promise.resolve(marmot.allInviteDeliveries(session.accountRef)).then(deliveries => {
        const retryable = (Array.isArray(deliveries) ? deliveries : []).some(delivery =>
          (Array.isArray(delivery.devices) ? delivery.devices : []).some(device => {
            if (device.delivery_id_hex !== messageIdHex) return false
            const state = typeof device.state === 'string'
              ? device.state
              : Object.keys(device.state || {})[0]
            return state === 'sending' || state === 'waiting'
          }))
        if (!retryable) throw new Error('This Welcome is no longer queued for retry. Refresh invitation status and try again.')
        return marmot.redeliverWelcome(session.accountRef, messageIdHex)
      })
    },
    uploadMedia(group, attachments, text, tags = []) {
      if (!group?.marmotApp) throw new Error('Media sending requires an account-backed group.')
      if (!session.accountRef || !marmot) throw new Error('The MarmotApp account runtime is unavailable.')
      return marmot.uploadMedia(session.accountRef, group.idStr, attachments, text, tags)
    },
    async sendMessage(group, text, reply, attachments = [], onPrepared = () => {}, onQueued = () => {}) {
      const maxAttachmentBytes = group?.marmotApp ? MAX_ATTACHMENT_BYTES : MAX_COMPATIBILITY_ATTACHMENT_BYTES
      const attachmentError = attachmentLimitError(attachments, maxAttachmentBytes)
      if (attachmentError) throw new Error(attachmentError)
      return forGroup(group,
        async () => {
          if (attachments.length) {
            const encodedAttachments = []
            for (const file of attachments) {
              const bytes = new Uint8Array(await file.arrayBuffer())
              try {
                encodedAttachments.push({
                  file_name: file.name,
                  media_type: file.type || 'application/octet-stream',
                  plaintext_base64: encodeBase64(bytes)
                })
              } finally { bytes.fill(0) }
            }
            const tags = reply?.id && reply?.pubkey ? [['q', reply.id, '', reply.pubkey]] : []
            const result = await marmot.uploadMedia(session.accountRef, group.idStr, encodedAttachments, text || null, tags)
            const messageId = result.sent?.message_ids?.[0] || null
            if (messageId) onPrepared(messageId)
            return {
              saved: Boolean(messageId),
              rumorId: messageId,
              acceptDisposition: result.sent?.accept_disposition,
              published: result.sent?.published || 0
            }
          }
          const result = await marmot.sendText(session.accountRef, group.idStr, text, [], reply?.id || null)
          const messageId = result.message_ids?.[0] || null
          if (messageId) onPrepared(messageId)
          return {
            saved: Boolean(messageId),
            rumorId: messageId,
            acceptDisposition: result.accept_disposition,
            published: result.published || 0
          }
        },
        async () => {
          const rumor = attachments.length
            ? await compatibility.sendMedia(
              session.client,
              group.id,
              attachments.map(file => ({ blob: file, metadata: { filename: file.name, type: file.type || 'application/octet-stream' } })),
              text,
              session.mediaTransport,
              reply,
              onPrepared
            )
            : await compatibility.send(session.client, group.id, text, reply, onPrepared, onQueued)
          if (!attachments.length) {
            try { await group.instance.history.saveRumor(rumor) }
            catch (error) {
              console.warn('[white-noise] could not save a sent message', error)
              return { saved: false, rumorId: rumor?.id || null }
            }
          }
          return { saved: Boolean(rumor?.id), rumorId: rumor?.id || null }
        })
    },
    async forwardMessages(sourceGroup, targets, messages, isCurrent = () => true, previousOutcomes = []) {
      if (!sourceGroup?.idStr || !Array.isArray(targets) || !targets.length) throw new Error('Choose at least one destination chat.')
      if (typeof isCurrent !== 'function') throw new Error('The forwarding session guard is invalid.')
      if (!Array.isArray(messages) || !messages.length || messages.some(item =>
        item?.kind !== 'text' && (item?.kind !== 'media' || !item.rumor || !Array.isArray(item.attachments) || !item.attachments.length))) {
        throw new Error('The selected messages cannot be forwarded.')
      }
      const sourceId = String(sourceGroup.idStr).toLowerCase()
      const seen = new Set()
      for (const target of targets) {
        const id = String(target?.idStr || '').toLowerCase()
        if (!id || id === sourceId || seen.has(id)) throw new Error('Forward destinations must be distinct chats other than the source.')
        seen.add(id)
      }

      // Materialize media once before fan-out so every target receives the same
      // bytes and one unavailable source cannot produce an incomplete batch.
      const prepared = []
      const buffers = []
      let retainedBytes = 0
      try {
        for (const item of messages) {
          if (!isCurrent()) throw new Error('The account or source chat changed.')
          if (item.kind === 'text') {
            if (typeof item.text !== 'string' || !item.text.trim()) throw new Error('The selected messages cannot be forwarded as text.')
            prepared.push({ kind: 'text', text: item.text })
            continue
          }
          const expiry = Number(item.rumor.retention_expires_at)
          if (Number.isFinite(expiry) && expiry > 0 && expiry <= Math.floor(Date.now() / 1000)) throw new Error('A selected attachment has expired.')
          if (item.attachments.length > MAX_MESSAGE_ATTACHMENTS) throw new Error('A message has too many attachments to forward.')
          const files = []
          let totalBytes = 0
          for (const outcome of item.attachments) {
            if (!outcome || !Number.isSafeInteger(outcome.attachmentIndex) || !outcome.attachment) throw new Error('A selected attachment is malformed.')
            if (!isCurrent()) throw new Error('The account or source chat changed.')
            const data = await this.downloadAttachment(sourceGroup, item.rumor, outcome.attachmentIndex)
            if (!(data instanceof Uint8Array) && !(data instanceof ArrayBuffer)) throw new Error('A selected attachment could not be decrypted.')
            const bytes = data instanceof Uint8Array ? data : new Uint8Array(data)
            buffers.push(bytes)
            totalBytes += bytes.byteLength
            retainedBytes += bytes.byteLength
            if (bytes.byteLength > MAX_ATTACHMENT_BYTES || totalBytes > MAX_MESSAGE_ATTACHMENT_BYTES) throw new Error('A message is too large to forward (maximum 25 MB).')
            if (retainedBytes > 32 * 1024 * 1024) throw new Error('The selected attachments exceed the 32 MB forwarding limit. Select fewer messages and retry.')
            const attachment = outcome.attachment
            const file = new Blob([bytes.slice()], { type: attachment.mediaType || 'application/octet-stream' })
            Object.defineProperty(file, 'name', { value: attachment.filename })
            files.push(file)
          }
          prepared.push({ kind: 'media', text: item.text || '', files })
        }

        const outcomes = []
        for (const target of targets) {
          const prior = previousOutcomes.find(item => String(item?.groupId || '').toLowerCase() === String(target.idStr).toLowerCase())
          let saved = Number.isSafeInteger(prior?.saved) ? Math.max(0, Math.min(messages.length, prior.saved)) : 0
          let error = null
          for (const item of prepared.slice(saved)) {
            if (!isCurrent()) { error = 'The account or source chat changed.'; break }
            try {
              const result = await this.sendMessage(target, item.text, null, item.files || [])
              if (!result?.saved) throw new Error('The runtime could not confirm that the forwarded message was saved.')
              saved += 1
            } catch (failure) {
              error = failure?.message || String(failure)
              break
            }
          }
          outcomes.push({ groupId: target.idStr, saved, complete: saved === prepared.length, error })
        }
        return outcomes
      } finally {
        for (const bytes of buffers) bytes.fill(0)
      }
    },
    containsMessage(group, messageId) {
      return forGroup(group,
        async () => {
          const page = await marmot.timelineMessages(session.accountRef, group.idStr, { limit: 200 })
          return page.messages.some(row => row.message_id_hex === messageId)
        },
        async () => (await compatibility.history(group.instance)).some(rumor => rumor.id === messageId))
    },
    async timelinePage(group, page = {}) {
      if (group?.marmotApp) {
        if (!session.accountRef || !marmot) throw new Error('The MarmotApp account runtime is unavailable.')
        const result = await marmot.timelineMessages(session.accountRef, group.idStr, page)
        return {
          ...result,
          messages: result.messages.map(row => ({
            ...projectMarmotTimelineRow(row),
            timeline_at: row.timeline_at,
            message_id_hex: row.message_id_hex
          }))
        }
      }
      if (!session.client || !compatibility) throw new Error('The compatibility group runtime is unavailable.')
      const instance = group?.instance || group
      if (!instance) throw new Error('The compatibility group is unavailable.')
      const messages = await compatibility.history(instance)
      const retentionSeconds = Number(instance.snapshot?.groupData?.messageRetention ?? 0n)
        const retainedMessages = messages.map(message => ({
          ...message,
          timeline_at: message.created_at,
          message_id_hex: message.id,
          retention_expires_at: Number.isSafeInteger(retentionSeconds) && retentionSeconds > 0 && Number.isSafeInteger(message.created_at)
            ? message.created_at + retentionSeconds
            : undefined
        }))
        retainedMessages.sort((left, right) => right.timeline_at - left.timeline_at || String(right.message_id_hex).localeCompare(String(left.message_id_hex)))
        const beforeAt = Number.isSafeInteger(page.before) ? page.before : null
        const beforeId = typeof page.before_message_id === 'string' ? page.before_message_id : null
        const eligible = beforeAt === null ? retainedMessages : retainedMessages.filter(message =>
          message.timeline_at < beforeAt || (message.timeline_at === beforeAt && beforeId !== null && message.message_id_hex.localeCompare(beforeId) < 0))
        const limit = Number.isSafeInteger(page.limit) && page.limit > 0 ? Math.min(page.limit, 500) : 200
        const selected = eligible.slice(0, limit + 1)
        return {
          messages: selected.slice(0, limit),
          has_more_before: selected.length > limit,
          retention_seconds: retentionSeconds
        }
    },
    async sharedMediaPage(group, request = {}, category = 'Image') {
      if (!['Image', 'Video', 'Audio', 'File', 'Any'].includes(category)) throw new Error('Choose a supported shared-media category.')
      const page = await this.timelinePage(group, { ...request, attachment_type: category.toLowerCase() })
      const first = page.messages[0]
      return {
        items: projectSharedMediaItems(page.messages, category),
        cursor: first ? { timeline_at: first.timeline_at, message_id_hex: first.message_id_hex } : request.cursor || null,
        hasMoreBefore: Boolean(page.has_more_before)
      }
    },
    pollVotes(group, pollId, cursor, limit) {
      if (!group?.marmotApp) throw new Error('Paginated poll votes require an account-backed group.')
      if (!session.accountRef || !marmot) throw new Error('The MarmotApp account runtime is unavailable.')
      return marmot.pollVotes(session.accountRef, group.idStr, pollId, cursor, limit)
    },
    deleteMessage(group, message) {
      if (!group?.marmotApp) throw new Error('Message deletion requires an account-backed group.')
      if (!session.accountRef || !marmot) throw new Error('The MarmotApp account runtime is unavailable.')
      const messageId = typeof message === 'string' ? message : message?.id
      if (typeof messageId !== 'string' || !messageId.trim()) throw new Error('A message ID is required for deletion.')
      return marmot.deleteMessage(session.accountRef, group.idStr, messageId)
    },
    discardFailedSend(group, message) {
      if (!group?.marmotApp) throw new Error('Discarding a failed send requires an account-backed group.')
      if (!session.accountRef || !marmot) throw new Error('The MarmotApp account runtime is unavailable.')
      const messageId = typeof message === 'string' ? message : message?.id
      if (typeof messageId !== 'string' || !messageId.trim()) throw new Error('A message ID is required to discard the failed send.')
      return marmot.discardFailedSend(session.accountRef, group.idStr, messageId)
    },
    downloadAttachments(group, rumor, outcomes) {
      return forGroup(group,
        () => Promise.all(outcomes.map(async outcome => {
          try {
            return {
              status: 'ready',
              attachment: outcome.attachment,
              data: await downloadAttachment(group, rumor, outcome.attachmentIndex)
            }
          } catch (error) {
            return { status: 'unavailable', attachment: outcome.attachment, error }
          }
        })),
        () => compatibility.downloadMedia(session.client, group.id, rumor, session.mediaTransport))
    },
    downloadAttachment,
    async toggleReaction(group, target, emoji, removing) {
      return forGroup(group,
        async () => {
          const operation = removing ? marmot.unreactFromMessage : marmot.reactToMessage
          await operation(session.accountRef, group.idStr, target.id, emoji)
          return removing ? 'removed' : 'added'
        },
        async () => (await compatibility.react(session.client, group.id, target, emoji)).action)
    },
    createPoll(group, question, options, pollType) {
      return forGroup(group,
        () => marmot.createPoll(session.accountRef, group.idStr, question.trim(), options.map(option => option.trim()), pollType),
        () => compatibility.createPoll(session.client, group.id, question, options, pollType))
    },
    castPollVote(group, pollId, optionIds) {
      return forGroup(group,
        () => marmot.castPollVote(session.accountRef, group.idStr, pollId, optionIds),
        () => compatibility.votePoll(session.client, group.id, pollId, optionIds))
    }
  })
}
