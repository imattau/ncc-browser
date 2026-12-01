import { coalesce, createOutbox, createKeyedList, QUICK_REACTIONS, reactionLabel, getMediaAttachments, getMediaAttachmentOutcomes, formatPubkey, decodeContactNpub, encodeContactNpub, recovery } from './panel-runtime.bundle.js'
import { filesFromClipboard } from './clipboard-files.js'
import { resolveAccountDiscoveryRelays } from './account-discovery-relays.js'
import { createProfileLookupCache, retryProfileDiscovery } from './profile-cache.js'
import { connectCompatibilitySession, connectMarmotAppAccount, createMarmotAppSession, createMarmotUiOperations } from './marmot-app-session.js'
import { localDayKey, messagesShareSenderRun, transcriptSenderDecoration, usesDirectTranscriptChrome } from './timeline-presentation.js'
import { parseInviteAddresses } from './invite-input.js'
import { inviteDeliveryStateLabel, projectMemberInviteOutcomes, summarizeCompatibilityInvites, summarizeMemberInvites } from './invite-outcome.js'
import { groupRelayListFromInput, sameRelaySet } from './group-relay-input.js'
import { applyThemeMode as setDocumentThemeMode, normalizeThemeMode } from './theme-mode.js'
import { saveDesktopNotifications } from './desktop-notifications.js'
import { nextTimelineExpiry, retainTimelineRows } from './message-retention.js'
import { projectCompatibilityChat, projectMarmotAppChat } from './chat-list-projection.js'
import { memberMatchesSearch } from './group-member-search.js'
import { filterInvitePubkeys, mergeInviteSelections } from './invite-selection.js'
import { projectProfileSearchResults } from './profile-search.js'
import { selectAttachmentsWithinBudget } from './attachment-limits.js'
import { canCheckInboxRelays, inboxCheckAvailabilityMessage, queryInboxGiftWrapSummary } from './inbox-welcome-diagnostic.js'
import { nextPollClosingTime, projectPollView } from './poll-projection.js'
import { dismissOnboardingEditor, onboardingEditorDraftChanged, snapshotOnboardingEditorDraft } from './onboarding-editor-draft.js'
import { stopSharedMediaPlayback } from './shared-media-lifecycle.js'
import { scrollBehaviorForMotionPreference } from './motion-preference.js'
import { copyIdentityValue } from './identity-copy.js'
const defaults = { relays: ['wss://relay.eu.whitenoise.chat', 'wss://relay.us.whitenoise.chat'], desktopNotifications: false, keyPackageEncoding: 'framed', themeMode: 'system' }
const previousDefaults = [
  ['wss://relay.damus.io', 'wss://relay.primal.net', 'wss://nos.lol'],
  ['wss://relay.damus.io', 'wss://nos.lol'],
  ['wss://relay.eu.whitenoise.chat', 'wss://relay.us.whitenoise.chat', 'wss://relay.damus.io', 'wss://relay.primal.net', 'wss://relay.ditto.pub'],
  ['wss://relay.damus.io', 'wss://relay.primal.net', 'wss://relay.ditto.pub', 'wss://relay.eu.whitenoise.chat', 'wss://relay.us.whitenoise.chat']
]
const WHITE_NOISE_FALLBACK_RELAYS = ['wss://relay.eu.whitenoise.chat', 'wss://relay.us.whitenoise.chat']
const $ = (id) => document.getElementById(id)
function bytesToBase64(bytes) {
  let binary = ''
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000))
  }
  return btoa(binary)
}
function applyThemeMode(mode) {
  const normalized = setDocumentThemeMode(document.documentElement, mode)
  const selector = $('themeMode')
  if (selector && selector.value !== normalized) selector.value = normalized
}
function base64ToBytes(value) {
  const binary = atob(value)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index)
  return bytes
}
const modalReturnFocus = new WeakMap()
let editorDiscardResolve = null
let editorDiscardOnConfirm = null
let sidebarConfirmResolve = null
let adminHandoffState = null
let reactionDetailsState = null
let messageSelectionMode = false
const selectedMessageIds = new Set()
let selectableMessages = new Map()
const modalFocusableSelector = 'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])'

function modalFocusables(modal) {
  return [...modal.querySelectorAll(modalFocusableSelector)].filter(element =>
    !element.closest('.hidden') && element.getClientRects().length > 0)
}

function openModal(id) {
  const modal = $(id)
  if (!modal || !modal.classList.contains('hidden')) return
  modalReturnFocus.set(modal, document.activeElement)
  modal.classList.remove('hidden')
  const surface = modal.querySelector('[role="dialog"]')
  const focusable = modalFocusables(modal)[0] || surface
  focusable?.focus()
}

function closeModal(id) {
  const modal = $(id)
  if (!modal || modal.classList.contains('hidden')) return
  modal.classList.add('hidden')
  const remaining = [...document.querySelectorAll('.modal-backdrop:not(.hidden)')].at(-1)
  if (remaining) {
    const returnFocus = modalReturnFocus.get(modal)
    if (returnFocus instanceof HTMLElement && returnFocus.isConnected && remaining.contains(returnFocus)) returnFocus.focus()
    else (modalFocusables(remaining)[0] || remaining.querySelector('[role="dialog"]'))?.focus()
    return
  }
  const returnFocus = modalReturnFocus.get(modal)
  if (returnFocus instanceof HTMLElement && returnFocus.isConnected && !returnFocus.closest('.hidden')) returnFocus.focus()
}

function confirmSidebarAction({ title, message: details, confirmLabel, destructive = false }) {
  $('sidebarConfirmTitle').textContent = title
  $('sidebarConfirmMessage').textContent = details
  $('confirmSidebarAction').classList.toggle('danger-action', destructive)
  $('confirmSidebarAction').textContent = confirmLabel
  openModal('sidebarActionConfirmDialog')
  return new Promise(resolve => { sidebarConfirmResolve = resolve })
}

function finishSidebarActionConfirmation(confirmed) {
  const resolve = sidebarConfirmResolve
  sidebarConfirmResolve = null
  closeModal('sidebarActionConfirmDialog')
  resolve?.(confirmed)
}

const mainView = $('mainView')
const settingsView = $('settingsView')
let connection = null
let connectionAttempt = false
const pendingGroupMemberUpdates = new Set()
let marmotAccountRef = null
let marmotAccountOperations = null
let marmotUpdateGeneration = 0
let marmotDeviceState = null
let marmotDeviceLinkState = null
let marmotDeviceLinkRefreshTimer = null
const marmotTimelineState = new Map()
let sharedMediaViewState = null
let marmotAccountError = null
let marmotOnboardingPending = false
let marmotOnboardingSnapshot = null
let desktopNotifications = false
const notifiedEventIds = new Set()
let groups = []
let activeGroup = null
let groupMenuTrigger = null
const groupInstanceStops = new Map()
let liveConnection = null
let groupWatchStop = null
let selectedRelays = defaults.relays
let groupRefreshTimer = null
let showArchived = false
let pendingAttachments = []
let renderedMediaUrls = []
const mediaUrlCache = new Map()
let mediaUrlCacheBytes = 0
const MEDIA_URL_CACHE_LIMIT = 48 * 1024 * 1024
let inviteRefreshTimer = null
let signerWatchTimer = null
let pendingInvites = []
let pendingMarmotInvites = []
let activeInviteReview = null
let inviteReviewReturnFocus = null
let contactAction = 'invite'
const selectedInviteContacts = new Map()
let replyTarget = null
let retentionRefreshTimeout = null
let folders = []
let selectedFolderId = 'all'
const profiles = createProfileLookupCache({
  getConnection: () => connection,
  requestProfile: (pubkey, current) => ncc.nostr.getProfile(pubkey, current.relays),
  onProfile: (pubkey, profile, current) => {
    if (pubkey === current.pubkey) renderAccountProfile(profile)
  },
  onError: (error) => console.debug('[white-noise] profile lookup unavailable:', error?.message || error)
})
// What is typed but unsent in each chat, and the chat the message box belongs to now.
const drafts = new Map()
let composerChatId = null
// Our messages that are in history but that no relay confirmed.
let unconfirmed = new Set()
const UNCONFIRMED_LIMIT = 200
const unconfirmedKey = pubkey => `marmot:unconfirmed:${pubkey}`

async function loadUnconfirmed(session) {
  const key = unconfirmedKey(session.pubkey)
  const stored = (await chrome.storage.local.get(key))[key]
  if (connection === session) unconfirmed = new Set(Array.isArray(stored) ? stored : [])
}

async function setUnconfirmed(session, id, value) {
  if (connection !== session || unconfirmed.has(id) === value) return
  if (value) unconfirmed.add(id)
  else unconfirmed.delete(id)
  await chrome.storage.local.set({ [unconfirmedKey(session.pubkey)]: [...unconfirmed].slice(-UNCONFIRMED_LIMIT) })
}

const photoFailures = new Map()
const marmotGroupPhotoCache = new Map()
const PHOTO_RETRY = 60_000
// Whether new messages should scroll into view. False while older ones are being read.
let followLatest = true
let renderedChat = null
const messageRows = createKeyedList($('messageList'))
const outbox = createOutbox({ deliver: deliverMessage, onSent: messageSent, onFailed: messageFailed })

const hasDraft = draft => Boolean(draft && (draft.text.trim() || draft.attachments.length || draft.reply))

function readComposer() {
  return { text: $('composer').value, reply: replyTarget, attachments: pendingAttachments }
}

function saveDraft() {
  if (!composerChatId) return
  const draft = readComposer()
  if (hasDraft(draft)) drafts.set(composerChatId, draft)
  else drafts.delete(composerChatId)
}

function showDraft(chatId) {
  composerChatId = chatId
  const draft = drafts.get(chatId)
  $('composer').value = draft?.text || ''
  pendingAttachments = draft?.attachments || []
  renderPendingAttachments()
  if (draft?.reply) selectReplyTarget(draft.reply)
  else clearReplyTarget()
}

function leaveComposer() {
  saveDraft()
  composerChatId = null
}

function updateComposerAvailability() {
  const status = activeGroup?.instance?.status || 'active'
  const enabled = Boolean(connection && activeGroup && status === 'active')
  const appGroup = isMarmotAppGroup(activeGroup)
  $('composer').disabled = !enabled
  $('sendButton').disabled = !enabled
  $('plusButton').disabled = !enabled
  $('groupActions').disabled = !enabled
  $('composer').placeholder = appGroup ? 'Message with MarmotApp' : enabled ? 'Message' : status === 'active' ? 'Connect to send messages' : `Chat is ${status}`
}

function forgetDrafts() {
  drafts.clear()
  composerChatId = null
  $('composer').value = ''
  pendingAttachments = []
  renderPendingAttachments()
  clearReplyTarget()
}

function setStatus(text, connected = false) {
  $('statusText').textContent = text
  $('statusDot').classList.toggle('connected', connected)
}

function message(text, error = false, warning = false) {
  $('message').textContent = text
  $('message').classList.toggle('error', error)
  $('message').classList.toggle('warning', warning)
}

async function refreshInviteDeliveryStatus(group, target = $('inviteDeliveryStatus')) {
  target.replaceChildren()
  target.classList.add('hidden')
  const usesActiveStatusTarget = target === $('inviteDeliveryStatus')
  const session = connection
  if (!session || !group?.marmotApp || !session.operations.inviteDeliveries) return
  const [deliveriesResult, pendingResult] = await Promise.allSettled([
    session.operations.inviteDeliveries(group),
    session.operations.pendingWelcomeDeliveries()
  ])
  if (connection !== session || (usesActiveStatusTarget && activeGroup !== group)) return
  const deliveries = deliveriesResult.status === 'fulfilled' ? deliveriesResult.value : []
  const pending = pendingResult.status === 'fulfilled' ? pendingResult.value : []
  const groupDeliveries = (Array.isArray(deliveries) ? deliveries : []).filter(item => item.group_id_hex === group.idStr)
  const retryable = (Array.isArray(pending) ? pending : []).filter(item => item.group_id_hex === group.idStr)
  if (!groupDeliveries.length && !retryable.length && deliveriesResult.status === 'fulfilled' && pendingResult.status === 'fulfilled') return
  const heading = document.createElement('strong')
  heading.textContent = 'Invitation delivery'
  target.append(heading)
  if (deliveriesResult.status === 'rejected') {
    const row = document.createElement('p')
    row.textContent = `Delivery history could not be loaded: ${deliveriesResult.reason?.message || String(deliveriesResult.reason)}`
    target.append(row)
  }
  if (pendingResult.status === 'rejected') {
    const row = document.createElement('p')
    row.textContent = `Queued Welcome status could not be checked: ${pendingResult.reason?.message || String(pendingResult.reason)}`
    target.append(row)
  }
  for (const delivery of groupDeliveries) {
    const row = document.createElement('p')
    row.textContent = `${formatPubkey(delivery.recipient_hex)} · ${inviteDeliveryStateLabel(delivery.state, delivery)}`
    target.append(row)
  }
  for (const item of retryable) {
    const row = document.createElement('p')
    row.textContent = `A Welcome to ${formatPubkey(item.recipient_hex)} is still queued for delivery.`
    const button = document.createElement('button')
    button.type = 'button'
    button.dataset.retryWelcomeId = item.message_id_hex
    button.dataset.retryWelcomeGroupId = group.idStr
    button.textContent = 'Retry Welcome'
    row.append(document.createTextNode(' '), button)
    target.append(row)
  }
  target.classList.remove('hidden')
}

document.addEventListener('click', async event => {
  const button = event.target.closest('button[data-retry-welcome-id]')
  const session = connection
  const group = activeGroup
  if (!button || !session || !group || button.dataset.retryWelcomeGroupId !== group.idStr) return
  button.disabled = true
  try {
    await session.operations.redeliverWelcome(button.dataset.retryWelcomeId)
    if (connection !== session || activeGroup !== group) return
    await refreshInviteDeliveryStatus(group)
    if (connection !== session || activeGroup !== group) return
    message('Welcome retry submitted. Relay acceptance still does not confirm recipient receipt or joining.')
  } catch (error) {
    if (connection === session && activeGroup === group) message(error?.message || String(error), true)
  } finally {
    if (button.isConnected) button.disabled = false
  }
})

function shortPubkey(pubkey) {
  return `${String(pubkey || '').slice(0, 10)}…${String(pubkey || '').slice(-6)}`
}

function showSettings() {
  mainView.classList.add('hidden')
  settingsView.classList.remove('hidden')
  void refreshDeviceLinkState().catch(error => console.warn('[white-noise] MarmotApp device-link refresh failed', error?.message || error))
  if (!marmotDeviceLinkRefreshTimer) {
    marmotDeviceLinkRefreshTimer = setInterval(() => {
      if (!settingsView.classList.contains('hidden') && marmotAccountRef) {
        void refreshDeviceLinkState().catch(error => console.warn('[white-noise] MarmotApp device-link refresh failed', error?.message || error))
      }
    }, 5000)
  }
}
function showMain() { settingsView.classList.add('hidden'); mainView.classList.remove('hidden') }

function openSettingsSubview(id, returnFocusId, returnViewId = '') {
  for (const page of document.querySelectorAll('#settingsView > .settings-subview')) page.classList.add('hidden')
  const page = $(id)
  page.classList.remove('hidden')
  page.dataset.returnFocusId = returnFocusId
  page.dataset.returnViewId = returnViewId
  settingsView.classList.add('settings-subview-open')
  page.focus()
}

function closeSettingsSubview() {
  if (!settingsView.classList.contains('settings-subview-open')) return
  const activePage = document.querySelector('#settingsView > .settings-subview:not(.hidden)')
  if (activePage?.id === 'chatSettingsView' && chatSettingsDraftChanged()) {
    return confirmEditorDiscard(() => closeSettingsSubviewPage(), 'Discard chat settings?', 'Your unsaved relay and invitation settings will be lost.')
  }
  const onboardingEditor = $('marmotOnboardingEditor')
  if (activePage?.id === 'accountSettingsView' && onboardingEditorDraftChanged(onboardingEditor)) {
    return confirmEditorDiscard(() => {
      dismissOnboardingEditor(onboardingEditor)
      closeSettingsSubviewPage()
    }, 'Discard account setup changes?', 'Your unsaved profile, follow list, or relay edits will be lost.')
  }
  return closeSettingsSubviewPage()
}

function closeSettingsSubviewPage() {
  if (!settingsView.classList.contains('settings-subview-open')) return
  const activePage = document.querySelector('#settingsView > .settings-subview:not(.hidden)')
  const returnFocusId = activePage?.dataset.returnFocusId
  const returnViewId = activePage?.dataset.returnViewId
  for (const page of document.querySelectorAll('#settingsView > .settings-subview')) {
    page.classList.add('hidden')
    delete page.dataset.returnFocusId
    delete page.dataset.returnViewId
  }
  if (returnViewId && $(returnViewId)) {
    const parent = $(returnViewId)
    parent.classList.remove('hidden')
    parent.focus()
    if (returnFocusId) $(returnFocusId).focus()
    return
  }
  settingsView.classList.remove('settings-subview-open')
  $(returnFocusId || 'manageMutedChats').focus()
}

function chatSettingsDraft() {
  return JSON.stringify({ relays: $('relayInput').value, keyPackageEncoding: $('keyPackageEncoding').value })
}

function chatSettingsDraftChanged() {
  return Boolean($('chatSettingsView').dataset.initialDraft &&
    chatSettingsDraft() !== $('chatSettingsView').dataset.initialDraft)
}

function openConversationSubview(id, returnFocusId = 'groupActions') {
  for (const page of document.querySelectorAll('#conversationView > .conversation-subview')) page.classList.add('hidden')
  const page = $(id)
  page.dataset.returnFocusId = returnFocusId
  page.classList.remove('hidden')
  $('conversationView').classList.add('conversation-subview-open')
  page.focus()
}

function closeConversationSubview() {
  if (!$('conversationView').classList.contains('conversation-subview-open')) return
  const activePage = document.querySelector('#conversationView > .conversation-subview:not(.hidden)')
  if (activePage?.id === 'sharedMediaView') stopSharedMediaPlayback(activePage)
  const returnFocusId = activePage?.dataset.returnFocusId || 'groupActions'
  for (const page of document.querySelectorAll('#conversationView > .conversation-subview')) page.classList.add('hidden')
  $('conversationView').classList.remove('conversation-subview-open')
  for (const page of document.querySelectorAll('#conversationView > .conversation-subview')) delete page.dataset.returnFocusId
  $(returnFocusId).focus()
}

function openMainSubview(id, returnFocusId = 'newChat') {
  for (const page of document.querySelectorAll('#mainView > .main-subview')) page.classList.add('hidden')
  const page = $(id)
  page.dataset.returnFocusId = returnFocusId
  page.classList.remove('hidden')
  mainView.classList.add('main-subview-open')
  page.focus()
}

function closeMainSubview() {
  if (!mainView.classList.contains('main-subview-open')) return
  const page = document.querySelector('#mainView > .main-subview:not(.hidden)')
  const returnFocusId = page?.dataset.returnFocusId || 'newChat'
  for (const item of document.querySelectorAll('#mainView > .main-subview')) {
    item.classList.add('hidden')
    delete item.dataset.returnFocusId
  }
  mainView.classList.remove('main-subview-open')
  const target = $(returnFocusId)
  if (target?.isConnected && !target.closest('.hidden')) target.focus()
}

function closeGroupSettings() {
  const form = $('groupSettingsForm')
  if (groupSettingsDraftChanged(form)) {
    return confirmEditorDiscard(() => closeGroupSettingsPage(), 'Discard group changes?', 'Your unsaved group settings will be lost.')
  }
  return closeGroupSettingsPage()
}

function closeGroupSettingsPage() {
  const returnView = $('groupSettingsView').dataset.returnView
  delete $('groupSettingsView').dataset.returnView
  if (returnView && $(returnView)) {
    openConversationSubview(returnView)
    return true
  }
  closeConversationSubview()
  return true
}

function confirmEditorDiscard(onConfirm, title, description) {
  $('editorDiscardTitle').textContent = title
  $('editorDiscardDescription').textContent = description
  editorDiscardOnConfirm = onConfirm
  openModal('editorDiscardDialog')
  return new Promise(resolve => { editorDiscardResolve = resolve })
}

function closeMarmotOnboardingEditor() {
  const editor = $('marmotOnboardingEditor')
  if (onboardingEditorDraftChanged(editor)) {
    return confirmEditorDiscard(
      () => dismissOnboardingEditor(editor),
      'Discard account setup changes?',
      'Your unsaved profile, follow list, or relay edits will be lost.'
    )
  }
  dismissOnboardingEditor(editor)
  return true
}

function finishEditorDiscard(discard) {
  closeModal('editorDiscardDialog')
  const resolve = editorDiscardResolve
  const onConfirm = editorDiscardOnConfirm
  editorDiscardResolve = null
  editorDiscardOnConfirm = null
  resolve?.(discard ? onConfirm?.() : false)
}

function groupSettingsDraft(form) {
  const photo = form.querySelector('#editGroupPhoto').files?.[0]
  return JSON.stringify({
    name: $('editGroupName').value,
    description: $('editGroupDescription').value,
    relays: $('editGroupRelays').value,
    retention: $('editGroupRetention').value,
    clearPhoto: form.dataset.clearPhoto === 'true',
    photo: photo ? [photo.name, photo.size, photo.type, photo.lastModified] : null
  })
}

function groupSettingsDraftChanged(form) {
  return Boolean(form.dataset.initialDraft && groupSettingsDraft(form) !== form.dataset.initialDraft)
}

function clearReplyTarget() {
  replyTarget = null
  $('replyPreview').classList.add('hidden')
  $('composer').placeholder = 'Message'
}

function selectReplyTarget(rumor) {
  replyTarget = rumor
  const author = rumor.pubkey === connection.pubkey ? 'your message' : `message from ${formatPubkey(rumor.pubkey)}`
  const attachments = getMediaAttachments(rumor.tags || [])
  const preview = rumor.content.replace(/^nostr:nevent1[^\s\r\n]*(?:\r?\n|$)/, '').trim()
  $('replyTitle').textContent = `Replying to ${author}`
  $('replyText').textContent = preview || (attachments.length ? attachments.map(item => item.filename).join(', ') : 'Message')
  $('replyPreview').classList.remove('hidden')
  $('composer').placeholder = 'Reply'
  $('composer').focus()
}

function openContactTask(action) {
  contactAction = action
  inviteInitialAdminPubkeys.clear()
  const sharing = action === 'share'
  $('inviteTitle').textContent = sharing ? 'Share user' : 'Invite member'
  $('contactAddressLabel').textContent = sharing
    ? 'Profile addresses to share, one per line'
    : 'Member profile addresses, one per line'
  $('inviteForm').querySelector('button[type="submit"]').textContent = sharing ? 'Share contact' : 'Invite'
  $('chooseInviteContact').classList.toggle('hidden', sharing)
  $('inviteOutcomeResults').replaceChildren()
  $('inviteOutcomeResults').classList.add('hidden')
  openConversationSubview('inviteForm', 'plusButton')
  renderInitialAdminChoices()
  $('contactAddress').focus()
}

$('contactAddress').addEventListener('input', renderInitialAdminChoices)

function cancelContactTask() {
  $('contactAddress').value = ''
  $('contactAddress').placeholder = 'Paste one or more profile addresses'
  closeConversationSubview()
}

function addPollOption(value = '') {
  const options = $('pollOptions')
  if (options.children.length >= 10) return
  const row = document.createElement('div')
  row.className = 'poll-option-row'
  const input = document.createElement('input')
  input.type = 'text'
  input.required = true
  input.maxLength = 100
  input.placeholder = `Option ${options.children.length + 1}`
  input.value = value
  input.setAttribute('aria-label', `Poll option ${options.children.length + 1}`)
  const remove = document.createElement('button')
  remove.type = 'button'
  remove.className = 'icon-button poll-remove-option'
  remove.setAttribute('aria-label', 'Remove poll option')
  remove.textContent = '×'
  remove.addEventListener('click', () => {
    if (options.children.length <= 2) return
    row.remove()
    for (const [index, field] of [...options.querySelectorAll('input')].entries()) {
      field.placeholder = `Option ${index + 1}`
      field.setAttribute('aria-label', `Poll option ${index + 1}`)
    }
    $('addPollOption').disabled = options.children.length >= 10
  })
  row.append(input, remove)
  options.append(row)
  $('addPollOption').disabled = options.children.length >= 10
}

async function load() {
  const saved = await chrome.storage.local.get({ ...defaults, relaysConfigured: false })
  applyThemeMode(saved.themeMode)
  $('keyPackageEncoding').value = saved.keyPackageEncoding
  window.__NCC_WHITE_NOISE_KEY_PACKAGE_ENCODING__ = saved.keyPackageEncoding
  const savedRelays = saved.relays || defaults.relays
  selectedRelays = !saved.relaysConfigured && previousDefaults.some(relays => sameRelays(savedRelays, relays))
    ? defaults.relays
    : savedRelays
  if (!sameRelays(selectedRelays, savedRelays)) await chrome.storage.local.set({ relays: selectedRelays })
  $('relayInput').value = selectedRelays.join('\n')
  desktopNotifications = Boolean(saved.desktopNotifications)
  $('desktopNotifications').checked = desktopNotifications
  const accountProfile = connection ? profiles.getCached(connection.pubkey) : null
  renderAccountProfile(accountProfile)
  $('accountKey').textContent = connection ? `Public key · ${formatPubkey(connection.pubkey)}` : 'Connect your browser account to begin'
  const nostrIdentity = $('nostrIdentity')
  nostrIdentity.textContent = connection?.pubkey || ''
  nostrIdentity.title = connection?.pubkey || ''
  const identity = $('marmotIdentity')
  identity.textContent = connection?.client?.marmotIdentity || marmotDeviceState?.marmot_identity_hex || ''
  identity.title = identity.textContent
  $('marmotIdentityLabel').textContent = connection?.client ? 'Compatibility engine ID' : 'MarmotApp identity ID'
  const accountId = $('marmotAccountId')
  accountId.textContent = marmotDeviceState?.marmot_identity_hex || marmotAccountRef || ''
  accountId.title = accountId.textContent
  $('identityDetails').classList.toggle('hidden', !connection?.pubkey || !marmotAccountRef)
  $('marmotDeviceLink').classList.toggle('hidden', !connection || !marmotAccountRef)
  renderDeviceLinkState()
  renderMarmotDeviceStatus()
  $('connectButton').textContent = 'Connect account'
  $('connectButton').classList.toggle('hidden', Boolean(connection))
  $('connectButton').disabled = Boolean(connection || connectionAttempt)
  if (connection) setStatus('Relay session active', true)
  else setStatus('Not connected')
  renderGroups()
}

async function profileFor(pubkey) {
  return profiles.get(pubkey)
}

// What is known now. A missing profile is fetched and the open chat redrawn when it arrives.
function knownProfile(pubkey) {
  if (profiles.has(pubkey)) return profiles.getCached(pubkey)
  if (connection && !profiles.hasPending(pubkey)) {
    void profileFor(pubkey).then(profile => { if (profile && activeGroup) void showMessages() })
  }
  return null
}

function renderAccountProfile(profile) {
  $('accountName').textContent = connection
    ? profile?.name || (profile ? 'Your account' : 'Connected account')
    : 'Not connected'
  setAvatar(document.querySelector('.account .avatar'), profile, '●')
}

function setAvatar(element, profile, fallback) {
  element.classList.add('profile-avatar')
  element.classList.remove('profile-photo')
  element.style.backgroundImage = ''
  element.textContent = profile?.name?.slice(0, 1).toUpperCase() || fallback
  if (profile?.pictureDataUrl) {
    element.textContent = ''
    element.style.backgroundImage = `url("${profile.pictureDataUrl}")`
    element.classList.add('profile-photo')
  }
}

function clearMediaUrlCache() {
  for (const entry of mediaUrlCache.values()) URL.revokeObjectURL(entry.url)
  mediaUrlCache.clear()
  mediaUrlCacheBytes = 0
  renderedMediaUrls = []
}

function rememberMediaUrl(key, attachment, data) {
  const previous = mediaUrlCache.get(key)
  if (previous) {
    mediaUrlCacheBytes -= previous.size
    URL.revokeObjectURL(previous.url)
    mediaUrlCache.delete(key)
  }
  const size = data.byteLength
  if (!size || size > MEDIA_URL_CACHE_LIMIT) return null
  const url = URL.createObjectURL(new Blob([data], { type: attachment.mediaType }))
  mediaUrlCache.set(key, { url, size, attachment })
  mediaUrlCacheBytes += size
  while (mediaUrlCacheBytes > MEDIA_URL_CACHE_LIMIT) {
    const [oldestKey, oldest] = mediaUrlCache.entries().next().value
    mediaUrlCache.delete(oldestKey)
    mediaUrlCacheBytes -= oldest.size
    URL.revokeObjectURL(oldest.url)
  }
  return url
}

function cachedMedia(key) {
  const entry = mediaUrlCache.get(key)
  if (!entry) return null
  mediaUrlCache.delete(key)
  mediaUrlCache.set(key, entry)
  return entry
}

function appendMediaPreview(row, entry) {
  const { url, attachment } = entry
  if (attachment.mediaType.startsWith('audio/')) {
    const audio = document.createElement('audio')
    audio.src = url
    audio.controls = true
    audio.preload = 'metadata'
    audio.setAttribute('aria-label', attachment.filename)
    audio.className = 'attachment-audio'
    const save = document.createElement('a')
    save.href = url
    save.download = attachment.filename
    save.className = 'attachment-file'
    save.textContent = `Save ${attachment.filename}`
    row.append(audio, save)
    return
  }
  if (attachment.mediaType.startsWith('video/')) {
    const video = document.createElement('video')
    video.src = url
    video.controls = true
    video.preload = 'metadata'
    video.setAttribute('aria-label', attachment.filename)
    video.className = 'attachment-video'
    const caption = document.createElement('span')
    caption.className = 'attachment-file'
    caption.textContent = attachment.filename
    const save = document.createElement('a')
    save.href = url
    save.download = attachment.filename
    save.className = 'attachment-file'
    save.textContent = 'Save video'
    row.append(video, caption, save)
    return
  }
  const link = document.createElement('a')
  link.href = url
  link.download = attachment.filename
  link.className = 'attachment-file'
  if (attachment.mediaType.startsWith('image/')) {
    const img = document.createElement('img')
    img.src = url
    img.alt = attachment.filename
    img.loading = 'lazy'
    link.append(img)
  } else {
    link.textContent = `${attachment.filename} · ${attachment.mediaType} · click to save`
  }
  row.append(link)
}

function sameRelays(left, right) {
  return Array.isArray(left) && left.length === right.length && left.every(relay => right.includes(relay))
}

function withWhiteNoiseFallbacks(primaryRelays) {
  return [...new Set([...primaryRelays, ...WHITE_NOISE_FALLBACK_RELAYS])]
}

function renderGroups(filter = '') {
  const list = $('chatList')
  for (const image of list.querySelectorAll('[data-image-url]')) URL.revokeObjectURL(image.dataset.imageUrl)
  list.replaceChildren()
  const query = filter.trim().toLowerCase()
  renderFolderBar()
  const matching = groups
    .filter(group => Boolean(group.archived) === showArchived && (showArchived || selectedFolderId === 'all' || group.folderId === selectedFolderId) && (group.name || 'Untitled group').toLowerCase().includes(query))
    .sort((left, right) => Number(right.pinned) - Number(left.pinned) || left.order - right.order)
  $('toggleArchived').textContent = showArchived ? 'Chats' : 'Archived'
  $('chatSectionTitle').textContent = showArchived ? 'Archived chats' : 'Chats'
  if (!matching.length) {
    const empty = document.createElement('div')
    empty.className = 'empty'
    const title = query ? 'No chats match your search' : !showArchived && selectedFolderId !== 'all' ? 'This folder is empty' : connection ? 'No chats yet' : 'Connect to get started'
    const description = query ? 'Try a different name.' : !showArchived && selectedFolderId !== 'all' ? 'Move a chat here from its chat options.' : connection ? 'Link an existing White Noise device in Settings to choose which chats and history sync to this device.' : 'Connect your browser account to load your chats.'
    empty.innerHTML = `<div class="empty-icon">◌</div><strong>${title}</strong><p>${description}</p>`
    if (!query) {
      const button = document.createElement('button')
      button.className = 'primary'
      if (connection) {
        button.textContent = 'Set up invitations'
        button.addEventListener('click', () => void publishKeyPackage())
      } else {
        button.textContent = 'Connect account'
        button.addEventListener('click', () => void connect())
      }
      empty.append(button)
    }
    list.append(empty)
    return
  }
  for (const group of matching) {
    const row = document.createElement('div')
    row.className = `chat-row${group.unread ? ' unread' : ''}`
    row.innerHTML = `<button type="button" class="chat-row-open"><span class="chat-avatar">${escapeHtml((group.name || 'W').slice(0, 1).toUpperCase())}</span><span class="chat-copy"><span class="chat-heading"><strong>${escapeHtml(group.name || 'Untitled group')}<span class="chat-flags">${group.pinned ? '<span title="Pinned" aria-label="Pinned">◆</span>' : ''}${group.muted ? '<span title="Muted" aria-label="Muted">🔕</span>' : ''}</span></strong><time class="chat-row-time"></time></span><span class="last-message"></span></span>${group.unread ? '<span class="unread-indicator" aria-hidden="true"></span>' : ''}</button><button type="button" class="row-menu icon-button" aria-label="Chat options" aria-haspopup="menu" aria-expanded="false">⋯</button>`
    const avatar = row.querySelector('.chat-avatar')
    const openButton = row.querySelector('.chat-row-open')
    openButton.setAttribute('aria-label', `${group.name || 'Untitled group'}${group.unread ? ', unread' : ''}`)
    const otherMembers = (group.instance?.snapshot.members || []).filter(pubkey => pubkey !== connection?.pubkey).slice(0, 2)
    const photo = group.instance
      ? loadGroupPhoto(group, avatar)
      : isMarmotAppGroup(group) ? loadMarmotAppGroupPhoto(group, avatar) : Promise.resolve(false)
    void Promise.all([photo, Promise.all(otherMembers.map(profileFor))]).then(([hasGroupPhoto, profiles]) => {
      if (!row.isConnected) return
      const unnamed = !group.name || group.name === 'Encrypted group'
      const names = profiles.filter(profile => profile?.name).map(profile => profile.name)
      if (unnamed && names.length) row.querySelector('.chat-copy strong').prepend(document.createTextNode(`${names.join(', ')} · `))
      if (!hasGroupPhoto && otherMembers.length === 1) setAvatar(avatar, profiles[0], (group.name || profiles[0]?.name || 'W').slice(0, 1).toUpperCase())
    })
    const preview = row.querySelector('.last-message')
    if (group.last) {
      preview.textContent = group.last.content.slice(0, 72)
      const sentAt = Number(group.last.created_at)
      if (Number.isFinite(sentAt) && sentAt > 0) {
        const time = row.querySelector('.chat-row-time')
        const date = new Date(sentAt * 1000)
        time.dateTime = date.toISOString()
        time.textContent = chatListTimestamp(date)
      }
    } else preview.textContent = group.status === 'active' ? 'No messages yet' : group.status
    openButton.addEventListener('click', () => openGroup(group))
    const rowMenu = row.querySelector('.row-menu')
    rowMenu.classList.toggle('hidden', false)
    rowMenu.addEventListener('click', event => {
      event.stopPropagation()
      openGroupMenu(group, rowMenu)
    })
    row.addEventListener('contextmenu', event => {
      event.preventDefault()
      openGroupMenu(group, rowMenu)
    })
    list.append(row)
  }
}

function renderMutedChats() {
  const list = $('mutedChatsList')
  list.replaceChildren()
  const muted = groups.filter(group => group.muted).sort((left, right) => (left.name || '').localeCompare(right.name || ''))
  if (!muted.length) {
    const empty = document.createElement('p')
    empty.className = 'field-hint'
    empty.textContent = connection ? 'No chats are muted.' : 'Connect your account to manage muted chats.'
    list.append(empty)
    return
  }
  for (const group of muted) {
    const row = document.createElement('div')
    row.className = 'muted-chat-row'
    const name = document.createElement('strong')
    name.textContent = group.name || 'Encrypted group'
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'secondary'
    button.textContent = 'Unmute'
    button.addEventListener('click', async () => {
      button.disabled = true
      await manageGroup(group, 'mute')
      renderMutedChats()
    })
    row.append(name, button)
    list.append(row)
  }
}

function renderFolderBar() {
  const bar = $('folderBar')
  bar.replaceChildren()
  bar.classList.toggle('hidden', showArchived)
  if (showArchived) return
  const addFilter = (id, label) => {
    const button = document.createElement('button')
    button.type = 'button'
    button.className = `folder-chip${selectedFolderId === id ? ' active' : ''}`
    button.textContent = label
    button.addEventListener('click', () => { selectedFolderId = id; renderGroups($('search').value) })
    bar.append(button)
  }
  addFilter('all', 'All')
  for (const folder of folders) addFilter(folder.id, folder.name)
  const manage = document.createElement('button')
  manage.type = 'button'
  manage.className = 'folder-manage text-button'
  manage.textContent = 'Manage'
  manage.addEventListener('click', () => { renderFolderManager(); openModal('folderManagerDialog') })
  bar.append(manage)
}

function folderStorageKey(session = connection) {
  return session ? `marmot:folders:${session.pubkey}` : null
}

async function saveFolders(session = connection) {
  const key = folderStorageKey(session)
  if (!key) return
  await chrome.storage.local.set({ [key]: folders })
}

function renderFolderManager() {
  const list = $('folderManagerList')
  list.replaceChildren()
  if (!folders.length) {
    const empty = document.createElement('p')
    empty.className = 'field-hint'
    empty.textContent = 'Create folders to organize your chats.'
    list.append(empty)
    return
  }
  for (const folder of folders) {
    const row = document.createElement('div')
    row.className = 'folder-manager-row'
    const name = document.createElement('strong')
    name.textContent = folder.name
    const rename = document.createElement('button')
    rename.type = 'button'
    rename.className = 'secondary'
    rename.textContent = 'Rename'
    rename.dataset.folderRename = folder.id
    rename.addEventListener('click', async () => {
      const form = document.createElement('form')
      form.className = 'folder-rename-form'
      const input = document.createElement('input')
      input.type = 'text'
      input.maxLength = 40
      input.value = folder.name
      input.setAttribute('aria-label', `Rename ${folder.name}`)
      input.required = true
      const save = document.createElement('button')
      save.type = 'submit'
      save.className = 'primary'
      save.textContent = 'Save'
      const cancel = document.createElement('button')
      cancel.type = 'button'
      cancel.className = 'secondary'
      cancel.textContent = 'Cancel'
      form.append(input, save, cancel)
      name.replaceWith(form)
      rename.disabled = true
      input.focus()
      form.addEventListener('submit', async event => {
        event.preventDefault()
        const next = input.value.trim().slice(0, 40)
        if (!next) { input.focus(); return }
        if (folders.some(item => item.id !== folder.id && item.name.toLowerCase() === next.toLowerCase())) {
          message('A folder with that name already exists.', true)
          input.focus()
          return
        }
        const session = connection
        if (!session) return
        save.disabled = true
        cancel.disabled = true
        const previous = folder.name
        folder.name = next
        try {
          await saveFolders(session)
          if (connection !== session) return
          renderFolderManager()
          renderGroups($('search').value)
          $('folderManagerList').querySelector(`[data-folder-rename="${CSS.escape(folder.id)}"]`)?.focus()
        } catch (error) {
          folder.name = previous
          save.disabled = false
          cancel.disabled = false
          message(error?.message || String(error), true)
        }
      })
      cancel.addEventListener('click', () => {
        renderFolderManager()
        $('folderManagerList').querySelector(`[data-folder-rename="${CSS.escape(folder.id)}"]`)?.focus()
      })
    })
    const remove = document.createElement('button')
    remove.type = 'button'
    remove.className = 'secondary'
    remove.textContent = 'Delete'
    remove.addEventListener('click', async () => {
      const session = connection
      if (!session) return
      if (!await confirmSidebarAction({
        title: 'Delete folder?',
        message: `Delete “${folder.name}”? Chats in this folder will remain in All chats.`,
        confirmLabel: 'Delete folder',
        destructive: true
      })) return
      if (connection !== session) {
        message('The active account changed. Reopen folder management before deleting a folder.', true)
        return
      }
      remove.disabled = true
      const remainingFolders = folders.filter(item => item.id !== folder.id)
      const assignedGroups = groups.filter(group => group.folderId === folder.id)
      try {
        await Promise.all(assignedGroups.map(group => setChatUiState(group.idStr, { folderId: null }, session)))
        await chrome.storage.local.set({ [folderStorageKey(session)]: remainingFolders })
        if (connection !== session) return
        folders = remainingFolders
        if (selectedFolderId === folder.id) selectedFolderId = 'all'
        await refreshGroups()
        if (connection !== session) return
        renderFolderManager()
        renderFolderBar()
      } catch (error) {
        remove.disabled = false
        message(error?.message || String(error), true)
      }
    })
    row.append(name, rename, remove)
    list.append(row)
  }
}

function openFolderAssignment(group) {
  const select = $('folderAssignmentSelect')
  select.replaceChildren()
  const addOption = (id, label) => {
    const option = document.createElement('option')
    option.value = id
    option.textContent = label
    select.append(option)
  }
  addOption('', 'No folder')
  for (const folder of folders) addOption(folder.id, folder.name)
  select.value = group.folderId || ''
  $('folderAssignmentForm').dataset.groupId = group.idStr
  $('groupMenu').classList.add('hidden')
  openModal('folderAssignmentDialog')
}

function escapeHtml(value) {
  const span = document.createElement('span')
  span.textContent = value
  return span.innerHTML
}

// Many things ask for a refresh at once, such as each message while catching up.
const refreshGroups = coalesce(() => timed('chat list', loadGroups), 150)
const showMessages = coalesce(() => activeGroup ? timed('messages', () => renderMessages(activeGroup)) : undefined, 120)

function updateLatestMessagesButton() {
  const button = $('latestMessagesButton')
  if (!button) return
  const list = $('messageList')
  const isAwayFromLatest = list.scrollHeight - list.scrollTop - list.clientHeight >= 80
  button.classList.toggle('hidden', messageSelectionMode || !activeGroup || !isAwayFromLatest || Boolean($('messageSearch').value.trim()))
}
const refreshInvites = coalesce(() => timed('invitations', loadInvites), 150)

async function timed(label, task) {
  const started = performance.now()
  try { return await task() }
  finally {
    const elapsed = Math.round(performance.now() - started)
    if (elapsed > 200) console.warn(`[white-noise] slow refresh: ${label} took ${elapsed} ms`)
  }
}

function watchClient(owner = connection) {
  groupWatchStop?.()
  if (!owner?.client) return
  groupWatchStop = owner?.operations.watchCompatibility(update => {
    if (connection !== owner) return
    void refreshGroups().then(updateComposerAvailability)
    if (update?.type === 'invite-received') void refreshInvites()
  }, error => console.warn('[white-noise] group watcher failed', error), () => {
    if (connection === owner) void refreshInvites()
  })
}

async function loadGroups() {
  const current = connection
  if (!current) return
  const foldersKey = folderStorageKey()
  const storedFolders = (await chrome.storage.local.get(foldersKey))[foldersKey]
  folders = Array.isArray(storedFolders)
    ? storedFolders.filter(folder => folder && typeof folder.id === 'string' && typeof folder.name === 'string' && folder.name.trim()).slice(0, 100)
    : []
  if (selectedFolderId !== 'all' && !folders.some(folder => folder.id === selectedFolderId)) selectedFolderId = 'all'
  if (marmotAccountRef) {
    try { marmotDeviceState = await current.operations.accountOverview() }
    catch (error) { console.warn('[white-noise] MarmotApp chat list refresh failed', error?.message || error) }
  }
  const loaded = await current.operations.compatibilityGroups()
  const loadedGroups = await Promise.all(loaded.map(async group => {
    const history = retainedHistory(group, await current.operations.compatibilityHistory(group))
    if (!groupInstanceStops.has(group)) {
      const isCurrentSession = () => connection?.client === current.client
      const historyChanged = () => {
        if (!isCurrentSession()) return
        void refreshGroups()
        if (activeGroup?.idStr === group.idStr) void showMessages()
      }
      const stop = current.operations.watchCompatibilityGroup(group, {
        onChange: historyChanged,
        onHistoryChange: historyChanged,
        onRumor: rumor => {
          if (!isCurrentSession()) return
          if (activeGroup?.idStr !== group.idStr && (rumor?.kind === 9 || rumor?.kind === 1068) && rumorIsRetained(group, rumor)) {
            void current.operations.updateUnread(group, true)
            if (rumor.pubkey !== current.pubkey) void notifyIncomingMessage(rumor, group, current)
          }
          historyChanged()
        }
      })
      groupInstanceStops.set(group, stop)
    }
    const key = `marmot:chat-ui:${current.pubkey}:${group.idStr}`
    const uiState = (await chrome.storage.local.get(key))[key] || {}
    return projectCompatibilityChat(group, history, uiState, loaded.indexOf(group))
  }))
  const legacyIds = new Set(loadedGroups.map(group => group.idStr.toLowerCase()))
  const runtimeChats = marmotDeviceState?.available ? marmotDeviceState.chats || [] : []
  const runtimeGroups = await Promise.all(runtimeChats.flatMap((chat, index) => {
    const row = chat.row
    if (!row?.group_id_hex || legacyIds.has(String(row.group_id_hex).toLowerCase())) return []
    return [async () => {
      const key = `marmot:chat-ui:${current.pubkey}:${row.group_id_hex}`
      const saved = (await chrome.storage.local.get(key))[key] || {}
      return projectMarmotAppChat(chat, saved, index)
    }]
  }).map(load => load()))
  // The account may have been switched or disconnected while this was loading.
  if (connection !== current) return
  groups = [...runtimeGroups, ...loadedGroups]
  renderGroups($('search').value)
}

function notifyIncomingMessage(rumor, group, session = connection) {
  if (!desktopNotifications || !rumor?.id || notifiedEventIds.has(rumor.id)) return
  if (activeGroup?.idStr === group.idStr) return
  notifiedEventIds.add(rumor.id)
  if (notifiedEventIds.size > 500) notifiedEventIds.delete(notifiedEventIds.values().next().value)
  const key = `marmot:chat-ui:${session.pubkey}:${group.idStr}`
  void chrome.storage.local.get(key).then(saved => {
    if (connection?.client !== session?.client) return
    if (saved[key]?.muted) return
    return chrome.notifications.create({ title: 'White Noise', message: 'New encrypted message' })
  }).catch(error => console.debug('[white-noise] notification unavailable:', error?.message || error))
}

async function loadInvites() {
  const current = connection
  if (!current) return
  try {
    const invites = await current.operations.compatibilityInvites()
    if (connection !== current) return
    pendingInvites = invites
    if (marmotAccountRef) {
      try {
        marmotDeviceState = await current.operations.accountOverview()
        if (connection !== current) return
        pendingMarmotInvites = (marmotDeviceState.chats || []).filter(chat => chat.row?.pending_confirmation)
      } catch (error) {
        pendingMarmotInvites = []
        console.warn('[white-noise] MarmotApp invitation refresh failed', error?.message || error)
      }
    } else pendingMarmotInvites = []
    renderInvites()
  } catch (error) {
    message(error?.message || String(error), true)
  }
}

function renderInvites() {
  const section = $('incomingInvites')
  section.replaceChildren()
  const inviteCount = pendingInvites.length + pendingMarmotInvites.length
  section.classList.toggle('hidden', inviteCount === 0)
  if (!inviteCount) return
  const header = document.createElement('div')
  header.className = 'incoming-invite-header'
  const heading = document.createElement('strong')
  heading.className = 'incoming-heading'
  heading.textContent = inviteCount === 1 ? 'NEW INVITATION' : `${inviteCount} NEW INVITATIONS`
  const dismissAll = document.createElement('button')
  dismissAll.type = 'button'
  dismissAll.className = 'text-button dismiss-all-invites'
  dismissAll.textContent = 'Dismiss all'
  dismissAll.addEventListener('click', () => void dismissAllInvites(dismissAll))
  header.append(heading, dismissAll)
  section.append(header)
  for (const item of pendingInvites) {
    const card = document.createElement('article')
    card.className = 'invite-card'
    const title = document.createElement('strong')
    title.textContent = item.preview.group?.name || 'Encrypted group invitation'
    const detail = document.createElement('small')
    const inviter = item.preview.inviter
    const relayCount = item.preview.group?.relays?.length || item.preview.relays?.length || 0
    const inviterName = inviter ? formatPubkey(inviter) : null
    detail.textContent = !item.canJoin
      ? 'This account no longer has the information needed to accept this invite.'
      : inviterName ? `Invited by ${inviterName} · ${relayCount} group relays` : `${relayCount} group relays`
    if (item.canJoin && inviter) {
      const inviteId = item.rumor.id
      const inviteConnection = connection
      void profileFor(inviter).then(profile => {
        if (!profile?.name || !card.isConnected || connection !== inviteConnection ||
            !pendingInvites.some(pending => pending.rumor.id === inviteId)) return
        detail.textContent = `Invited by ${profile.name} · ${relayCount} group relays`
      })
    }
    const actions = document.createElement('div')
    actions.className = 'invite-card-actions'
    const review = document.createElement('button')
    review.className = 'secondary'
    review.textContent = 'Review invitation'
    review.addEventListener('click', () => openInviteReview('compatibility', item, review))
    actions.append(review)
    card.append(title, detail, actions)
    section.append(card)
  }
  for (const chat of pendingMarmotInvites) {
    const row = chat.row
    const groupId = row.group_id_hex
    const card = document.createElement('article')
    card.className = 'invite-card'
    const title = document.createElement('strong')
    title.textContent = marmotPresentationTitle(chat.presentation?.title) || row.title || row.group_name || 'Encrypted group invitation'
    const detail = document.createElement('small')
    detail.textContent = 'Review this authenticated White Noise group invitation.'
    const actions = document.createElement('div')
    actions.className = 'invite-card-actions'
    const review = document.createElement('button')
    review.className = 'secondary'
    review.textContent = 'Review invitation'
    review.addEventListener('click', () => openInviteReview('marmot-app', chat, review))
    actions.append(review)
    card.append(title, detail, actions)
    section.append(card)
  }
}

function openInviteReview(kind, item, returnFocus) {
  activeInviteReview = { kind, item, connection, accountRef: marmotAccountRef }
  inviteReviewReturnFocus = returnFocus
  const title = kind === 'marmot-app'
    ? marmotPresentationTitle(item.presentation?.title) || marmotPresentationTitle(item.row?.title) || item.row?.group_name || 'Encrypted group invitation'
    : item.preview.group?.name || 'Encrypted group invitation'
  const inviter = kind === 'marmot-app' ? null : item.preview.inviter
  const relayCount = kind === 'marmot-app'
    ? (item.row?.relays || []).length
    : item.preview.group?.relays?.length || item.preview.relays?.length || 0
  $('inviteReviewGroupName').textContent = title
  $('inviteReviewDetails').textContent = [inviter ? `Invited by ${formatPubkey(inviter)}` : '', `${relayCount} group relay${relayCount === 1 ? '' : 's'}`].filter(Boolean).join(' · ')
  $('inviteReviewNotice').textContent = kind === 'marmot-app'
    ? 'This authenticated White Noise invitation will add the group to this MarmotApp account.'
    : item.canJoin
      ? 'Joining adds this encrypted group to the connected account.'
      : 'This account no longer has the information needed to accept this invitation. You can dismiss it.'
  $('acceptInviteReview').disabled = kind !== 'marmot-app' && !item.canJoin
  $('acceptInviteReview').textContent = kind === 'marmot-app' ? 'Join group' : 'Accept invitation'
  $('declineInviteReview').textContent = kind === 'marmot-app' ? 'Decline' : item.canJoin ? 'Dismiss' : 'Dismiss invitation'
  $('incomingInvites').classList.add('hidden')
  $('mainView').classList.add('invite-review-open')
  $('inviteReviewView').classList.remove('hidden')
  $('inviteReviewView').focus()
}

function closeInviteReview() {
  if (!activeInviteReview) return
  activeInviteReview = null
  $('inviteReviewView').classList.add('hidden')
  $('mainView').classList.remove('invite-review-open')
  renderInvites()
  const target = inviteReviewReturnFocus
  inviteReviewReturnFocus = null
  if (target?.isConnected) target.focus()
  else $('chatSectionTitle').focus()
}

$('closeInviteReview').addEventListener('click', closeInviteReview)
$('acceptInviteReview').addEventListener('click', async () => {
  const review = activeInviteReview
  if (!review || $('acceptInviteReview').disabled) return
  $('acceptInviteReview').disabled = true
  $('declineInviteReview').disabled = true
  try {
    if (connection !== review.connection || marmotAccountRef !== review.accountRef) throw new Error('The active account changed. Close this invitation and refresh the invitation list.')
    await review.connection.operations.respondToInvite(review.kind, review.item, 'accept')
    pendingInvites = pendingInvites.filter(invite => invite.rumor.id !== review.item.rumor?.id)
    pendingMarmotInvites = pendingMarmotInvites.filter(invite => String(invite.row?.group_id_hex || '').toLowerCase() !== String(review.item.row?.group_id_hex || '').toLowerCase())
    await refreshGroups()
    await refreshInvites()
    message('Joined the encrypted group.')
    closeInviteReview()
  } catch (error) {
    message(error?.message || String(error), true)
  } finally {
    if (activeInviteReview) {
      $('acceptInviteReview').disabled = !(activeInviteReview.kind === 'marmot-app' || activeInviteReview.item.canJoin)
      $('declineInviteReview').disabled = false
    }
  }
})
$('declineInviteReview').addEventListener('click', async () => {
  const review = activeInviteReview
  if (!review) return
  $('acceptInviteReview').disabled = true
  $('declineInviteReview').disabled = true
  try {
    if (connection !== review.connection || marmotAccountRef !== review.accountRef) throw new Error('The active account changed. Close this invitation and refresh the invitation list.')
    await review.connection.operations.respondToInvite(review.kind, review.item, 'decline')
    pendingInvites = pendingInvites.filter(invite => invite.rumor.id !== review.item.rumor?.id)
    pendingMarmotInvites = pendingMarmotInvites.filter(invite => String(invite.row?.group_id_hex || '').toLowerCase() !== String(review.item.row?.group_id_hex || '').toLowerCase())
    await refreshGroups()
    await refreshInvites()
    message('Invitation dismissed.')
    closeInviteReview()
  } catch (error) {
    message(error?.message || String(error), true)
  } finally {
    if (activeInviteReview) {
      $('acceptInviteReview').disabled = !(activeInviteReview.kind === 'marmot-app' || activeInviteReview.item.canJoin)
      $('declineInviteReview').disabled = false
    }
  }
})

async function dismissAllInvites(button) {
  if (!connection) return
  const current = connection
  const accountRef = marmotAccountRef
  const compatibilityInvites = [...pendingInvites]
  const marmotAppInvites = [...pendingMarmotInvites]
  const inviteCount = compatibilityInvites.length + marmotAppInvites.length
  if (!inviteCount) return
  button.disabled = true
  try {
    for (const item of compatibilityInvites) {
      await current.operations.respondToInvite('compatibility', item, 'decline')
      if (connection !== current || marmotAccountRef !== accountRef) return
    }
    for (const item of marmotAppInvites) {
      await current.operations.respondToInvite('marmot-app', item, 'decline')
      if (connection !== current || marmotAccountRef !== accountRef) return
    }
    const dismissedIds = new Set(compatibilityInvites.map(item => item.rumor.id))
    const dismissedGroupIds = new Set(marmotAppInvites.map(item => String(item.row.group_id_hex).toLowerCase()))
    pendingInvites = pendingInvites.filter(item => !dismissedIds.has(item.rumor.id))
    pendingMarmotInvites = pendingMarmotInvites.filter(item => !dismissedGroupIds.has(String(item.row?.group_id_hex || '').toLowerCase()))
    renderInvites()
    message(`${inviteCount} invitation${inviteCount === 1 ? '' : 's'} dismissed.`)
  } catch (error) {
    message(error?.message || String(error), true)
    void refreshInvites()
  } finally {
    if (button.isConnected) button.disabled = false
  }
}

async function connect() {
  if (connection || connectionAttempt) return
  connectionAttempt = true
  marmotAccountError = null
  try {
    await load()
    setStatus('Reading browser account…')
    const configured = $('relayInput').value.split(/\r?\n/).map(value => value.trim()).filter(Boolean)
    if (!configured.length) throw new Error('Add at least one relay in Settings first.')
    const relays = [...new Set(configured.map(value => {
      const url = new URL(value)
      if (url.protocol !== 'wss:' || !['relay.eu.whitenoise.chat', 'relay.us.whitenoise.chat', 'relay.damus.io', 'relay.primal.net', 'relay.ditto.pub', 'nos.lol'].includes(url.hostname) || url.port || url.username || url.password || url.pathname !== '/' || url.search || url.hash) throw new Error(`Relay host is not permitted by this prototype: ${url.hostname}`)
      return url.toString().replace(/\/$/, '')
    }))]
    const fallbackRelays = withWhiteNoiseFallbacks(relays)
    const publicKey = await ncc.nostr.getPublicKey()
    const account = await connectMarmotAppAccount({
      marmot: ncc.marmot,
      publicKey,
      relays,
      resolveDiscoveryRelays: (key, configuredRelays) => resolveAccountDiscoveryRelays(ncc.nostr, key, configuredRelays),
      onStatus: setStatus,
      onAccountOperations: operations => { marmotAccountOperations = operations },
      onSnapshot: (accountRef, snapshot) => {
        marmotAccountRef = accountRef
        marmotOnboardingSnapshot = snapshot
        marmotOnboardingPending = Boolean(snapshot && !snapshot.ready)
        renderMarmotDeviceStatus()
      },
      onDeviceLinkError: error => console.warn('[white-noise] MarmotApp device-link snapshot failed', error?.message || error)
    })
    marmotAccountRef = account.accountRef
    marmotAccountOperations = account.accountOperations
    marmotOnboardingSnapshot = account.snapshot
    marmotOnboardingPending = false
    marmotAccountError = null
    marmotDeviceState = account.accountState
    marmotDeviceLinkState = account.deviceLinkState
    renderMarmotDeviceStatus()
    renderDeviceLinkState()
    let runtime = createMarmotAppSession(
      publicKey,
      marmotAccountRef,
      marmotDeviceState?.marmot_identity_hex || marmotAccountRef
    )
    if (!runtime) {
      runtime = await connectCompatibilitySession({
        compatibility: window.MarmotCompanion,
        publicKey,
        relays,
        onProgress: stage => setStatus(stage)
      })
    }
    connection = {
      ...runtime,
      relays,
      fallbackRelays,
      operations: createMarmotUiOperations(runtime, {
        marmot: ncc.marmot,
        compatibility: window.MarmotCompanion,
        recovery,
        storage: chrome.storage.local,
        encodeNpub: encodeContactNpub,
        decodeBase64: base64ToBytes,
        encodeBase64: bytesToBase64
      })
    }
    document.body.dataset.backend = runtime.backend
    updateComposerAvailability()
    liveConnection = runtime.live
    watchClient(connection)
    useBlossomServers(connection)
    setStatus('Loading your chats…')
    if (connection.client) await loadUnconfirmed(connection)
    await refreshGroups()
    await refreshInvites()
    void watchMarmotAppUpdates(connection)
    if (groupRefreshTimer) clearInterval(groupRefreshTimer)
    // Changes arrive as events. These slow timers cover what nothing announces, such
    // as a message passing its disappearing-message time.
    groupRefreshTimer = setInterval(() => { void refreshGroups() }, 60_000)
    if (inviteRefreshTimer) clearInterval(inviteRefreshTimer)
    inviteRefreshTimer = setInterval(() => { void refreshInvites() }, 60_000)
    if (signerWatchTimer) clearInterval(signerWatchTimer)
    signerWatchTimer = setInterval(() => { void checkActiveSigner() }, 5000)
    await chrome.storage.local.set({ connectedSignerPubkey: runtime.pubkey })
    setStatus(`Connected · ${relays.length} relays`, true)
    message('Account connected. Your encrypted chats and invitation inbox are ready.')
    void profileFor(runtime.pubkey)
  } catch (error) {
    const setupNeedsReview = Boolean(marmotAccountRef && marmotOnboardingPending)
    setStatus(setupNeedsReview ? 'Account setup needs review' : 'Connection failed')
    marmotAccountError = error?.message || String(error)
    message(error?.message || String(error), true)
  } finally {
    connectionAttempt = false
    await load()
  }
}

async function watchMarmotAppUpdates(session) {
  const accountRef = marmotAccountRef
  if (!accountRef) return
  const generation = ++marmotUpdateGeneration
  while (connection === session && marmotAccountRef === accountRef && generation === marmotUpdateGeneration) {
    try {
      const result = await session.operations.waitForUpdate()
      if (connection !== session || marmotAccountRef !== accountRef || generation !== marmotUpdateGeneration) return
      if (!result.updated) continue
      if (result.account_id_hex?.toLowerCase() === accountRef.toLowerCase() &&
          ['group_joined', 'group_state_updated', 'account_error'].includes(result.event_type)) {
        console.debug('[white-noise] MarmotApp runtime event:', result.event_type)
      }
      void refreshGroups()
      void refreshInvites()
      if (activeGroup && isMarmotAppGroup(activeGroup)) void showMessages()
    } catch (error) {
      if (connection !== session || marmotAccountRef !== accountRef || generation !== marmotUpdateGeneration) return
      console.warn('[white-noise] MarmotApp update stream failed:', error?.message || error)
      await new Promise(resolve => setTimeout(resolve, 1000))
    }
  }
}

function renderMarmotDeviceStatus() {
  const target = $('marmotDeviceStatus')
  if (!target) return
  const inboxCheckButton = $('checkInboxRelaysButton')
  const inboxCheckStatus = $('inboxRelayHealth')
  inboxCheckButton.disabled = !canCheckInboxRelays({
    accountRef: marmotAccountRef,
    session: connection,
    connectionAttempt
  })
  const availabilityMessage = inboxCheckAvailabilityMessage({
    accountRef: marmotAccountRef,
    session: connection,
    connectionAttempt,
    currentMessage: inboxCheckStatus.textContent
  })
  if (availabilityMessage) inboxCheckStatus.textContent = availabilityMessage
  const steps = $('marmotOnboardingSteps')
  const actionsTarget = $('marmotOnboardingActions')
  const proposalTarget = $('marmotOnboardingProposal')
  const editor = $('marmotOnboardingEditor')
  const hasSetup = Boolean(marmotAccountRef && marmotOnboardingSnapshot)
  steps.replaceChildren()
  actionsTarget.replaceChildren()
  proposalTarget.replaceChildren()
  steps.classList.toggle('hidden', !hasSetup)
  actionsTarget.classList.toggle('hidden', !marmotOnboardingPending || !marmotAccountRef || connectionAttempt)
  proposalTarget.classList.toggle('hidden', !marmotOnboardingPending || !marmotAccountRef)
  if (hasSetup) {
    const labels = { Profile: 'Profile', Follows: 'Follow list', Relays: 'Relays', InboxRelays: 'Inbox relays', SingleDevice: 'Device setup', KeyPackage: 'Encryption keys' }
    for (const item of marmotOnboardingSnapshot.steps || []) {
      const row = document.createElement('li')
      row.dataset.status = String(item.status || 'Pending').toLowerCase()
      const name = document.createElement('strong')
      name.textContent = labels[item.step] || String(item.step || 'Setup')
      const status = document.createElement('span')
      status.textContent = String(item.status || 'Pending').replace(/([a-z])([A-Z])/g, '$1 $2')
      const finding = item.findings?.find(value => value.issue)
      if (finding) status.textContent += ` · ${String(finding.issue).replace(/([a-z])([A-Z])/g, '$1 $2')}`
      row.append(name, status)
      steps.append(row)
    }
    const notice = marmotOnboardingSnapshot.single_device_notice
    if (notice) {
      const row = document.createElement('li')
      row.className = 'onboarding-device-notice'
      const title = document.createElement('strong')
      title.textContent = 'Device discovery'
      const detail = document.createElement('span')
      const finding = notice.discovery === 'OtherInstallationPossible'
        ? 'Another installation may exist.'
        : notice.discovery === 'NoneFound'
          ? 'No other installation was found.'
          : 'The relay search did not confirm another installation.'
      detail.textContent = `${finding}${notice.discovery_complete ? ' Search completed.' : ' Search was incomplete.'}`
      row.append(title, detail)
      if (Array.isArray(notice.other_packages) && notice.other_packages.length) {
        const packages = document.createElement('ul')
        for (const item of notice.other_packages) {
          const packageRow = document.createElement('li')
          const client = typeof item.client === 'string' && item.client ? item.client : 'Unidentified client'
          const ref = typeof item.key_package_ref_hex === 'string' ? item.key_package_ref_hex : 'package reference unavailable'
          packageRow.textContent = `${client} · ${ref}${item.usable === true ? ' · usable' : ' · usability not confirmed'}`
          packages.append(packageRow)
        }
        row.append(packages)
      }
      steps.append(row)
    }
    renderMarmotOnboardingProposal(proposalTarget, marmotOnboardingSnapshot.proposal)
    const firstActionable = (marmotOnboardingSnapshot.steps || []).find(item =>
      !['Passed', 'Skipped', 'Pending'].includes(item.status) && Array.isArray(item.actions) && item.actions.length
    )
    const supported = ['Retry', 'ReconnectSigner', 'ContinueWithout', 'ContinueAnyway', 'ApproveRepair', 'CancelRepair', 'UseRecommendedRelays', 'RemoveUnusableRelays', 'EditRelays', 'EditProfile', 'EditFollows', 'EditDiscoveryRelays']
    const actionLabels = {
      Retry: 'Retry this setup check',
      ReconnectSigner: 'Retry with the browser account',
      ContinueWithout: 'Continue without this optional step',
      ContinueAnyway: 'Continue with single-device setup',
      ApproveRepair: 'Approve the reviewed update',
      CancelRepair: 'Discard the proposed update',
      UseRecommendedRelays: 'Preview recommended relay repair',
      RemoveUnusableRelays: 'Preview removal of unusable relays',
      EditRelays: 'Edit relay list', EditProfile: 'Edit profile', EditFollows: 'Edit follow list', EditDiscoveryRelays: 'Change device discovery relays'
    }
    if (firstActionable) {
      const offered = firstActionable.actions.filter(action => supported.includes(action))
      if (firstActionable.step === 'Profile'
        && firstActionable.status === 'NeedsInput'
        && firstActionable.findings?.some(value => value.issue === 'Missing')
        && offered.includes('Retry')) {
        const note = document.createElement('p')
        note.className = 'field-hint'
        note.textContent = 'No Nostr profile (kind 0) was found for this account. A newly connected npub may not have published one yet. You can publish profile metadata from that account and retry discovery, or enter it here for review. Nothing is published until you approve the proposed profile.'
        actionsTarget.append(note)
      }
      for (const action of offered) {
        if (action === 'EditRelays' || action === 'EditProfile' || action === 'EditFollows' || action === 'EditDiscoveryRelays') {
          const button = document.createElement('button')
          button.type = 'button'
          button.className = 'secondary'
          button.dataset.onboardingEdit = action
          button.dataset.onboardingStep = firstActionable.step
          button.textContent = action === 'EditProfile' && firstActionable.step === 'Profile'
            ? 'Set profile metadata'
            : actionLabels[action]
          actionsTarget.append(button)
          continue
        }
        const button = document.createElement('button')
        button.type = 'button'
        button.className = action === 'ApproveRepair' || action === 'ContinueAnyway' ? 'primary' : 'secondary'
        button.dataset.onboardingAction = action
        button.dataset.onboardingStep = firstActionable.step
        button.dataset.onboardingRevision = String(
          action === 'ApproveRepair' && marmotOnboardingSnapshot.proposal?.step === firstActionable.step
            ? marmotOnboardingSnapshot.proposal.revision
            : marmotOnboardingSnapshot.revision
        )
        button.textContent = action === 'Retry' && firstActionable.step === 'Profile'
          ? 'Retry profile discovery'
          : actionLabels[action]
        button.disabled = connectionAttempt
        actionsTarget.append(button)
      }
      if (!offered.length) {
        const note = document.createElement('p')
        note.className = 'field-hint'
        note.textContent = `${labels[firstActionable.step] || firstActionable.step} needs an edit that is not available in this sidebar yet.`
        actionsTarget.append(note)
      }
      actionsTarget.title = `Actions for ${labels[firstActionable.step] || firstActionable.step}.`
    }
  }
  renderLinkedDevices()
  $('cancelMarmotSetup').classList.toggle('hidden', !marmotOnboardingPending || !marmotAccountRef)
  if (marmotAccountError) {
    target.textContent = `MarmotApp account setup: ${marmotAccountError}`
    return
  }
  if (!marmotAccountRef) {
    target.textContent = 'MarmotApp account setup and linked-device status appear here after connecting.'
    return
  }
  if (!marmotDeviceState?.available) {
    target.textContent = marmotDeviceState?.error
      ? `MarmotApp account is set up, but linked-device status could not be loaded: ${marmotDeviceState.error}`
      : 'MarmotApp account is set up. No linked-device group is available yet.'
    return
  }
  const devices = marmotDeviceState.devices || []
  const runtimeSummary = `MarmotApp runtime: ${marmotDeviceState.chat_count || 0} conversations.`
  if (!devices.length) {
    target.textContent = `${runtimeSummary} No linked devices were reported.`
    return
  }
  const names = devices.map(device => {
    const label = device.label || device.client || device.platform || (device.is_this_device ? 'This device' : 'Linked device')
    return device.is_this_device ? `${label} (this device)` : label
  })
  target.textContent = `${runtimeSummary} Linked devices (${devices.length}): ${names.join(', ')}`
}

function renderMarmotOnboardingProposal(target, proposal) {
  if (!proposal) return
  const card = document.createElement('section')
  card.className = 'device-link-card onboarding-proposal'
  const heading = document.createElement('strong')
  heading.textContent = 'Review account setup change'
  const description = document.createElement('p')
  description.textContent = proposal.inconclusive
    ? 'Relay discovery was inconclusive. Review this proposal carefully before approving it.'
    : 'MarmotApp prepared this change for review. It will not publish until you approve it.'
  card.append(heading, description)
  const details = document.createElement('pre')
  details.className = 'onboarding-proposal-details'
  const lines = []
  if (proposal.profile) {
    for (const key of ['name', 'display_name', 'about', 'picture', 'banner', 'nip05', 'lud16']) {
      if (typeof proposal.profile[key] === 'string' && proposal.profile[key]) lines.push(`${key}: ${proposal.profile[key]}`)
    }
  }
  if (Array.isArray(proposal.read_relays) && proposal.read_relays.length) lines.push(`Read relays:\n${proposal.read_relays.join('\n')}`)
  if (Array.isArray(proposal.write_relays) && proposal.write_relays.length) lines.push(`Write relays:\n${proposal.write_relays.join('\n')}`)
  if (Array.isArray(proposal.follows)) lines.push(`Followed public keys (${proposal.follows.length}):\n${proposal.follows.join('\n')}`)
  if (proposal.relay_repair) {
    lines.push(`Relay repair: ${proposal.relay_repair.mode || 'review'}`)
    for (const change of proposal.relay_repair.changes || []) {
      lines.push(`${change.disposition || 'Changed'} · ${change.endpoint || 'relay'}${change.role ? ` · ${change.role}` : ''}`)
    }
  }
  details.textContent = lines.join('\n\n') || 'Review the proposed account update.'
  card.append(details)
  target.append(card)
}

function openMarmotOnboardingEditor(action, step) {
  const editor = $('marmotOnboardingEditor')
  const fields = $('marmotOnboardingEditorFields')
  $('marmotOnboardingEditorSubmit').textContent = action === 'EditDiscoveryRelays' ? 'Search again' : 'Preview changes'
  fields.replaceChildren()
  editor.dataset.action = action
  editor.dataset.step = step
  const proposal = marmotOnboardingSnapshot?.proposal
  if (action === 'EditProfile') {
    const profile = proposal?.profile || {}
    for (const [key, label] of [['name', 'Name'], ['display_name', 'Display name'], ['about', 'About'], ['picture', 'Picture URL'], ['banner', 'Banner URL'], ['nip05', 'NIP-05'], ['lud16', 'Lightning address']]) {
      const input = document.createElement(key === 'about' ? 'textarea' : 'input')
      input.dataset.profileField = key
      input.value = profile[key] || ''
      input.setAttribute('aria-label', label)
      if (key === 'name') input.required = true
      const wrapper = document.createElement('label')
      wrapper.textContent = label
      wrapper.append(input)
      fields.append(wrapper)
    }
    const hint = document.createElement('p')
    hint.className = 'field-hint'
    hint.textContent = 'Enter a name; all other fields are optional. The profile is published only after you review and approve the proposal.'
    fields.prepend(hint)
  } else if (action === 'EditDiscoveryRelays') {
    const relays = document.createElement('textarea')
    relays.dataset.discoveryRelays = 'discovery_relays'
    relays.rows = 3
    relays.setAttribute('aria-label', 'Device discovery relays')
    relays.value = ''
    const label = document.createElement('label')
    label.textContent = 'Device discovery relays'
    label.append(relays)
    fields.append(label)
    const hint = document.createElement('p')
    hint.className = 'field-hint'
    hint.textContent = 'Enter one wss:// relay per line. These relays are queried for device records and do not become your published read or write relays.'
    fields.append(hint)
  } else if (action === 'EditFollows') {
    const follows = document.createElement('textarea')
    follows.dataset.followList = 'follows'
    follows.rows = 5
    follows.setAttribute('aria-label', 'Followed public keys')
    follows.value = (proposal?.follows || []).join('\n')
    const label = document.createElement('label')
    label.textContent = 'Followed public keys (64 character hex, one per line)'
    label.append(follows)
    fields.append(label)
    const hint = document.createElement('p')
    hint.className = 'field-hint'
    hint.textContent = 'Each key is checked by MarmotApp. The preview does not publish until you approve it.'
    fields.append(hint)
  } else {
    const read = document.createElement('textarea')
    read.dataset.relayRole = 'read_relays'
    read.rows = 3
    read.setAttribute('aria-label', step === 'InboxRelays' ? 'Inbox relays' : 'Read relays')
    read.value = (proposal?.read_relays || []).join('\n')
    const readLabel = document.createElement('label')
    readLabel.textContent = step === 'InboxRelays' ? 'Inbox relays' : 'Read relays'
    readLabel.append(read)
    fields.append(readLabel)
    if (step === 'Relays') {
      const write = document.createElement('textarea')
      write.dataset.relayRole = 'write_relays'
      write.rows = 3
      write.setAttribute('aria-label', 'Write relays')
      write.value = (proposal?.write_relays || []).join('\n')
      const writeLabel = document.createElement('label')
      writeLabel.textContent = 'Write relays'
      writeLabel.append(write)
      fields.append(writeLabel)
    }
    const hint = document.createElement('p')
    hint.className = 'field-hint'
    hint.textContent = 'Use one wss:// relay per line. Preview keeps the existing event details intact; MarmotApp validates the proposed relay roles.'
    fields.append(hint)
  }
  editor.classList.remove('hidden')
  editor.dataset.initialDraft = snapshotOnboardingEditorDraft(editor)
}

function renderLinkedDevices() {
  const target = $('linkedDeviceList')
  if (!target) return
  target.replaceChildren()
  for (const device of marmotDeviceState?.devices || []) {
    const card = document.createElement('section')
    card.className = 'device-link-card'
    const heading = document.createElement('strong')
    heading.textContent = `${device.label || device.client || device.platform || 'Unnamed device'}${device.is_this_device ? ' · This device' : ''}`
    const details = document.createElement('p')
    const joined = Number.isSafeInteger(device.linked_at) ? new Date(device.linked_at * 1000).toLocaleDateString() : ''
    details.textContent = [device.platform, device.client, joined && `Linked ${joined}`, device.inactive && 'Inactive', device.removal_pending && 'Removal pending']
      .filter(Boolean).join(' · ')
    card.append(heading, details)
    const name = document.createElement('input')
    name.type = 'text'
    name.maxLength = 64
    name.value = device.label || ''
    name.placeholder = device.client || device.platform || 'Device name'
    name.dataset.deviceLabel = ''
    card.append(name)
    const rename = document.createElement('button')
    rename.type = 'button'
    rename.className = 'secondary'
    rename.dataset.deviceAction = 'rename'
    rename.dataset.slotId = device.slot_id_hex
    rename.textContent = 'Save device name'
    card.append(rename)
    const options = document.createElement('div')
    options.className = 'device-link-options'
    for (const [key, label, checked] of [
      ['addToAllChats', 'Add to my chats', device.add_to_all_chats],
      ['bringHistory', 'Bring available chat history', device.bring_history],
      ['keepWhileInactive', 'Keep while inactive', device.keep_while_inactive]
    ]) {
      const row = document.createElement('label')
      row.className = 'settings-toggle'
      const checkbox = document.createElement('input')
      checkbox.type = 'checkbox'
      checkbox.checked = Boolean(checked)
      checkbox.dataset.deviceSetting = key
      row.append(checkbox, document.createTextNode(label))
      options.append(row)
    }
    card.append(options)
    const saveSettings = document.createElement('button')
    saveSettings.type = 'button'
    saveSettings.className = 'secondary'
    saveSettings.dataset.deviceAction = 'settings'
    saveSettings.dataset.slotId = device.slot_id_hex
    saveSettings.textContent = 'Save device settings'
    card.append(saveSettings)
    if (!device.is_this_device && !device.removal_pending) {
      const remove = document.createElement('button')
      remove.type = 'button'
      remove.className = 'secondary'
      remove.dataset.deviceAction = 'remove'
      remove.dataset.slotId = device.slot_id_hex
      remove.textContent = 'Remove device'
      card.append(remove)
    }
    target.append(card)
  }
}

function renderDeviceLinkState() {
  const target = $('deviceLinkState')
  if (!target) return
  target.replaceChildren()
  if (!marmotDeviceLinkState) return
  const addCode = (card, code) => {
    if (!Array.isArray(code) || !code.length) return
    const row = document.createElement('div')
    row.className = 'device-link-code'
    row.setAttribute('aria-label', code.map(item => item.description).join(', '))
    for (const item of code) {
      const emoji = document.createElement('span')
      emoji.textContent = item.emoji
      emoji.title = item.description
      row.append(emoji)
    }
    card.append(row)
  }
  const addAction = (card, action, label, promptId = '') => {
    const button = document.createElement('button')
    button.type = 'button'
    button.className = action === 'link' || action === 'confirm' ? 'primary' : 'secondary'
    button.dataset.deviceAction = action
    if (promptId) button.dataset.promptId = promptId
    button.textContent = label
    card.append(button)
  }
  const addCard = (heading, text) => {
    const card = document.createElement('section')
    card.className = 'device-link-card'
    const title = document.createElement('strong')
    title.textContent = heading
    const detail = document.createElement('p')
    detail.textContent = text
    card.append(title, detail)
    target.append(card)
    return card
  }
  const own = marmotDeviceLinkState.new_device
  if (own) {
    const details = {
      waiting_for_answer: ['Waiting for your other device', 'Keep this screen open while the device already using this account checks for the request.'],
      waiting_for_other_device: ['Waiting for confirmation', 'You confirmed the matching code. The other device must also confirm before linking continues.'],
      joining: ['Joining your device group', 'MarmotApp is finishing the secure link and syncing the account device group.'],
      linked: ['Device linked', 'This device has joined the MarmotApp device group.'],
      ended: ['Device link ended', `The link ended: ${(own.reason || 'unknown').replaceAll('_', ' ')}.`]
    }[own.state]
    if (own.state === 'comparing') {
      const card = addCard('Compare device codes', 'Compare all seven emoji with the device already signed in. Continue only if they match on both screens.')
      addCode(card, own.code)
      addAction(card, 'confirm', 'They match')
      addAction(card, 'cancel', 'Cancel link')
    } else if (details) addCard(details[0], details[1])
  }
  for (const prompt of marmotDeviceLinkState.prompts || []) {
    const status = prompt.status || {}
    const title = status.state === 'comparing' ? 'Confirm this device' : `Device request: ${(status.state || 'unknown').replaceAll('_', ' ')}`
    const text = status.state === 'comparing'
      ? 'Compare all seven emoji with the new device. Link it only if both screens match.'
      : status.state === 'cannot_link' ? `This device cannot link yet: ${(status.missing || []).join(', ')}`
        : status.state === 'rate_limited' ? `Try again after ${new Date(status.retry_at * 1000).toLocaleTimeString()}.`
          : status.state === 'too_many_devices' ? 'Remove a linked device before adding another.'
            : 'Refresh to check this request again.'
    const card = addCard(title, text)
    if (status.state === 'comparing') {
      addCode(card, status.code)
      addAction(card, 'link', 'Link device', prompt.prompt_id)
      addAction(card, 'decline', 'Not now', prompt.prompt_id)
    }
  }
  if (marmotDeviceLinkState.device_group_stalled) {
    addCard('Device group needs repair', 'MarmotApp could not recover this device group. This device must be repaired before it can link another device.')
  }
}

async function refreshDeviceLinkState() {
  // MarmotApp does not expose account overview/device-link state until its
  // interactive onboarding checkpoint is ready. Settings stays available while
  // onboarding is pending, so suppress its periodic refreshes rather than
  // repeatedly invoking APIs that the sidecar must reject.
  if (!marmotAccountRef || marmotOnboardingPending || (marmotOnboardingSnapshot && !marmotOnboardingSnapshot.ready)) return
  const accountRef = marmotAccountRef
  const session = connection
  if (!session?.operations) return
  const { linkState, accountState } = await session.operations.deviceLinkState()
  if (connection !== session) return
  if (marmotAccountRef !== accountRef) return
  marmotDeviceLinkState = linkState
  marmotDeviceState = accountState
  renderMarmotDeviceStatus()
  renderDeviceLinkState()
}

function useBlossomServers(session) {
  void session.blossomReady?.then(servers => {
    if (connection !== session) return
    session.blossomServers = servers
    photoFailures.clear()
    void refreshGroups()
  })
}

async function disconnectCurrentAccount() {
  groupWatchStop?.()
  groupWatchStop = null
  for (const stop of groupInstanceStops.values()) stop()
  groupInstanceStops.clear()
  liveConnection?.unsubscribe()
  connection?.inviteListener?.unsubscribe()
  liveConnection = null
  if (retentionRefreshTimeout) clearTimeout(retentionRefreshTimeout)
  retentionRefreshTimeout = null
  for (const timer of [groupRefreshTimer, inviteRefreshTimer, signerWatchTimer]) {
    if (timer) clearInterval(timer)
  }
  groupRefreshTimer = inviteRefreshTimer = signerWatchTimer = null
  connection = null
  exitMessageSelection(false)
  marmotAccountRef = null
  marmotAccountOperations = null
  marmotDeviceState = null
  marmotDeviceLinkState = null
  if (marmotDeviceLinkRefreshTimer) clearInterval(marmotDeviceLinkRefreshTimer)
  marmotDeviceLinkRefreshTimer = null
  marmotAccountError = null
  marmotOnboardingPending = false
  profiles.clear()
  photoFailures.clear()
  outbox.clear()
  unconfirmed = new Set()
  forgetDrafts()
  messageRows.clear()
  renderedChat = null
  clearMediaUrlCache()
  activeGroup = null
  groups = []
  pendingInvites = []
  pendingMarmotInvites = []
  renderInvites()
  updateComposerAvailability()
  $('conversationView').classList.add('hidden')
  mainView.classList.remove('hidden')
  await load()
}

async function checkActiveSigner() {
  if (!connection || connectionAttempt) return
  try {
    const currentPubkey = await ncc.nostr.getPublicKey()
    if (currentPubkey === connection.pubkey) return
    await disconnectCurrentAccount()
    message('Browser account changed. Loading its chats…')
    await connect()
  } catch (error) {
    message(`Could not refresh the browser account: ${error?.message || String(error)}`, true)
  }
}
window.addEventListener('focus', () => { void checkActiveSigner() })
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') void checkActiveSigner()
})

async function publishKeyPackage() {
  if (!connection) return
  const button = $('newChat')
  button.disabled = true
  try {
    message('Preparing your invitation setup…')
    const entry = await connection.operations.publishKeyPackage(connection.relays)
    message(entry.summary, entry.error, entry.warning)
  } catch (error) { message(error?.message || String(error), true) }
  finally { button.disabled = false }
}

async function renderMessages(group) {
  const session = connection
  if (!session) return
  const runtimePage = await session.operations.timelinePage(group, { limit: 200 })
  const timelineKey = `${session.pubkey}:${group.idStr.toLowerCase()}`
  const timelineState = marmotTimelineState.get(timelineKey) || { older: [], hasMoreBefore: false, loading: false }
  if (timelineState && runtimePage) {
    timelineState.latest = runtimePage.messages
    if (!timelineState.older.length) timelineState.hasMoreBefore = runtimePage.has_more_before
    marmotTimelineState.set(timelineKey, timelineState)
  }
  const seenTimelineIds = new Set()
  const runtimeRows = [...timelineState.older, ...runtimePage.messages].filter(row => {
      const id = row.message_id_hex
      if (seenTimelineIds.has(id)) return false
      seenTimelineIds.add(id)
      return true
    })
  const allHistory = runtimeRows
  // The chat or account may have changed while the history was loading.
  if (connection !== session || activeGroup?.idStr !== group.idStr) return
  const now = Math.floor(Date.now() / 1000)
  const history = retainTimelineRows(allHistory, now)
  if (retentionRefreshTimeout) clearTimeout(retentionRefreshTimeout)
  retentionRefreshTimeout = null
  const nextRetentionExpiry = nextTimelineExpiry(allHistory, now)
  const nextPollClose = nextPollClosingTime(allHistory, now)
  const nextExpiry = Math.min(nextRetentionExpiry, nextPollClose)
  if (Number.isFinite(nextExpiry)) {
    retentionRefreshTimeout = setTimeout(() => {
      if (activeGroup?.idStr === group.idStr) void showMessages()
    }, Math.min(2147483647, Math.max(100, (nextExpiry - now) * 1000 + 50)))
  }
  const visibleHistory = history.filter(rumor => rumor.kind === 9 || rumor.kind === 1068)
  const list = $('messageList')
  const chat = `${session.pubkey}:${group.idStr}`
  if (renderedChat !== chat) {
    if (messageSelectionMode) exitMessageSelection(false)
    renderedChat = chat
    messageRows.clear()
    followLatest = true
  }
  selectableMessages = new Map(history
    .filter(rumor => rumor.kind === 9 && !rumor.deleted && !rumor.invalidated)
    .map(rumor => [rumor.id, rumor]))
  for (const id of [...selectedMessageIds]) if (!selectableMessages.has(id)) selectedMessageIds.delete(id)
  updateMessageSelectionToolbar()
  const query = $('messageSearch').value.trim().toLowerCase()
  const matches = visibleHistory.filter(rumor => !query || rumor.content.toLowerCase().includes(query) || (rumor.tags || []).some(tag => tag[0] === 'option' && String(tag[2] || '').toLowerCase().includes(query)) || getMediaAttachments(rumor.tags || []).some(item => item.filename.toLowerCase().includes(query)))
  const sending = new Set(outbox.pending(group.idStr).map(entry => entry.rumorId).filter(Boolean))
  const orderedMatches = [...matches].reverse().filter(rumor => query || !sending.has(rumor.id))
  const items = []
  let previousDay = null
  for (let index = 0; index < orderedMatches.length; index += 1) {
    const rumor = orderedMatches[index]
    const previous = orderedMatches[index - 1]
    const day = new Date(rumor.created_at * 1000)
    const dayKey = localDayKey(day)
    if (dayKey !== previousDay) items.push(daySeparatorItem(day))
    const next = orderedMatches[index + 1]
    const sameSenderAsOlder = messagesShareSenderRun(previous, rumor)
    const sameSenderAsNewer = messagesShareSenderRun(rumor, next)
    const sender = transcriptSenderDecoration({
      isDirect: usesDirectTranscriptChrome(group),
      mine: rumor.pubkey.toLowerCase() === session.pubkey.toLowerCase(),
      sameSenderAsOlder,
      sameSenderAsNewer
    })
    items.push(messageItem(rumor, history, group, { ...sender, startsRun: !sameSenderAsOlder }))
    previousDay = dayKey
  }
  if (!query) items.push(...outbox.pending(group.idStr).map(pendingItem))
  if (!items.length) {
    const text = query ? 'No messages match this search.' : allHistory.length > history.length ? 'No messages remain under this group’s disappearing-message timer.' : 'No messages yet. Messages are end-to-end encrypted.'
    items.push({ key: 'empty', className: 'message-empty', parts: [{ name: 'text', signature: text, render: wrapper => {
      const empty = document.createElement('p')
      empty.className = 'field-hint'
      empty.textContent = text
      wrapper.append(empty)
    } }] })
  }
  messageRows.sync(items)
  if (followLatest) list.scrollTop = list.scrollHeight
  updateLatestMessagesButton()
}

function updateMessageSelectionToolbar() {
  const selected = selectedMessages()
  const selectedCount = selected.length
  const pendingIds = new Set(outbox.pending(activeGroup?.idStr || '').map(entry => entry.rumorId).filter(Boolean))
  const singleCommittedSelection = selectedCount === 1 && !pendingIds.has(selected[0]?.id)
  $('selectedMessageCount').textContent = `${selectedCount} selected`
  $('copySelectedMessages').disabled = selectedCount === 0 || selected.some(rumor => !visibleChatContent(rumor.content).trim())
  const canForward = selectedCount > 0 && selected.every(rumor => forwardableMessage(rumor))
  $('forwardSelectedMessages').classList.toggle('hidden', !canForward)
  $('forwardSelectedMessages').disabled = !canForward
  $('infoSelectedMessage').classList.toggle('hidden', !singleCommittedSelection)
  $('infoSelectedMessage').disabled = !singleCommittedSelection
  const canSaveAttachments = selectedCount > 0 && selected.every(rumor => !pendingIds.has(rumor.id) &&
    getMediaAttachmentOutcomes(rumor.tags || []).some(outcome => outcome.kind === 'accepted'))
  $('saveSelectedAttachments').classList.toggle('hidden', !canSaveAttachments)
  $('saveSelectedAttachments').disabled = !canSaveAttachments
  $('replyToSelectedMessage').classList.toggle('hidden', !singleCommittedSelection)
  $('replyToSelectedMessage').disabled = !singleCommittedSelection
  $('messageSelectionToolbar').classList.toggle('hidden', !messageSelectionMode)
  $('conversationHeader').classList.toggle('hidden', messageSelectionMode)
  updateLatestMessagesButton()
}

function selectedMessages() {
  return [...selectableMessages.values()].filter(rumor => selectedMessageIds.has(rumor.id))
}

function forwardableMessage(rumor) {
  if (rumor?.kind !== 9 || rumor.sticker) return null
  const tags = rumor.tags || []
  if (tags.some(tag => ['_media_pending', 'view_once', 'view-once'].includes(tag[0]) || ['view_once', 'view-once'].includes(tag[1]))) return null
  const outcomes = getMediaAttachmentOutcomes(tags)
  if (outcomes.some(outcome => outcome.kind !== 'accepted')) return null
  const attachments = outcomes.filter(outcome => outcome.kind === 'accepted')
  const pendingIds = new Set(outbox.pending(activeGroup?.idStr || '').map(entry => entry.rumorId).filter(Boolean))
  if (attachments.length && pendingIds.has(rumor.id)) return null
  const expiry = Number(rumor.retention_expires_at)
  if (attachments.length && Number.isFinite(expiry) && expiry > 0 && expiry <= Math.floor(Date.now() / 1000)) return null
  const text = visibleChatContent(rumor.content).trim()
  if (attachments.length && attachments.length <= 10) return { kind: 'media', rumor, text, attachments }
  if (!attachments.length && text) return { kind: 'text', rumor, text, attachments: [] }
  return null
}

function enterMessageSelection() {
  if (!activeGroup) return
  closeComposerMenu()
  $('messageSearch').value = ''
  $('chatSearch').classList.add('hidden')
  $('openMessageSearch').setAttribute('aria-expanded', 'false')
  selectedMessageIds.clear()
  messageSelectionMode = true
  updateMessageSelectionToolbar()
  $('exitMessageSelection').focus()
  void showMessages()
}

function exitMessageSelection(refresh = true) {
  messageSelectionMode = false
  selectedMessageIds.clear()
  selectableMessages = new Map()
  for (const row of $('messageList').querySelectorAll('[aria-selected]')) row.removeAttribute('aria-selected')
  for (const row of $('messageList').querySelectorAll('.message-selected')) row.classList.remove('message-selected')
  updateMessageSelectionToolbar()
  if (connection && !$('conversationView').classList.contains('hidden')) $('plusButton').focus()
  if (refresh && activeGroup) void showMessages()
}

async function copySelectedMessages() {
  const messages = selectedMessages()
  if (!messages.length) return
  const contents = messages.map(rumor => visibleChatContent(rumor.content).trim())
  if (contents.some(content => !content)) {
    message('One or more selected messages have no copyable text.', true)
    return
  }
  const text = contents.join('\n\n')
  try {
    await navigator.clipboard.writeText(text)
    exitMessageSelection()
    message(messages.length === 1 ? 'Message copied.' : `${messages.length} messages copied.`)
  } catch (error) {
    message(error?.message || 'Could not copy the selected messages.', true)
  }
}

async function saveSelectedAttachments() {
  const session = connection
  const group = activeGroup
  const messages = selectedMessages()
  const button = $('saveSelectedAttachments')
  if (!session || !group || !messages.length) return
  button.disabled = true
  button.textContent = 'Saving…'
  let saved = 0
  let failed = 0
  let stale = false
  try {
    for (const rumor of messages) {
      if (connection !== session || activeGroup !== group) { stale = true; break }
      const outcomes = getMediaAttachmentOutcomes(rumor.tags || [])
      const accepted = outcomes.filter(outcome => outcome.kind === 'accepted')
      try {
        const results = await session.operations.downloadAttachments(group, rumor, accepted)
        for (const result of results) {
          if (stale || connection !== session || activeGroup !== group) {
            stale = true
            result.data?.fill?.(0)
            continue
          }
          if (result.status !== 'ready') { result.data?.fill?.(0); failed += 1; continue }
          const data = result.data
          let url = null
          try {
            const blob = new Blob([data], { type: result.attachment.mediaType })
            url = URL.createObjectURL(blob)
            const anchor = document.createElement('a')
            anchor.href = url
            anchor.download = String(result.attachment.filename || 'attachment').replace(/[\\/\0]/g, '_')
            anchor.hidden = true
            document.body.append(anchor)
            anchor.click()
            anchor.remove()
            setTimeout(() => URL.revokeObjectURL(url), 60_000)
            saved += 1
          } catch {
            failed += 1
            if (url) URL.revokeObjectURL(url)
          } finally {
            data.fill(0)
          }
        }
      } catch {
        failed += Math.max(1, accepted.length)
      }
      if (stale) break
    }
  } finally {
    button.textContent = 'Save'
    button.disabled = false
  }
  if (stale || connection !== session || activeGroup !== group) return
  if (saved > 0 && failed === 0) {
    exitMessageSelection()
    message(saved === 1 ? 'Attachment saved.' : `${saved} attachments saved.`)
  } else if (saved > 0) message(`${saved} attachments saved; ${failed} could not be downloaded.`, true)
  else if (failed > 0) message('Could not save the selected attachments.', true)
}

function replyToSelectedMessage() {
  if (selectedMessageIds.size !== 1) return
  const id = selectedMessageIds.values().next().value
  const rumor = selectableMessages.get(id)
  if (!rumor) return
  exitMessageSelection(false)
  selectReplyTarget(rumor)
  void showMessages()
}

function showSelectedMessageInfo() {
  const rumor = selectedMessages()[0]
  if (!rumor || selectedMessages().length !== 1) return
  $('selectedMessageInfoText').textContent = visibleChatContent(rumor.content).trim() || 'No text content'
  $('selectedMessageInfoSender').textContent = rumor.pubkey === connection?.pubkey ? 'You' : formatPubkey(rumor.pubkey)
  $('selectedMessageInfoTimeLabel').textContent = rumor.pubkey === connection?.pubkey ? 'Sent' : 'Received'
  $('selectedMessageInfoTime').textContent = new Date(rumor.created_at * 1000).toLocaleString()
  $('selectedMessageInfoId').textContent = rumor.id
  const expiry = Number(rumor.retention_expires_at)
  $('selectedMessageInfoExpiryRow').classList.toggle('hidden', !Number.isFinite(expiry) || expiry <= 0)
  if (Number.isFinite(expiry) && expiry > 0) $('selectedMessageInfoExpiry').textContent = new Date(expiry * 1000).toLocaleString()
  openModal('selectedMessageInfoDialog')
}

async function copySelectedMessageId() {
  const id = $('selectedMessageInfoId').textContent
  if (!id) return
  try {
    await navigator.clipboard.writeText(id)
    message('Message ID copied.')
  } catch (error) { message(error?.message || 'Could not copy the message ID.', true) }
}

function openForwardSelectedMessages() {
  const selected = selectedMessages()
  const messages = selected.map(forwardableMessage)
  if (!selected.length || messages.some(item => !item)) return
  const sourceSession = connection
  const sourceGroup = activeGroup
  const targets = groups.filter(group => group.idStr !== sourceGroup?.idStr && !group.archived)
  forwardSelectionSnapshot = { session: sourceSession, group: sourceGroup, messages, outcomes: [] }
  const list = $('forwardTargetList')
  list.replaceChildren()
  $('forwardTargetSearch').value = ''
  $('forwardTargetEmpty').classList.toggle('hidden', Boolean(targets.length))
  $('forwardTargetEmpty').textContent = targets.length ? '' : 'No other chats are available.'
  if (!targets.length) {
    $('confirmForwardSelectedMessages').disabled = true
  } else {
    $('confirmForwardSelectedMessages').disabled = false
    for (const target of targets) {
      const label = document.createElement('label')
      label.className = 'forward-target-choice'
      const checkbox = document.createElement('input')
      checkbox.type = 'checkbox'
      checkbox.value = target.idStr
      const name = document.createElement('span')
      name.textContent = target.name || 'Encrypted group'
      label.dataset.searchText = String(target.name || 'Encrypted group').toLocaleLowerCase()
      label.append(checkbox, name)
      list.append(label)
    }
  }
  $('confirmForwardSelectedMessages').dataset.sourceGroupId = sourceGroup?.idStr || ''
  $('forwardSelectedMessagesStatus').textContent = ''
  $('confirmForwardSelectedMessages').textContent = 'Forward'
  openConversationSubview('forwardSelectedMessagesView', 'forwardSelectedMessages')
  $('forwardTargetSearch').focus()
}

function filterForwardTargets(query = '') {
  const term = query.trim().toLocaleLowerCase()
  let visible = 0
  for (const row of $('forwardTargetList').querySelectorAll('.forward-target-choice')) {
    const matches = !term || row.dataset.searchText.includes(term)
    row.classList.toggle('hidden', !matches)
    if (matches) visible += 1
  }
  const hasTargets = $('forwardTargetList').querySelector('.forward-target-choice') !== null
  $('forwardTargetEmpty').classList.toggle('hidden', visible > 0)
  if (!visible) $('forwardTargetEmpty').textContent = hasTargets ? 'No chats match this search.' : 'No other chats are available.'
}

let forwardSelectionSnapshot = null
let forwardSelectionSending = false
async function sendForwardedMessages() {
  const snapshot = forwardSelectionSnapshot
  const selectedTargets = [...$('forwardTargetList').querySelectorAll('input:checked')].map(input => groups.find(group => group.idStr === input.value)).filter(Boolean)
  if (!snapshot || !selectedTargets.length) return
  const button = $('confirmForwardSelectedMessages')
  button.disabled = true
  button.textContent = 'Forwarding…'
  forwardSelectionSending = true
  $('cancelForwardSelectedMessages').disabled = true
  let outcomes = []
  let keepOpen = false
  try {
    if (connection !== snapshot.session || activeGroup !== snapshot.group) throw new Error('The account or source chat changed.')
    outcomes = await snapshot.session.operations.forwardMessages(
      snapshot.group,
      selectedTargets,
      snapshot.messages,
      () => connection === snapshot.session && activeGroup === snapshot.group,
      snapshot.outcomes || []
    )
    snapshot.outcomes = outcomes
    keepOpen = connection === snapshot.session && activeGroup === snapshot.group && outcomes.some(outcome => !outcome.complete)
  } catch (error) {
    outcomes = selectedTargets.map(target => {
      const previous = snapshot.outcomes?.find(item => String(item.groupId).toLowerCase() === String(target.idStr).toLowerCase())
      const saved = Number.isSafeInteger(previous?.saved) ? previous.saved : 0
      return { groupId: target.idStr, saved, complete: saved === snapshot.messages.length, error: error?.message || String(error) }
    })
    snapshot.outcomes = outcomes
    keepOpen = connection === snapshot.session && activeGroup === snapshot.group
  } finally {
    forwardSelectionSending = false
    $('cancelForwardSelectedMessages').disabled = false
    button.disabled = false
    button.disabled = !$('forwardTargetList').querySelector('input:checked')
    if (keepOpen) {
      button.textContent = 'Retry failed'
      $('forwardSelectedMessagesStatus').textContent = outcomes.map(outcome => {
        const target = groups.find(group => group.idStr === outcome.groupId)
        return `${target?.name || 'Chat'}: ${outcome.complete ? 'complete' : `${outcome.saved} saved; ${outcome.error || 'incomplete'}`}`
      }).join(' · ')
    } else {
      button.textContent = 'Forward'
      closeConversationSubview()
      forwardSelectionSnapshot = null
      $('forwardSelectedMessagesStatus').textContent = ''
    }
  }
  if (connection !== snapshot.session || activeGroup !== snapshot.group) return
  const submittedMessages = outcomes.reduce((total, outcome) => total + outcome.saved, 0)
  const completed = outcomes.filter(outcome => outcome.complete)
  if (submittedMessages) {
    try {
      await refreshGroups()
      if (connection === snapshot.session && activeGroup === snapshot.group) await showMessages()
    } catch (error) { console.warn('[white-noise] forwarded messages saved but the chat list could not refresh', error?.message || error) }
  }
  if (completed.length === selectedTargets.length) {
    exitMessageSelection()
    message(`${submittedMessages} forwarded message${submittedMessages === 1 ? '' : 's'} saved to ${completed.length} chat${completed.length === 1 ? '' : 's'}.`)
  } else if (keepOpen) {
    message('Some destinations did not finish. Retry failed chats here; completed chats will not receive duplicates.', true)
  } else {
    const failures = outcomes.filter(outcome => !outcome.complete).map(outcome => {
      const target = groups.find(group => group.idStr === outcome.groupId)
      return `${target?.name || 'Chat'}: ${outcome.error || 'Forwarding was incomplete.'}`
    })
    message(submittedMessages
      ? `${submittedMessages} forwarded message${submittedMessages === 1 ? '' : 's'} saved; ${failures.join(' ')}`
      : failures.join(' ') || 'Forwarding did not complete.', true)
  }
}

async function loadOlderTimeline(group) {
  const session = connection
  if (!session) return
  const key = `${session.pubkey}:${group.idStr.toLowerCase()}`
  const state = marmotTimelineState.get(key)
  if (!state?.hasMoreBefore || state.loading) return
  const oldest = state.older[0] || state.latest?.[0]
  if (!oldest) return
  const before = oldest.timeline_at
  const beforeId = oldest.message_id_hex
  state.loading = true
  const list = $('messageList')
  const oldHeight = list.scrollHeight
  const oldTop = list.scrollTop
  try {
    const page = await session.operations.timelinePage(group, {
      limit: 200,
      before,
      before_message_id: beforeId
    })
    if (connection !== session || activeGroup?.idStr !== group.idStr) {
      state.loading = false
      return
    }
    state.older = [...page.messages, ...state.older]
    state.hasMoreBefore = page.has_more_before
    state.loading = false
    await renderMessages(group)
    list.scrollTop = oldTop + list.scrollHeight - oldHeight
  } catch (error) {
    state.loading = false
    message(error?.message || String(error), true)
  }
}

async function showSharedMedia(group) {
  if (!connection) return
  const accountRef = connection.pubkey
  const list = $('sharedMediaList')
  list.replaceChildren()
  sharedMediaViewState = { accountRef, groupId: group.idStr, group, operations: connection.operations, category: 'Image', pages: new Map(), loading: false }
  $('sharedMediaTitle').textContent = `Shared media · ${group.name || 'Group'}`
  for (const tab of $('sharedMediaFilters').querySelectorAll('[data-media-filter]')) {
    const selected = tab.dataset.mediaFilter === 'Image'
    tab.setAttribute('aria-selected', String(selected))
    tab.tabIndex = selected ? 0 : -1
  }
  openConversationSubview('sharedMediaView')
  await loadSharedMediaPage(true)
}

async function loadSharedMediaPage(reset = false) {
  const state = sharedMediaViewState
  if (!state || state.loading) return
  const category = state.category
  const pageState = state.pages.get(category) || { items: [], cursor: null, hasMore: true }
  if (!reset && !pageState.hasMore) return
  state.loading = true
  const list = $('sharedMediaList')
  const loadMore = $('loadMoreSharedMedia')
  loadMore.disabled = true
  loadMore.classList.remove('hidden')
  loadMore.textContent = 'Loading…'
  if (reset) {
    pageState.items = []
    pageState.cursor = null
    pageState.hasMore = true
    list.replaceChildren()
  }
  const status = document.createElement('p')
  status.className = 'field-hint'
  status.textContent = 'Loading…'
  if (reset) list.append(status)
  try {
    const page = await state.operations.sharedMediaPage(state.group, {
      limit: 50,
      before: pageState.cursor?.timeline_at,
      before_message_id: pageState.cursor?.message_id_hex
    }, category)
    if (sharedMediaViewState !== state || connection?.pubkey !== state.accountRef) return
    const seen = new Set(pageState.items.map(item => `${item.rumor.id}:${item.index}`))
    for (const item of page.items) {
      const key = `${item.rumor.id}:${item.index}`
      if (!seen.has(key)) pageState.items.push(item)
      seen.add(key)
    }
    pageState.cursor = page.cursor || pageState.cursor
    pageState.hasMore = page.hasMoreBefore
    state.pages.set(category, pageState)
    if (state.category === category) renderSharedMediaItems(pageState.items)
  } catch (error) {
    if (sharedMediaViewState === state) {
      list.replaceChildren()
      const failure = document.createElement('p')
      failure.className = 'field-hint'
      failure.textContent = error?.message || String(error)
      list.append(failure)
    }
  } finally {
    state.loading = false
    loadMore.disabled = false
    const visiblePage = state.pages.get(state.category)
    loadMore.classList.toggle('hidden', !visiblePage?.hasMore)
    loadMore.textContent = 'Load more'
    if (sharedMediaViewState === state && state.category !== category && !visiblePage) void loadSharedMediaPage(true)
  }
}

function renderSharedMediaItems(items) {
  const list = $('sharedMediaList')
  list.replaceChildren()
  const category = sharedMediaViewState?.category
  if (!items.length) {
    const empty = document.createElement('p')
    empty.className = 'field-hint'
    empty.textContent = 'No shared items in this category.'
    list.append(empty)
    return
  }
  if (category === 'Image' || category === 'Video') {
    for (const section of sharedMediaMonthSections(items)) {
      const heading = document.createElement('h3')
      heading.textContent = section.label
      list.append(heading)
      const grid = document.createElement('div')
      grid.className = 'shared-media-grid'
      for (const item of section.items) grid.append(createSharedMediaButton(item, true))
      list.append(grid)
    }
  } else {
    for (const section of sharedMediaMonthSections(items)) {
      const heading = document.createElement('h3')
      heading.textContent = section.label
      list.append(heading)
      for (const item of section.items) list.append(createSharedMediaButton(item, category === 'Audio'))
    }
  }
  const label = document.createElement('p')
  label.className = 'field-hint'
  label.textContent = `${items.length} loaded`
  list.append(label)
}

function sharedMediaMonthSections(items) {
  const sections = new Map()
  for (const item of items) {
    const date = new Date(item.rumor.created_at * 1000)
    const key = `${date.getFullYear()}-${date.getMonth()}`
    if (!sections.has(key)) sections.set(key, { label: date.toLocaleDateString(undefined, { month: 'long', year: 'numeric' }), items: [] })
    sections.get(key).items.push(item)
  }
  return [...sections.values()]
}

function createSharedMediaButton(item, visual) {
  const card = document.createElement('article')
  card.className = 'shared-media-item'
  const previewSlot = document.createElement('div')
  previewSlot.className = 'shared-media-preview-slot'
  card.append(previewSlot)
  const title = document.createElement('strong')
  title.textContent = item.label
  const detail = document.createElement('small')
  detail.textContent = `${new Date(item.rumor.created_at * 1000).toLocaleString()} · ${formatPubkey(item.rumor.pubkey)}`
  const openButton = document.createElement('button')
  openButton.type = 'button'
  openButton.className = 'shared-media-open'
  openButton.title = 'Show in conversation'
  openButton.append(title, detail)
  card.append(openButton)
  const cacheKey = () => `${connection.pubkey}:${sharedMediaViewState.groupId}:${item.rumor.id}:${item.index}:${item.attachment?.url || ''}`
  const installPreview = url => {
    previewSlot.replaceChildren()
    const preview = item.mime.startsWith('video/') ? document.createElement('video')
      : item.mime.startsWith('audio/') ? document.createElement('audio') : document.createElement('img')
    preview.src = url
    preview.className = 'shared-media-preview'
    if (preview instanceof HTMLVideoElement || preview instanceof HTMLAudioElement) {
      preview.controls = true
      preview.preload = 'metadata'
    } else {
      preview.alt = item.label
      preview.loading = 'lazy'
    }
    previewSlot.append(preview)
    item.previewLoaded = true
  }
  if (visual && item.attachment) {
    const cached = cachedMedia(cacheKey())
    if (cached) installPreview(cached.url)
    else {
      const previewButton = document.createElement('button')
      previewButton.type = 'button'
      previewButton.className = 'shared-media-preview-action'
      previewButton.setAttribute('aria-label', `Preview ${item.label}`)
      previewButton.textContent = item.mime.startsWith('video/') ? '▶' : '▧'
      previewSlot.append(previewButton)
      previewButton.addEventListener('click', () => void loadPreview())
    }
  }
  async function loadPreview() {
    const state = sharedMediaViewState
    if (!state || !item.attachment || item.previewLoading) return
    const session = connection
    if (!session) return
    const account = session.pubkey
    const key = `${account}:${state.groupId}:${item.rumor.id}:${item.index}:${item.attachment.url || ''}`
    item.previewLoading = true
    try {
      const data = await state.operations.downloadAttachment(state.group, item.rumor, item.index)
      if (connection !== session) {
        data.fill(0)
        return
      }
      let url
      try {
        url = rememberMediaUrl(key, item.attachment, data)
      } finally {
        data.fill(0)
      }
      if (url && card.isConnected && connection === session && sharedMediaViewState === state) installPreview(url)
    } catch (error) {
      message(error?.message || String(error), true)
    } finally {
      item.previewLoading = false
    }
  }
  openButton.addEventListener('click', async () => {
    const state = sharedMediaViewState
    if (!state) return
    closeConversationSubview()
    $('messageSearch').value = ''
    await showMessages()
    let target = [...$('messageList').children].find(node => node.dataset.key === item.rumor.id)
    const timelineKey = `${connection.pubkey}:${state.groupId.toLowerCase()}`
    while (!target) {
      const timeline = marmotTimelineState.get(timelineKey)
      if (!timeline?.hasMoreBefore || timeline.loading) break
      const oldest = timeline.older[0] || timeline.latest?.[0]
      const oldestAt = oldest?.timeline_at
      if (!oldest || oldestAt < item.rumor.created_at) break
      await loadOlderTimeline(state.group)
      target = [...$('messageList').children].find(node => node.dataset.key === item.rumor.id)
    }
    if (target) {
      target.scrollIntoView({ block: 'center', behavior: scrollBehaviorForMotionPreference() })
      target.classList.add('shared-media-highlight')
      setTimeout(() => target.classList.remove('shared-media-highlight'), 1400)
    } else message('That message is outside the loaded history. Load older messages and try again.', true)
  })
  return card
}

function chatListTimestamp(date) {
  const today = new Date()
  const calendarDay = value => Date.UTC(value.getFullYear(), value.getMonth(), value.getDate())
  const daysAgo = Math.floor((calendarDay(today) - calendarDay(date)) / 86_400_000)
  if (daysAgo <= 0) return date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
  if (daysAgo === 1) return 'Yesterday'
  if (daysAgo < 7) return date.toLocaleDateString(undefined, { weekday: 'short' })
  return date.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    ...(date.getFullYear() !== today.getFullYear() ? { year: 'numeric' } : {})
  })
}

function daySeparatorItem(date) {
  const today = new Date()
  const yesterday = new Date(today)
  yesterday.setDate(yesterday.getDate() - 1)
  let label
  if (localDayKey(date) === localDayKey(today)) label = 'Today'
  else if (localDayKey(date) === localDayKey(yesterday)) label = 'Yesterday'
  else {
    const differentYear = date.getFullYear() !== today.getFullYear()
    label = date.toLocaleDateString(undefined, {
      weekday: 'short', month: 'short', day: 'numeric',
      ...(differentYear ? { year: 'numeric' } : {})
    })
  }
  return {
    key: `day:${localDayKey(date)}`,
    className: 'message-day-separator',
    parts: [{ name: 'label', signature: label, render: wrapper => {
      const separator = document.createElement('div')
      separator.setAttribute('role', 'separator')
      separator.textContent = label
      wrapper.append(separator)
    } }]
  }
}

function authorPart(pubkey, { showName = true, showAvatar = true } = {}) {
  const profile = knownProfile(pubkey)
  const name = pubkey === connection.pubkey ? (profile?.name || 'You') : (profile?.name || formatPubkey(pubkey))
  return { name: 'author', signature: `${showName}|${showAvatar}|${name}|${profile?.pictureDataUrl?.length || 0}`, render: wrapper => {
    const header = document.createElement('div')
    header.className = 'message-author'
    if (showAvatar) {
      const avatar = document.createElement('span')
      avatar.className = 'chat-avatar message-avatar'
      setAvatar(avatar, profile, name.slice(0, 1).toUpperCase() || '•')
      header.append(avatar)
    }
    if (showName) {
      const author = document.createElement('strong')
      author.textContent = name
      header.append(author)
    }
    wrapper.append(header)
  } }
}

function timePart(createdAt) {
  return { name: 'time', signature: String(createdAt), render: wrapper => {
    const timestamp = document.createElement('time')
    timestamp.textContent = new Date(createdAt * 1000).toLocaleString()
    wrapper.append(timestamp)
  } }
}

function messageItem(rumor, history, group, { startsRun = true, showName = false, showAvatar = false } = {}) {
  const parts = showName || showAvatar ? [authorPart(rumor.pubkey, { showName, showAvatar })] : []
  if (messageSelectionMode && rumor.kind === 9 && !rumor.deleted && !rumor.invalidated) {
    parts.unshift({ name: 'selection', signature: 'selectable', render: (wrapper, row) => {
      const label = document.createElement('label')
      label.className = 'message-selection-control'
      const checkbox = document.createElement('input')
      checkbox.type = 'checkbox'
      checkbox.checked = selectedMessageIds.has(rumor.id)
      checkbox.setAttribute('aria-label', `Select message from ${formatPubkey(rumor.pubkey)}`)
      row.setAttribute('aria-selected', String(checkbox.checked))
      checkbox.addEventListener('change', () => {
        if (checkbox.checked) selectedMessageIds.add(rumor.id)
        else selectedMessageIds.delete(rumor.id)
        row.classList.toggle('message-selected', checkbox.checked)
        row.setAttribute('aria-selected', String(checkbox.checked))
        updateMessageSelectionToolbar()
      })
      label.append(checkbox)
      wrapper.append(label)
    } })
  }
  if (rumor.kind === 1068) {
    const pollView = projectPollView(rumor, history, connection.pubkey)
    parts.push({ name: 'poll', signature: pollView.signature, render: wrapper => renderPoll(wrapper, rumor, group, pollView) })
  } else {
    const replyTag = (rumor.tags || []).find(tag => tag[0] === 'q')
    if (replyTag) {
      const found = history.some(item => item.id === replyTag[1])
      parts.push({ name: 'quote', signature: String(found), render: wrapper => renderReplyContext(wrapper, rumor, history) })
    }
    parts.push({ name: 'content', signature: '', render: wrapper => {
      if (rumor.deleted) {
        const deleted = document.createElement('p')
        deleted.className = 'message-state'
        deleted.textContent = 'Message deleted'
        wrapper.append(deleted)
        return
      }
      if (rumor.invalidated) {
        const invalidated = document.createElement('p')
        invalidated.className = 'message-state'
        invalidated.textContent = 'This message did not reach the group.'
        wrapper.append(invalidated)
        return
      }
      if (renderContactCard(wrapper, rumor)) return
      const content = document.createElement('p')
      content.textContent = visibleChatContent(rumor.content)
      wrapper.append(content)
    } })
  }
  parts.push(timePart(rumor.created_at))
  if (unconfirmed.has(rumor.id)) {
    parts.push({ name: 'delivery', signature: '', render: wrapper => {
      const status = document.createElement('small')
      status.className = 'pending-status delivery-unconfirmed'
      status.textContent = 'Not confirmed by any relay. It may not have been delivered.'
      wrapper.append(status)
    } })
  }
  if (rumor.kind === 9 && !rumor.deleted && !rumor.invalidated) {
    parts.push({ name: 'reply', signature: '', render: wrapper => {
      const reply = document.createElement('button')
      reply.type = 'button'
      reply.className = 'message-action'
      reply.textContent = 'Reply'
      reply.addEventListener('click', () => selectReplyTarget(rumor))
      wrapper.append(reply)
    } })
  }
  if (!rumor.deleted && !rumor.invalidated && getMediaAttachmentOutcomes(rumor.tags || []).length) {
    // Never rebuilt, so a download or a playing video is not interrupted.
    parts.push({ name: 'media', signature: '', render: (wrapper, row) => renderAttachments(wrapper, row, rumor, group) })
  }
  if (!rumor.deleted && !rumor.invalidated) {
    const reactions = reactionSummaryFor(rumor, history, group)
    parts.push({ name: 'reactions', signature: JSON.stringify(reactions), render: wrapper => renderReactions(wrapper, rumor, history, group) })
  }
  return {
    key: rumor.id,
    className: `message-bubble ${rumor.pubkey === connection.pubkey ? 'own-message' : 'received-message'}${startsRun ? '' : ' message-grouped'}${selectedMessageIds.has(rumor.id) ? ' message-selected' : ''}`,
    parts
  }
}

function reactionSummaryFor(target, history, group) {
  return connection.operations.summarizeReactions(group, target, history)
}

function pendingItem(entry) {
  const failed = entry.status === 'failed'
  return { key: entry.key, className: `message-bubble own-message pending-message${failed ? ' failed' : ''}`, parts: [
    { name: 'content', signature: '', render: wrapper => {
      const content = document.createElement('p')
      content.textContent = entry.text || entry.attachments.map(file => file.name).join(', ')
      wrapper.append(content)
    } },
    { name: 'status', signature: entry.status, render: wrapper => {
      const status = document.createElement('small')
      status.className = 'pending-status'
      status.setAttribute('role', 'status')
      status.textContent = failed ? `Not sent. ${entry.error}` : 'Sending…'
      wrapper.append(status)
      if (!failed) return
      const edit = document.createElement('button')
      edit.type = 'button'
      edit.className = 'message-action'
      edit.textContent = 'Move to message box'
      edit.addEventListener('click', () => {
        if (hasDraft(readComposer())) { message('Send or clear what is in the message box first.', true); return }
        outbox.discard(entry.key)
        drafts.set(entry.chatId, { text: entry.text, reply: entry.reply, attachments: [...entry.attachments] })
        showDraft(entry.chatId)
        void showMessages()
      })
      const discard = document.createElement('button')
      discard.type = 'button'
      discard.className = 'message-action'
      discard.textContent = 'Discard'
      discard.addEventListener('click', () => { outbox.discard(entry.key); void showMessages() })
      wrapper.append(edit, discard)
    } }
  ] }
}

function renderAttachments(area, row, rumor, group) {
  const attachmentOutcomes = getMediaAttachmentOutcomes(rumor.tags || [])
  const acceptedOutcomes = attachmentOutcomes.filter(outcome => outcome.kind === 'accepted')
  const attachments = acceptedOutcomes.map(outcome => outcome.attachment)
  const rejectedAttachments = attachmentOutcomes.filter(outcome => outcome.kind === 'rejected')
  if (rejectedAttachments.length) {
    const reasons = {
      invalid_structure: 'incomplete attachment data',
      unsupported_format: 'unsupported attachment format',
      missing_field: 'missing attachment details',
      duplicate_field: 'duplicate attachment details',
      malformed_field: 'invalid attachment data'
    }
    const warning = document.createElement('p')
    warning.className = 'attachment-warning'
    warning.setAttribute('role', 'status')
    warning.textContent = rejectedAttachments.map(outcome => `Attachment ${outcome.attachmentIndex + 1}: ${reasons[outcome.rejection.kind] || 'could not be read'}.`).join(' ')
    area.append(warning)
  }
  if (attachments.length) {
    const mediaKeys = attachments.map((attachment, index) => `${connection.pubkey}:${group.idStr}:${rumor.id}:${index}:${attachment.url}`)
    const ready = mediaKeys.map(cachedMedia)
    const mediaContent = document.createElement('div')
    mediaContent.className = 'attachment-content'
    for (const entry of ready) if (entry) appendMediaPreview(mediaContent, entry)
    area.append(mediaContent)
    const open = document.createElement('button')
    open.type = 'button'
    open.className = 'attachment-download secondary'
    open.textContent = ready.every(Boolean) ? 'Reload attachments' : `Load ${attachments.length === 1 ? attachments[0].filename : `${attachments.length} attachments`}`
    open.addEventListener('click', async () => {
      open.disabled = true
      open.textContent = 'Downloading and decrypting…'
      try {
        const results = await connection.operations.downloadAttachments(group, rumor, acceptedOutcomes)
        mediaContent.replaceChildren()
        for (const [index, result] of results.entries()) {
          if (result.status !== 'ready') continue
          const url = rememberMediaUrl(mediaKeys[index], result.attachment, result.data)
          if (url) appendMediaPreview(mediaContent, { url, attachment: result.attachment })
        }
        if (results.some(result => result.status === 'unavailable')) message('Some attachments could not be downloaded or decrypted.', true)
        open.disabled = false
        open.textContent = 'Reload attachments'
      } catch (error) {
        open.disabled = false
        open.textContent = 'Retry download'
        message(error?.message || String(error), true)
      }
    })
    area.append(open)
    if (attachments.some(attachment => attachment.mediaType.startsWith('image/') || attachment.mediaType.startsWith('video/')) && !ready.every(Boolean)) {
      const observer = new IntersectionObserver(entries => {
        if (!entries.some(entry => entry.isIntersecting)) return
        observer.disconnect()
        if (!open.disabled && open.textContent.startsWith('Load ')) open.click()
      }, { root: $('messageList'), rootMargin: '250px 0px' })
      observer.observe(row)
    }
  }
}

function renderReactions(row, target, history, group) {
  const reactions = reactionSummaryFor(target, history, group)
  const area = document.createElement('div')
  area.className = 'message-reactions'
  if (reactions.length) {
    const summary = document.createElement('div')
    summary.className = 'reaction-summary'
    for (const reaction of reactions) {
      const chip = document.createElement('button')
      chip.type = 'button'
      chip.className = `reaction-chip${reaction.reacted ? ' reacted' : ''}`
      chip.textContent = `${reaction.emoji} ${reaction.count}`
      chip.title = `View ${reaction.count} ${reactionLabel(reaction.emoji)} reactions`
      chip.setAttribute('aria-label', `${reactionLabel(reaction.emoji)}, ${reaction.count}${reaction.reacted ? ', including you' : ''}; view reactors`)
      chip.addEventListener('click', () => showReactionDetails(target, group, history, reactions, reaction.emoji))
      summary.append(chip)
    }
    area.append(summary)
  }

  const controls = document.createElement('div')
  controls.className = 'reaction-controls'
  const open = document.createElement('button')
  open.type = 'button'
  open.className = 'message-action reaction-open'
  open.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="10" cy="12" r="8"/><path d="M7 14s1.1 2 3 2 3-2 3-2M7.5 9.5h.01M12.5 9.5h.01M19 3.5v6M16 6.5h6"/></svg>'
  open.setAttribute('aria-label', 'Add reaction')
  open.title = 'Add reaction'
  open.setAttribute('aria-expanded', 'false')
  const picker = document.createElement('div')
  picker.className = 'reaction-picker hidden'
  picker.setAttribute('aria-label', 'Choose a reaction')
  const ownReactions = new Set(reactions.filter(reaction => reaction.reacted).map(reaction => reaction.emoji))
  for (const emoji of QUICK_REACTIONS) {
    const choice = document.createElement('button')
    choice.type = 'button'
    choice.className = 'reaction-choice'
    choice.textContent = emoji
    const removing = ownReactions.has(emoji)
    choice.title = removing ? `Remove your ${reactionLabel(emoji)} reaction` : `React with ${reactionLabel(emoji)}`
    choice.setAttribute('aria-label', choice.title)
    choice.setAttribute('aria-pressed', String(removing))
    choice.addEventListener('click', () => sendReaction(target, emoji, group, choice))
    picker.append(choice)
  }
  open.addEventListener('click', () => {
    const expanded = open.getAttribute('aria-expanded') === 'true'
    open.setAttribute('aria-expanded', String(!expanded))
    picker.classList.toggle('hidden', expanded)
  })
  controls.append(open, picker)
  area.append(controls)
  row.append(area)
}

function showReactionDetails(target, group, history, reactions, selectedEmoji) {
  reactionDetailsState = { target, group, history, reactions, selectedEmoji }
  renderReactionDetails()
  openModal('reactionDetailsDialog')
}

function renderReactionDetails() {
  const state = reactionDetailsState
  if (!state) return
  const filters = $('reactionDetailFilters')
  filters.replaceChildren()
  for (const reaction of state.reactions) {
    const filter = document.createElement('button')
    filter.type = 'button'
    filter.className = 'reaction-detail-filter'
    filter.textContent = `${reaction.emoji} ${reaction.count}`
    filter.setAttribute('aria-pressed', String(reaction.emoji === state.selectedEmoji))
    filter.addEventListener('click', () => {
      state.selectedEmoji = reaction.emoji
      for (const candidate of filters.querySelectorAll('.reaction-detail-filter')) {
        candidate.setAttribute('aria-pressed', String(candidate === filter))
      }
      renderReactionDetailPeople()
    })
    filters.append(filter)
  }
  renderReactionDetailPeople()
}

function renderReactionDetailPeople() {
  const state = reactionDetailsState
  if (!state) return
  const selected = state.reactions.find(reaction => reaction.emoji === state.selectedEmoji)
  const people = $('reactionDetailPeople')
  people.replaceChildren()
  if (!selected) return
  for (const pubkey of selected.reactors || []) {
    const person = document.createElement('div')
    person.className = 'reaction-detail-person'
    const name = document.createElement('strong')
    name.textContent = knownProfile(pubkey)?.name || formatPubkey(pubkey)
    const key = document.createElement('code')
    key.textContent = formatPubkey(pubkey)
    person.append(name, key)
    people.append(person)
    if (!knownProfile(pubkey)?.name) {
      const stateAtLookup = state
      void profiles.get(pubkey).then(profile => {
        if (reactionDetailsState === stateAtLookup && name.isConnected && profile?.name) name.textContent = profile.name
      })
    }
  }
  if (selected.reacted) {
    const remove = document.createElement('button')
    remove.type = 'button'
    remove.className = 'secondary reaction-detail-remove'
    remove.textContent = `Remove your ${reactionLabel(selected.emoji)} reaction`
    remove.addEventListener('click', async () => {
      const session = connection
      if (!session) return
      remove.disabled = true
      try {
        await session.operations.toggleReaction(state.group, state.target, selected.emoji, true)
        if (connection !== session) return
        reactionDetailsState = null
        closeModal('reactionDetailsDialog')
        await showMessages()
        message('Reaction removed.')
      } catch (error) {
        remove.disabled = false
        message(error?.message || String(error), true)
      }
    })
    people.append(remove)
  }
}

function closeReactionDetails() {
  reactionDetailsState = null
  closeModal('reactionDetailsDialog')
}

async function sendReaction(target, emoji, group, control) {
  control.disabled = true
  try {
    const removing = reactionSummaryFor(target, [], group).some(reaction => reaction.emoji === emoji && reaction.reacted)
    const action = await connection.operations.toggleReaction(group, target, emoji, removing)
    await showMessages()
    control.disabled = false
    message(action === 'removed' ? 'Reaction removed.' : 'Reaction sent.')
  } catch (error) {
    control.disabled = false
    message(error?.message || String(error), true)
  }
}

function retainedHistory(group, history) {
  const retention = Number(group.snapshot.groupData?.messageRetention ?? 0n)
  if (!Number.isSafeInteger(retention) || retention <= 0) return history
  return history.filter(rumor => rumorIsRetained(group, rumor))
}

function isMarmotAppGroup(group) {
  return Boolean(connection?.operations.isMarmotAppGroup(group))
}

function rumorIsRetained(group, rumor, now = Math.floor(Date.now() / 1000)) {
  const retention = Number(group.snapshot.groupData?.messageRetention ?? 0n)
  return !Number.isSafeInteger(retention) || retention <= 0 || !Number.isSafeInteger(rumor.created_at) || rumor.created_at + retention > now
}

function visibleChatContent(content) {
  return content.replace(/^nostr:nevent1[^\s\r\n]*(?:\r?\n|$)/, '')
}

function renderReplyContext(row, rumor, history) {
  const replyTag = (rumor.tags || []).find(tag => tag[0] === 'q' && /^[0-9a-f]{64}$/i.test(tag[1] || ''))
  if (!replyTag) return
  const parent = history.find(item => item.id === replyTag[1])
  const quote = document.createElement('blockquote')
  quote.className = 'reply-quote'
  const author = parent?.pubkey === connection.pubkey ? 'You' : parent ? formatPubkey(parent.pubkey) : 'Original message'
  const body = parent ? visibleChatContent(parent.content).trim() || getMediaAttachments(parent.tags || []).map(item => item.filename).join(', ') || 'Message' : 'Message is not in the loaded history.'
  quote.textContent = `${author}: ${body.slice(0, 140)}`
  row.append(quote)
}

function renderContactCard(row, rumor) {
  const npub = rumor.content.match(/^nostr:(npub1[023456789acdefghjklmnpqrstuvwxyz]+)$/i)?.[1]
  const taggedPubkey = (rumor.tags || []).find(tag => tag[0] === 'p')?.[1]
  if (!npub || !/^[0-9a-f]{64}$/i.test(taggedPubkey || '') || decodeContactNpub(npub) !== taggedPubkey.toLowerCase()) return false
  const card = document.createElement('div')
  card.className = 'contact-card'
  const title = document.createElement('strong')
  title.textContent = 'Shared contact'
  const address = document.createElement('code')
  address.textContent = `${npub.slice(0, 18)}…${npub.slice(-8)}`
  const copy = document.createElement('button')
  copy.type = 'button'
  copy.className = 'secondary contact-copy'
  copy.textContent = 'Copy profile address'
  copy.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(npub)
      message('Contact profile address copied.')
    } catch (error) { message(error?.message || 'Could not copy the profile address.', true) }
  })
  card.append(title, address, copy)
  row.append(card)
  return true
}

function renderPoll(row, poll, group, view) {
  const { options, type, myVote, totals, participants, ended, paginatedVotes, latestVotes } = view
  const heading = document.createElement('p')
  heading.className = 'poll-question'
  heading.textContent = poll.content
  row.append(heading)
  if (options.length < 2 || options.length > 10) {
    const invalid = document.createElement('p')
    invalid.className = 'field-hint'
    invalid.textContent = 'This poll has an unsupported option list.'
    row.append(invalid)
    return
  }
  const choices = document.createElement('div')
  choices.className = 'poll-choices'
  for (const option of options) {
    const choice = document.createElement('button')
    choice.type = 'button'
    choice.className = `poll-choice${myVote.includes(option.id) ? ' selected' : ''}`
    choice.textContent = `${myVote.includes(option.id) ? '✓ ' : ''}${option.label} · ${totals.get(option.id) || 0}`
    choice.disabled = ended
    choice.addEventListener('click', async () => {
      let next = myVote
      if (type === 'multiplechoice') {
        next = myVote.includes(option.id) ? myVote.filter(id => id !== option.id) : [...myVote, option.id]
        if (!next.length) { message('Keep at least one option selected.', true); return }
      } else if (myVote.length === 1 && myVote[0] === option.id) {
        return
      } else {
        next = [option.id]
      }
      choice.disabled = true
      try {
        await connection.operations.castPollVote(group, poll.id, next)
        await showMessages()
        message('Vote sent.')
      } catch (error) { message(error?.message || String(error), true) }
      finally { choice.disabled = false }
    })
    choices.append(choice)
  }
  const summary = document.createElement('small')
  summary.className = 'poll-summary'
  summary.textContent = `${participants} ${participants === 1 ? 'participant' : 'participants'} · ${type === 'singlechoice' ? 'Single choice' : 'Multiple choice'} · Votes are visible to group members`
  const viewVotes = document.createElement('details')
  viewVotes.className = 'poll-voters'
  const viewTitle = document.createElement('summary')
  viewTitle.textContent = 'View votes'
  viewVotes.append(viewTitle)
  if (paginatedVotes) {
    const results = document.createElement('div')
    results.className = 'poll-voter-results'
    const state = { votes: [], cursor: null, loading: false, hasMore: true }
    const loadMore = document.createElement('button')
    loadMore.type = 'button'
    loadMore.className = 'text-button'
    loadMore.textContent = 'Load votes'
    const loadPage = async () => {
      if (state.loading || !state.hasMore) return
      state.loading = true
      loadMore.disabled = true
      loadMore.textContent = state.cursor ? 'Loading…' : 'Loading votes…'
      try {
        const page = await connection.operations.pollVotes(group, poll.id, state.cursor, 100)
        state.votes.push(...page.votes)
        state.hasMore = Boolean(page.has_more_after)
        const lastVote = page.votes.at(-1)
        if (lastVote) state.cursor = { voted_at: lastVote.voted_at, voter: lastVote.voter }
        results.replaceChildren()
        for (const option of options) {
          const voters = state.votes.filter(vote => vote.option_ids.includes(option.id))
            .map(vote => vote.voter.toLowerCase() === connection.pubkey.toLowerCase() ? 'You' : formatPubkey(vote.voter))
          const line = document.createElement('p')
          line.textContent = `${option.label}: ${voters.length ? voters.join(', ') : (state.hasMore ? 'No votes on this page' : 'No votes')}`
          results.append(line)
        }
        loadMore.textContent = state.hasMore ? 'Load more votes' : 'All votes loaded'
        loadMore.hidden = !state.hasMore
      } catch (error) {
        loadMore.textContent = state.cursor ? 'Retry loading votes' : 'Retry loading votes'
        message(error?.message || String(error), true)
      } finally {
        state.loading = false
        loadMore.disabled = false
      }
    }
    loadMore.addEventListener('click', () => void loadPage())
    viewVotes.addEventListener('toggle', () => {
      if (viewVotes.open && !state.votes.length) void loadPage()
    })
    viewVotes.append(results, loadMore)
  } else {
    for (const option of options) {
      const voters = [...latestVotes.entries()].filter(([, entry]) => entry.responses.includes(option.id)).map(([pubkey]) => pubkey === connection.pubkey ? 'You' : formatPubkey(pubkey))
      const line = document.createElement('p')
      line.textContent = `${option.label}: ${voters.length ? voters.join(', ') : 'No votes'}`
      viewVotes.append(line)
    }
  }
  row.append(choices, summary, viewVotes)
}

function debounce(run, delay = 150) {
  let timer = null
  return () => {
    clearTimeout(timer)
    timer = setTimeout(run, delay)
  }
}

$('messageList').addEventListener('scroll', () => {
  const list = $('messageList')
  followLatest = list.scrollHeight - list.scrollTop - list.clientHeight < 80
  if (list.scrollTop < 60 && activeGroup) void loadOlderTimeline(activeGroup)
  updateLatestMessagesButton()
}, { passive: true })
$('latestMessagesButton').addEventListener('click', () => {
  followLatest = true
  $('messageList').scrollTop = $('messageList').scrollHeight
  updateLatestMessagesButton()
})
for (const loaded of ['load', 'loadedmetadata']) {
  $('messageList').addEventListener(loaded, updateLatestMessagesButton, true)
}
// Images and videos grow the list after it is drawn.
for (const loaded of ['load', 'loadedmetadata']) {
  $('messageList').addEventListener(loaded, () => {
    if (followLatest) $('messageList').scrollTop = $('messageList').scrollHeight
  }, true)
}

$('messageSearch').addEventListener('input', debounce(() => {
  if (activeGroup) void showMessages()
  else updateLatestMessagesButton()
}))
$('openMessageSearch').addEventListener('click', () => {
  const search = $('chatSearch')
  const opening = search.classList.contains('hidden')
  search.classList.toggle('hidden', !opening)
  $('openMessageSearch').setAttribute('aria-expanded', String(opening))
  if (opening) $('messageSearch').focus()
  else {
    $('messageSearch').value = ''
    if (activeGroup) void showMessages()
  }
})
$('clearMessageSearch').addEventListener('click', () => {
  $('messageSearch').value = ''
  if (activeGroup) void showMessages()
})

async function openGroup(group) {
  closeConversationSubview()
  saveDraft()
  activeGroup = group
  showDraft(group.idStr)
  followLatest = true
  if (isMarmotAppGroup(group) && group.memberCountStable !== true && group.conversationKind !== 'Direct') {
    const selectedGroup = group
    void connection.operations.groupDetails(group).then(details => {
      if (activeGroup !== selectedGroup || !Number.isSafeInteger(details.member_count)) return
      selectedGroup.memberCount = details.member_count
      selectedGroup.memberCountStable = true
      void showMessages()
    }).catch(error => console.debug('[white-noise] transcript member count unavailable:', error?.message || error))
  }
  group.unread = false
  renderGroups($('search').value)
  $('messageSearch').value = ''
  $('chatSearch').classList.add('hidden')
  $('openMessageSearch').setAttribute('aria-expanded', 'false')
  $('conversationTitle').textContent = group.name || 'Encrypted group'
  $('conversationView').classList.remove('hidden')
  mainView.classList.add('hidden')
  updateComposerAvailability()
  await showMessages()
  await connection.operations.updateUnread(group, false)
  await refreshGroups()
}

async function manageGroup(group, action) {
  closeGroupMenu()
  if (action === 'leave') {
    await requestLeaveGroup(group)
    return
  }
  if (action === 'shared-media') {
    await showSharedMedia(group)
    return
  }
  if (isMarmotAppGroup(group)) {
    try {
      if (action === 'details') {
        if ($('conversationView').classList.contains('hidden')) await openGroup(group)
        await showGroupDetails(group)
        return
      } else if (action === 'rename') {
        await openGroupSettings(group)
        return
      } else if (action === 'folder') {
        openFolderAssignment(group)
        return
      } else if (action === 'move-up' || action === 'move-down') {
        const peers = groups
          .filter(item => item.archived === group.archived && item.pinned === group.pinned)
          .sort((a, b) => a.order - b.order)
        const index = peers.findIndex(item => item.idStr === group.idStr)
        const other = peers[index + (action === 'move-up' ? -1 : 1)]
        if (!other) return
        await Promise.all([
          setChatUiState(group.idStr, { order: other.order }),
          setChatUiState(other.idStr, { order: group.order })
        ])
        await refreshGroups()
        message('Chat order updated.')
        return
      } else if (action === 'pin' || action === 'mute' || action === 'archive') {
        await connection.operations.chatAction(group.idStr, action, !group[{ pin: 'pinned', mute: 'muted', archive: 'archived' }[action]])
      } else if (action === 'unread') {
        const shouldMarkUnread = !group.unread
        await connection.operations.updateUnread(group, shouldMarkUnread)
      } else if (action === 'delete') {
        const session = connection
        if (!session) return
        const confirmed = await confirmSidebarAction({
          title: 'Delete local chat data?',
          message: `Delete the messages stored on this device for “${group.name}”? Your MLS membership remains active.`,
          confirmLabel: 'Delete local data',
          destructive: true
        })
        if (!confirmed) return
        if (connection !== session) {
          message('The active account changed. Reopen the chat menu before deleting local data.', true)
          return
        }
        const result = await session.operations.chatAction(group.idStr, 'delete_local')
        if (connection !== session) return
        if (activeGroup?.idStr === group.idStr) {
          activeGroup = null
          $('conversationView').classList.add('hidden')
          mainView.classList.remove('hidden')
        }
        drafts.delete(group.idStr)
        if (composerChatId === group.idStr) composerChatId = null
        await refreshGroups()
        if (connection !== session) return
        message(result?.deleted ? 'Local chat data deleted from this device.' : 'No local chat data was found.')
        return
      } else {
        return
      }
      await refreshGroups()
      message(action === 'pin' ? (group.pinned ? 'Chat unpinned.' : 'Chat pinned.')
        : action === 'mute' ? (group.muted ? 'Notifications unmuted.' : 'Notifications muted.')
          : action === 'archive' ? (group.archived ? 'Chat restored.' : 'Chat archived.')
            : group.unread ? 'Chat marked read.' : 'Chat marked unread.')
    } catch (error) { message(error?.message || String(error), true) }
    return
  }
  if (action === 'details') {
    if ($('conversationView').classList.contains('hidden')) await openGroup(group)
    showGroupDetails(group)
    return
  }
  if (action === 'folder') {
    openFolderAssignment(group)
    return
  }
  try {
    if (action === 'pin' || action === 'mute' || action === 'unread') {
      const field = action === 'pin' ? 'pinned' : action === 'mute' ? 'muted' : 'unread'
      const value = !group[field]
      await setChatUiState(group.idStr, { [field]: value })
      await refreshGroups()
      message(field === 'pinned'
        ? (value ? 'Chat pinned.' : 'Chat unpinned.')
        : field === 'muted'
          ? (value ? 'Notifications muted for this chat.' : 'Chat unmuted on this device.')
          : (value ? 'Chat marked unread.' : 'Chat marked read.'))
    } else if (action === 'move-up' || action === 'move-down') {
      const peers = groups
        .filter(item => item.archived === group.archived && item.pinned === group.pinned)
        .sort((a, b) => a.order - b.order)
      const index = peers.findIndex(item => item.idStr === group.idStr)
      const other = peers[index + (action === 'move-up' ? -1 : 1)]
      if (!other) return
      await Promise.all([
        setChatUiState(group.idStr, { order: other.order }),
        setChatUiState(other.idStr, { order: group.order })
      ])
      await refreshGroups()
      message('Chat order updated.')
    } else if (action === 'rename') {
      await openGroupSettings(group)
    } else if (action === 'archive' || action === 'restore') {
      const shouldArchive = action === 'archive' && !group.archived
      await setChatUiState(group.idStr, { archived: shouldArchive })
      await refreshGroups()
      message(shouldArchive ? 'Chat archived.' : 'Chat restored.')
    } else if (action === 'clear') {
      const session = connection
      if (!session) return
      const confirmed = await confirmSidebarAction({
        title: 'Clear message history?',
        message: `Clear the local message history for “${group.name}”? This cannot be undone.`,
        confirmLabel: 'Clear history',
        destructive: true
      })
      if (!confirmed) return
      if (connection !== session) {
        message('The active account changed. Reopen the chat menu before clearing history.', true)
        return
      }
      await session.operations.clearLocalHistory(group)
      if (connection !== session) return
      await refreshGroups()
      if (connection !== session) return
      if (activeGroup?.idStr === group.idStr) await showMessages()
      message('Local message history cleared.')
    } else if (action === 'delete') {
      const session = connection
      if (!session) return
      const confirmed = await confirmSidebarAction({
        title: 'Delete local chat data?',
        message: `Delete “${group.name}” from this device? This only removes local chat data.`,
        confirmLabel: 'Delete local data',
        destructive: true
      })
      if (!confirmed) return
      if (connection !== session) {
        message('The active account changed. Reopen the chat menu before deleting local data.', true)
        return
      }
      await session.operations.deleteLocalChat(group)
      if (connection !== session) return
      drafts.delete(group.idStr)
      if (composerChatId === group.idStr) composerChatId = null
      activeGroup = null
      $('conversationView').classList.add('hidden')
      mainView.classList.remove('hidden')
      await refreshGroups()
      if (connection !== session) return
      message('Local chat data deleted from this device.')
    }
  } catch (error) {
    message(error?.message || String(error), true)
  }
}

async function requestLeaveGroup(group) {
  const session = connection
  if (!session) return
  try {
    const plan = await session.operations.leavePlan(group)
    if (connection !== session) return
    if (plan.requiresAdminHandoff) {
      openAdminHandoff(group, session)
      return
    }
    if (!await confirmSidebarAction({
      title: `Leave “${group.name}”?`,
      message: plan.confirmation,
      confirmLabel: 'Leave group',
      destructive: true
    })) return
    if (connection !== session) {
      message('The active account changed. Reopen the group before leaving it.', true)
      return
    }
    const result = await session.operations.leaveGroup(group)
    if (connection !== session) return
    drafts.delete(group.idStr)
    if (composerChatId === group.idStr) composerChatId = null
    if (activeGroup?.idStr === group.idStr) {
      activeGroup = null
      $('conversationView').classList.add('hidden')
      mainView.classList.remove('hidden')
    }
    await refreshGroups()
    if (connection !== session) return
    const feedback = {
      unknown: ['Could not confirm the leave request. Check the chat before retrying.', true],
      pending: ['Leave request queued; relay delivery is pending.', false],
      queued: ['Leave request queued behind the group update.', false],
      requested: ['Leave request recorded. The group engine will complete it when the group converges.', false],
      acknowledged: ['Leave request acknowledged. Local group data removed.', false],
      sent: ['Leave request sent.', false]
    }[result.status] || ['Leave request submitted.', false]
    message(feedback[0], feedback[1])
  } catch (error) {
    message(error?.message || String(error), true)
  }
}

function updateGroupMenu(group) {
  const sharedMedia = $('groupMenu').querySelector('[data-group-action="shared-media"]')
  if (sharedMedia) sharedMedia.classList.remove('hidden')
  const labels = {
    pin: group.pinned ? 'Unpin chat' : 'Pin chat',
    mute: group.muted ? 'Unmute notifications' : 'Mute notifications',
    unread: group.unread ? 'Mark as read' : 'Mark as unread',
    archive: group.archived ? 'Restore chat' : 'Archive chat'
  }
  for (const [action, label] of Object.entries(labels)) {
    const button = $('groupMenu').querySelector(`[data-group-action="${action}"]`)
    if (button) button.textContent = label
  }
  for (const action of ['clear']) {
    const button = $('groupMenu').querySelector(`[data-group-action="${action}"]`)
    if (button) button.classList.toggle('hidden', isMarmotAppGroup(group))
  }
  const rename = $('groupMenu').querySelector('[data-group-action="rename"]')
  if (rename) {
    rename.classList.toggle('hidden', isMarmotAppGroup(group))
    if (isMarmotAppGroup(group)) {
      void connection.operations.groupDetails(group).then(details => {
        if (activeGroup === group && !$('groupMenu').classList.contains('hidden')) {
          rename.classList.toggle('hidden', !details.self_is_admin)
        }
      }).catch(error => console.debug('[white-noise] group menu capabilities unavailable:', error?.message || error))
    }
  }
}

function closeGroupMenu(restoreFocus = false) {
  $('groupMenu').classList.add('hidden')
  groupMenuTrigger?.setAttribute('aria-expanded', 'false')
  $('groupActions').setAttribute('aria-expanded', 'false')
  const trigger = groupMenuTrigger
  groupMenuTrigger = null
  if (restoreFocus && trigger?.isConnected && !trigger.closest('.hidden')) trigger.focus()
}

function closeNewChatMenu(restoreFocus = false) {
  $('newChatMenu').classList.add('hidden')
  $('newChat').setAttribute('aria-expanded', 'false')
  if (restoreFocus && !$('newChat').closest('.hidden')) $('newChat').focus()
}

function closeComposerMenu(restoreFocus = false) {
  $('composerMenu').classList.add('hidden')
  $('plusButton').setAttribute('aria-expanded', 'false')
  if (restoreFocus && !$('plusButton').closest('.hidden')) $('plusButton').focus()
}

function handleMenuKeydown(event, menu, close, stopEscape = false) {
  const items = [...menu.querySelectorAll('[role="menuitem"]')]
    .filter(item => !item.classList.contains('hidden') && !item.disabled)
  const index = items.indexOf(document.activeElement)
  if (event.key === 'Escape') {
    event.preventDefault()
    if (stopEscape) event.stopPropagation()
    close(true)
    return
  }
  if (event.key === 'Tab') {
    close()
    return
  }
  if (!items.length) return
  let next = null
  if (event.key === 'ArrowDown') next = index < 0 ? 0 : (index + 1) % items.length
  else if (event.key === 'ArrowUp') next = index < 0 ? items.length - 1 : (index - 1 + items.length) % items.length
  else if (event.key === 'Home') next = 0
  else if (event.key === 'End') next = items.length - 1
  if (next === null) return
  event.preventDefault()
  items[next].focus()
}

function openGroupMenu(group, trigger) {
  if (groupMenuTrigger && groupMenuTrigger !== trigger) groupMenuTrigger.setAttribute('aria-expanded', 'false')
  activeGroup = group
  groupMenuTrigger = trigger
  trigger.setAttribute('aria-expanded', 'true')
  updateGroupMenu(group)
  const menu = $('groupMenu')
  menu.classList.remove('hidden')
  const appRect = document.querySelector('.app').getBoundingClientRect()
  const triggerRect = trigger.getBoundingClientRect()
  const width = menu.offsetWidth || 190
  const height = menu.offsetHeight
  const maxLeft = Math.max(8, appRect.width - width - 8)
  const left = Math.max(8, Math.min(maxLeft, triggerRect.right - appRect.left - width))
  let top = triggerRect.bottom - appRect.top + 4
  if (top + height > appRect.height - 8) top = Math.max(8, triggerRect.top - appRect.top - height - 4)
  menu.style.left = `${left}px`
  menu.style.top = `${top}px`
  menu.querySelector('[role="menuitem"]:not(.hidden)')?.focus()
}

async function setChatUiState(groupId, patch, session = connection) {
  if (!session) return
  const key = `marmot:chat-ui:${session.pubkey}:${groupId}`
  const current = (await chrome.storage.local.get(key))[key] || {}
  await chrome.storage.local.set({ [key]: { ...current, ...patch } })
}

function showGroupDetails(group) {
  return renderGroupDetails(group).catch(error => message(error?.message || String(error), true))
}

async function renderGroupDetails(group) {
  const session = connection
  if (!session) return
  const details = await session.operations.groupDetails(group)
  if (connection !== session) return
  const content = $('groupDetailsContent')
  content.replaceChildren()
  const addDetail = (label, value) => {
    const row = document.createElement('div')
    row.className = 'detail-row'
    const heading = document.createElement('strong')
    heading.textContent = label
    const text = document.createElement('span')
    text.textContent = value
    row.append(heading, text)
    content.append(row)
  }
  addDetail('Group', details.name || group.name)
  addDetail('Description', details.description || 'No description')
  addDetail('Members', String(details.member_count))
  addDetail('Relays', (details.relays || []).join(', ') || 'No group relays')
  addDetail('Disappearing messages', retentionLabel(details.retention_seconds))
  addDetail('Encrypted media', details.media_enabled
    ? `Enabled · ${(details.media_locator_kinds || []).join(', ') || 'configured group policy'}`
    : 'Not enabled for this group')
  if (details.self_is_admin) {
    const edit = document.createElement('button')
    edit.type = 'button'
    edit.className = 'secondary full'
    edit.textContent = 'Edit group details'
    edit.addEventListener('click', () => openGroupSettings(group))
    content.append(edit)
  }
  if (!details.media_enabled && details.self_is_admin) {
    const enable = document.createElement('button')
    enable.type = 'button'
    enable.className = 'secondary full'
    enable.textContent = 'Enable encrypted photos and files'
    enable.addEventListener('click', () => void enableGroupMedia(group))
    content.append(enable)
  }
  const memberHeading = document.createElement('h3')
  memberHeading.textContent = 'Members'
  content.append(memberHeading)
  const members = details.members || []
  const memberSearch = document.createElement('input')
  memberSearch.type = 'search'
  memberSearch.className = 'member-search'
  memberSearch.placeholder = 'Search members'
  memberSearch.setAttribute('aria-label', 'Search group members')
  content.append(memberSearch)
  const memberList = document.createElement('div')
  memberList.className = 'group-member-list'
  memberList.setAttribute('aria-live', 'polite')
  content.append(memberList)
  const renderMembers = () => {
    if (!memberList.isConnected) return
    const filtered = members.filter(member => {
      const pubkey = member.member_id_hex
      const profile = knownProfile(pubkey)
      return memberMatchesSearch(member, profile, memberSearch.value)
    })
    memberList.replaceChildren()
    if (!filtered.length) {
      const empty = document.createElement('p')
      empty.className = 'field-hint'
      empty.textContent = memberSearch.value.trim() ? 'No members match this search.' : 'No members are available.'
      memberList.append(empty)
    }
    for (const member of filtered) {
    const pubkey = member.member_id_hex
    const row = document.createElement('div')
    row.className = 'member-row'
    const avatar = document.createElement('span')
    avatar.className = 'chat-avatar member-avatar'
    const cachedProfile = knownProfile(pubkey)
    const memberName = member.display_name || cachedProfile?.name || formatPubkey(pubkey)
    setAvatar(avatar, cachedProfile, memberName.slice(0, 1).toUpperCase() || '•')
    const identity = document.createElement('span')
    identity.className = 'member-identity'
    const label = document.createElement('strong')
    label.textContent = member.is_self ? `${memberName} (you)` : memberName
    const key = document.createElement('code')
    key.textContent = pubkey
    identity.append(label, key)
    void profileFor(pubkey).then(() => {
      if (row.isConnected) renderMembers()
    })
    const role = document.createElement('span')
    role.textContent = `${member.is_admin ? 'Admin' : 'Member'}${member.device_count > 1 ? ` · ${member.device_count} devices` : ''}`
    row.append(avatar, identity, role)
    if (details.self_is_admin && details.supports_admin_changes && !member.is_self) {
      const admin = document.createElement('button')
      admin.type = 'button'
      admin.className = 'text-button'
      admin.textContent = member.is_admin ? 'Remove admin' : 'Make admin'
      admin.setAttribute('aria-label', `${member.is_admin ? 'Remove admin access from' : 'Make'} ${memberName}${member.is_admin ? '' : ' an admin'}`)
      admin.addEventListener('click', () => void updateGroupMember(group, member, 'set-admin', !member.is_admin))
      row.append(admin)
    }
    if (details.self_is_admin && !member.is_self) {
      const remove = document.createElement('button')
      remove.className = 'text-button member-remove'
      remove.type = 'button'
      remove.textContent = 'Remove'
      remove.setAttribute('aria-label', `Remove member ${memberName}`)
      remove.addEventListener('click', () => void updateGroupMember(group, member, 'remove'))
      row.append(remove)
    }
    memberList.append(row)
    }
  }
  memberSearch.addEventListener('input', renderMembers)
  renderMembers()
  if (isMarmotAppGroup(group)) {
    const deliveryStatus = document.createElement('section')
    deliveryStatus.className = 'invite-delivery-status hidden'
    deliveryStatus.setAttribute('aria-live', 'polite')
    deliveryStatus.setAttribute('aria-label', 'Invitation delivery status')
    content.append(deliveryStatus)
    try { await refreshInviteDeliveryStatus(group, deliveryStatus) } catch (error) {
      console.warn('[white-noise] invitation delivery status could not be loaded', error?.message || error)
    }
  }
  openConversationSubview('groupDetailsView')
}

function retentionLabel(value) {
  const seconds = Number(value ?? 0)
  const labels = new Map([[0, 'Off'], [3600, '1 hour'], [86400, '1 day'], [604800, '1 week'], [2419200, '4 weeks']])
  return labels.get(seconds) || `${seconds} seconds`
}

function openGroupSettings(group) {
  return renderGroupSettings(group).catch(error => message(error?.message || String(error), true))
}

async function renderGroupSettings(group) {
  const session = connection
  if (!session) return
  $('groupSettingsView').dataset.returnView = $('groupDetailsView').classList.contains('hidden') ? '' : 'groupDetailsView'
  const details = await session.operations.groupDetails(group)
  if (connection !== session) return
  if (!details.self_is_admin) throw new Error('Only a group admin can edit group details.')
  $('groupSettingsForm').dataset.originalRelays = JSON.stringify(details.relays || [])
  $('editGroupRelays').value = (details.relays || []).join('\n')
  $('groupRelayEditor').classList.remove('hidden')
  document.querySelector('[data-wasm-feature="group-image"]').classList.remove('hidden')
  $('editGroupRetention').parentElement.classList.remove('hidden')
  $('editGroupName').value = details.name || group.name
  $('editGroupDescription').value = details.description || ''
  $('editGroupPhoto').value = ''
  $('groupSettingsForm').dataset.clearPhoto = 'false'
  $('groupSettingsForm').dataset.hasPhoto = String(isMarmotAppGroup(group) ? Boolean(details.image_present) : true)
  $('editGroupPhotoPreview').classList.add('hidden')
  $('clearGroupPhoto').textContent = 'Remove photo'
  $('clearGroupPhoto').disabled = $('groupSettingsForm').dataset.hasPhoto !== 'true'
  const retention = String(details.retention_seconds ?? 0)
  const select = $('editGroupRetention')
  if (![...select.options].some(option => option.value === retention)) {
    const option = document.createElement('option')
    option.value = retention
    option.textContent = retentionLabel(Number(retention))
    select.append(option)
  }
  select.value = retention
  $('groupSettingsForm').dataset.groupId = group.idStr
  $('groupSettingsForm').dataset.initialDraft = groupSettingsDraft($('groupSettingsForm'))
  openConversationSubview('groupSettingsView')
  await loadGroupPhoto(group, $('editGroupPhotoPreview'))
}

async function loadGroupPhoto(group, image) {
  if (!connection || !image) return false
  const attempt = `${group.idStr}:${group.epoch}`
  if (Date.now() - (photoFailures.get(attempt) ?? -PHOTO_RETRY) < PHOTO_RETRY) return false
  try {
    await connection.blossomReady
    const result = await connection.operations.readGroupImage(group, connection.blossomServers)
    if (result.kind !== 'available' && result.reason !== 'no-image') photoFailures.set(attempt, Date.now())
    if (result.kind !== 'available' || !image.isConnected) return false
    if (image === $('editGroupPhotoPreview') && $('groupSettingsForm').dataset.clearPhoto === 'true') return false
    let url
    try { url = URL.createObjectURL(new Blob([result.bytes], { type: result.mediaType })) }
    finally { result.bytes.fill(0) }
    if (image.dataset.imageUrl) URL.revokeObjectURL(image.dataset.imageUrl)
    image.dataset.imageUrl = url
    if (image instanceof HTMLImageElement) image.src = url
    else image.style.backgroundImage = `url("${url}")`
    image.classList.remove('hidden')
    if (image.classList.contains('chat-avatar')) image.textContent = ''
    return true
  } catch (error) {
    photoFailures.set(attempt, Date.now())
    console.debug('[white-noise] group image unavailable:', error?.message || error)
  }
  return false
}

async function loadMarmotAppGroupPhoto(group, image, knownDetails = null) {
  if (!marmotAccountRef || !image) return false
  try {
    const details = knownDetails || await connection.operations.groupDetails(group)
    if (!details.image_present) {
      invalidateMarmotGroupPhoto(group.idStr)
      return false
    }
    const cached = marmotGroupPhotoCache.get(group.idStr.toLowerCase())
    if (cached?.hash === details.image_hash_hex) {
      image.dataset.imageUrl = cached.url
      if (image instanceof HTMLImageElement) image.src = cached.url
      else image.style.backgroundImage = `url("${cached.url}")`
      image.classList.remove('hidden')
      if (image.classList.contains('chat-avatar')) image.textContent = ''
      return true
    }
    const downloaded = await connection.operations.downloadGroupImage(group)
    const bytes = base64ToBytes(downloaded.plaintext_base64)
    try {
      if (image === $('editGroupPhotoPreview') && $('groupSettingsForm').dataset.clearPhoto === 'true') return false
      const url = URL.createObjectURL(new Blob([bytes], { type: details.image_media_type || 'image/png' }))
      if (cached?.url) URL.revokeObjectURL(cached.url)
      marmotGroupPhotoCache.set(group.idStr.toLowerCase(), { hash: details.image_hash_hex, url })
      image.dataset.imageUrl = url
      if (image instanceof HTMLImageElement) image.src = url
      else image.style.backgroundImage = `url("${url}")`
      image.classList.remove('hidden')
      if (image.classList.contains('chat-avatar')) image.textContent = ''
      return true
    } finally { bytes.fill(0) }
  } catch (error) {
    console.debug('[white-noise] MarmotApp group photo unavailable:', error?.message || error)
    return false
  }
}

function invalidateMarmotGroupPhoto(groupId) {
  const key = String(groupId).toLowerCase()
  const cached = marmotGroupPhotoCache.get(key)
  if (cached?.url) URL.revokeObjectURL(cached.url)
  marmotGroupPhotoCache.delete(key)
}

async function enableGroupMedia(group) {
  const session = connection
  if (!session) return
  await session.blossomReady
  if (connection !== session) return
  const servers = session.blossomServers || []
  const confirmed = await confirmSidebarAction({
    title: 'Enable encrypted media?',
    message: `Enable encrypted media for “${group.name}”? Files are encrypted before upload to ${servers.join(', ')}. Server operators can see upload metadata and network requests, but not file contents.`,
    confirmLabel: 'Enable media'
  })
  if (!confirmed) return
  if (connection !== session) {
    message('The active account changed. Reopen group details before enabling media.', true)
    return
  }
  try {
    const result = await session.operations.enableGroupMedia(group, servers)
    if (connection !== session) return
    await refreshGroups()
    if (connection !== session) return
    const updated = groups.find(item => item.idStr === group.idStr)
    if (updated) showGroupDetails(updated)
    message(result?.accept_disposition === 'completion_unknown'
      ? 'The encrypted media policy may not have propagated. Check the group before retrying.'
      : result?.accept_disposition === 'accepted_pending'
        ? 'Encrypted media policy queued; relay delivery is pending.'
        : 'Encrypted media enabled for this group.', result?.accept_disposition === 'completion_unknown')
  } catch (error) { message(error?.message || String(error), true) }
}

function renderPendingAttachments() {
  const tray = $('attachmentTray')
  tray.replaceChildren()
  tray.classList.toggle('hidden', pendingAttachments.length === 0)
  for (const [index, file] of pendingAttachments.entries()) {
    const chip = document.createElement('div')
    chip.className = 'attachment-chip'
    const label = document.createElement('span')
    label.textContent = `${file.name} · ${formatBytes(file.size)}`
    const remove = document.createElement('button')
    remove.type = 'button'
    remove.setAttribute('aria-label', `Remove ${file.name}`)
    remove.textContent = '×'
    remove.addEventListener('click', () => { pendingAttachments.splice(index, 1); renderPendingAttachments() })
    chip.append(label, remove)
    tray.append(chip)
  }
}

function addAttachments(files) {
  const selection = selectAttachmentsWithinBudget(pendingAttachments, [...files])
  pendingAttachments = selection.accepted
  const rejected = selection.rejected
  renderPendingAttachments()
  if (rejected.length) message('Choose up to 10 non-empty files, 25 MB each and 25 MB total per message.', true)
}

function formatBytes(size) {
  return size < 1024 * 1024 ? `${Math.ceil(size / 1024)} KB` : `${(size / 1024 / 1024).toFixed(1)} MB`
}

async function updateGroupMember(group, member, action, isAdmin) {
  const memberId = typeof member === 'string' ? member : member?.member_id_hex
  if (!memberId) return
  const updateKey = `${group.idStr}:${memberId}`.toLowerCase()
  if (pendingGroupMemberUpdates.has(updateKey)) return
  pendingGroupMemberUpdates.add(updateKey)
  try {
    const name = typeof member === 'string'
      ? knownProfile(member)?.name || formatPubkey(member)
      : member.display_name || knownProfile(memberId)?.name || formatPubkey(memberId)
    const details = action === 'set-admin'
      ? isAdmin
        ? `Give ${name} admin access to “${group.name}”?`
        : `Remove ${name}'s admin access from “${group.name}”?`
      : `Remove ${name} from “${group.name}”? They will lose access to future group messages.`
    const session = connection
    if (!session) return
    const confirmCopy = action === 'remove'
      ? { title: 'Remove member?', confirmLabel: 'Remove member', destructive: true }
      : isAdmin
        ? { title: 'Promote member?', confirmLabel: 'Make admin', destructive: false }
        : { title: 'Remove admin access?', confirmLabel: 'Remove admin', destructive: true }
    if (!await confirmSidebarAction({ ...confirmCopy, message: details })) return
    if (connection !== session) {
      message('The active account changed. Reopen group details before changing members.', true)
      return
    }
    try {
      const result = await session.operations.updateGroupMember(group, memberId, action, isAdmin)
      if (connection !== session) return
      await refreshGroups()
      if (connection !== session) return
      const refreshed = groups.find(item => item.idStr.toLowerCase() === group.idStr.toLowerCase())
      if (refreshed) await showGroupDetails(refreshed)
      message(result?.accept_disposition === 'completion_unknown'
        ? 'The group could not confirm this member update. Check the group before retrying.'
        : result?.accept_disposition === 'accepted_pending'
          ? 'Member update queued; relay delivery is pending.'
          : action === 'remove' ? 'Member removal submitted.' : 'Admin role updated.',
      result?.accept_disposition === 'completion_unknown')
    } catch (error) {
      message(error?.message || String(error), true)
    }
  } finally {
    pendingGroupMemberUpdates.delete(updateKey)
  }
}

function openAdminHandoff(group, session = connection) {
  if (!session || connection !== session) return
  const members = group.instance.snapshot.members || []
  const admins = group.instance.snapshot.groupData?.adminPubkeys || []
  const candidates = members.filter(pubkey => pubkey !== connection.pubkey)
  if (!candidates.length) {
    message('You are the only group member and admin. This group cannot be left through a member handoff.', true)
    return
  }
  const select = $('adminSuccessor')
  select.replaceChildren()
  for (const pubkey of candidates) {
    const option = document.createElement('option')
    option.value = pubkey
    option.textContent = `${formatPubkey(pubkey)}${admins.includes(pubkey) ? ' (current admin)' : ''}`
    select.append(option)
  }
  $('adminHandoffDescription').textContent = `Choose a member to retain admin access for “${group.name}”. The companion first publishes the admin change, then requests your removal.`
  openModal('adminHandoffDialog')
  adminHandoffState = { group, session }
}

$('cancelAdminHandoff').addEventListener('click', () => {
  adminHandoffState = null
  closeModal('adminHandoffDialog')
})
$('adminHandoffForm').addEventListener('submit', async event => {
  event.preventDefault()
  const form = event.currentTarget
  const state = adminHandoffState
  if (!state || connection !== state.session) {
    adminHandoffState = null
    closeModal('adminHandoffDialog')
    message('The active account changed. Reopen the group before transferring admin and leaving.', true)
    return
  }
  const { group, session } = state
  const submit = form.querySelector('button[type="submit"]')
  submit.disabled = true
  try {
    await session.operations.transferAdminAndLeave(group, $('adminSuccessor').value)
    if (connection !== session) {
      adminHandoffState = null
      closeModal('adminHandoffDialog')
      return
    }
    adminHandoffState = null
    closeModal('adminHandoffDialog')
    activeGroup = null
    $('conversationView').classList.add('hidden')
    mainView.classList.remove('hidden')
    await refreshGroups()
    message('Admin transferred and leave request acknowledged.')
  } catch (error) {
    message(error?.message || String(error), true)
  } finally {
    submit.disabled = false
  }
})

async function backupChats() {
  if (!connection) { $('recoveryStatus').textContent = 'Connect your account before backing up chats.'; return }
  const button = $('backupChatsButton')
  button.disabled = true
  $('recoveryStatus').textContent = 'Encrypting chats and saving the backup to your vault…'
  try {
    const result = await connection.operations.createRecoveryBackup(connection.blossomServers || ['https://blossom.ditto.pub', 'https://blossom.primal.net'])
    $('recoveryStatus').textContent = `Backup saved to your NCC vault · ${new Date(result.createdAt).toLocaleString()}`
    message('Encrypted chat backup saved to your NCC vault.')
  } catch (error) {
    $('recoveryStatus').textContent = error?.message || String(error)
    message($('recoveryStatus').textContent, true)
  } finally { button.disabled = false }
}

async function restoreChats() {
  if (!connection) { $('recoveryStatus').textContent = 'Connect your account before restoring chats.'; return }
  const button = $('restoreChatsButton')
  button.disabled = true
  const pubkey = connection.pubkey
  const operations = connection.operations
  $('recoveryStatus').textContent = 'Checking your vault and downloading the encrypted backup…'
  await disconnectCurrentAccount()
  try {
    const result = await operations.restoreRecoveryBackup(pubkey)
    $('recoveryStatus').textContent = `Chats restored from backup · ${new Date(result.createdAt).toLocaleString()}`
    message('Chats restored. Reconnecting to relays…')
  } catch (error) {
    $('recoveryStatus').textContent = error?.message || String(error)
    message($('recoveryStatus').textContent, true)
  } finally {
    button.disabled = false
    await connect()
  }
}

$('backupChatsButton').addEventListener('click', () => { void backupChats() })
$('restoreChatsButton').addEventListener('click', () => {
  if (!connection) { $('recoveryStatus').textContent = 'Connect your account before restoring chats.'; return }
  $('restoreOldInstallRetired').checked = false
  $('confirmRestoreChats').disabled = true
  openModal('restoreChatsDialog')
})
$('restoreOldInstallRetired').addEventListener('change', event => {
  $('confirmRestoreChats').disabled = !event.currentTarget.checked
})
$('cancelRestoreChats').addEventListener('click', () => closeModal('restoreChatsDialog'))
$('confirmRestoreChats').addEventListener('click', () => {
  if ($('confirmRestoreChats').disabled) return
  closeModal('restoreChatsDialog')
  void restoreChats()
})
$('settingsButton').addEventListener('click', showSettings)
$('themeMode').addEventListener('change', async event => {
  const mode = normalizeThemeMode(event.currentTarget.value)
  applyThemeMode(mode)
  await chrome.storage.local.set({ themeMode: mode })
})
$('desktopNotifications').addEventListener('change', async event => {
  const checkbox = event.currentTarget
  try {
    desktopNotifications = await saveDesktopNotifications(chrome.storage.local, checkbox.checked)
    message(desktopNotifications ? 'Desktop alerts enabled.' : 'Desktop alerts disabled.')
  } catch (error) {
    checkbox.checked = desktopNotifications
    message(error?.message || String(error), true)
  }
})
$('checkInboxRelaysButton').addEventListener('click', async () => {
  const accountRef = marmotAccountRef
  const session = connection
  const button = $('checkInboxRelaysButton')
  const status = $('inboxRelayHealth')
  if (!accountRef || !session || button.disabled) return
  button.disabled = true
  status.textContent = 'Checking this account’s invitation inbox relays…'
  try {
    const [health, overview] = await Promise.all([
      session.operations.checkAccountRelays(),
      session.operations.accountOverview()
    ])
    if (connection !== session || marmotAccountRef !== accountRef) return
    marmotDeviceState = overview
    pendingMarmotInvites = (overview.chats || []).filter(chat => chat.row?.pending_confirmation)
    renderInvites()
    const inboxRows = (health.rows || []).filter(row => (row.roles || []).includes('Inbox'))
    const relayName = value => {
      try { return new URL(value).hostname || String(value) }
      catch { return String(value || 'Unknown relay') }
    }
    const summary = inboxRows.map(row => `${relayName(row.url)}: ${String(row.state || 'Unknown').replace(/([a-z])([A-Z])/g, '$1 $2')}`).join('; ')
    const warnings = (health.warnings || []).map(warning => warning.kind).filter(Boolean)
    let giftWrapSummary = ''
    const inboxRelays = inboxRows.map(row => row.url).filter(Boolean)
    if (inboxRelays.length) {
      try {
        const result = await queryInboxGiftWrapSummary(
          ncc.nostr,
          inboxRelays,
          session.pubkey,
          Math.floor(Date.now() / 1000) - 30 * 24 * 60 * 60
        )
        const unansweredRelays = result.relayReport?.unansweredRelays?.map(relayName) || []
        const relayFailures = result.relayReport?.failures || []
        const failureReason = reason => ({
          timeout: 'timed out',
          pin_mismatch: 'TLS pin mismatch',
          expired_certificate: 'expired TLS certificate',
          unreadable_certificate: 'unreadable TLS certificate',
          connection_refused: 'connection refused',
          connection_reset: 'connection reset',
          connection_timeout: 'connection timed out',
          network_unreachable: 'network unreachable',
          dns_lookup_failed: 'DNS lookup failed',
          tls_handshake_failed: 'TLS handshake failed',
          relay_rejected: 'relay rejected the query',
          connection_failed: 'connection failed',
          closed: 'connection closed'
        })[reason] || 'query failed'
        const unansweredStatus = unansweredRelays.length
          ? `; no response from ${unansweredRelays.map(relay => {
              const failure = relayFailures.find(item => relayName(item.url) === relay)
              return failure ? `${relay} (${failureReason(failure.reason)})` : relay
            }).join(', ')}`
          : result.relayReport?.unanswered ? `; ${result.relayReport.unanswered} did not answer` : ''
        const relayStatus = result.relayReport
          ? ` ${result.relayReport.answered} of ${result.relayReport.asked} Inbox relays answered${unansweredStatus}.`
          : ' Relay answer status is unavailable in this NCC Browser version.'
        const emptyResult = result.relayReport
          ? result.relayReport.answered
            ? ' Answering Inbox relays returned no recent matching gift wraps.'
            : ' No matching gift-wrap result is available because no Inbox relay answered.'
          : ' No recent matching gift wraps were returned in this query.'
        giftWrapSummary = result.count
          ? ` Inbox relays returned ${result.count} recent encrypted message${result.count === 1 ? '' : 's'} addressed to this account${result.latestCreatedAt ? `; newest at ${new Date(result.latestCreatedAt * 1000).toLocaleString()}` : ''}. The message contents were not inspected.${relayStatus}`
          : `${emptyResult}${relayStatus}`
      } catch (error) {
        giftWrapSummary = ` Encrypted-message lookup failed: ${error?.message || String(error)}.`
      }
    }
    if (connection !== session || marmotAccountRef !== accountRef) return
    const inboxMessage = inboxRows.length
      ? `${summary || 'Inbox relay check completed.'}${warnings.length ? ` · ${warnings.join(', ').replace(/([a-z])([A-Z])/g, '$1 $2')}` : ''}.${giftWrapSummary} A healthy reply or an addressed gift wrap does not confirm MarmotApp processed this invitation.`
      : 'No inbox relays are configured for this account.'
    status.textContent = pendingMarmotInvites.length
      ? `${inboxMessage} ${pendingMarmotInvites.length} pending invitation${pendingMarmotInvites.length === 1 ? '' : 's'} found.`
      : `${inboxMessage} No pending invitation is currently recorded by MarmotApp. Checking again refreshes account state; it cannot recover a Welcome the runtime has not received.`
  } catch (error) {
    if (connection === session && marmotAccountRef === accountRef) status.textContent = error?.message || String(error)
  } finally {
    button.disabled = !canCheckInboxRelays({
      accountRef: marmotAccountRef,
      session: connection,
      connectionAttempt
    })
  }
})
$('manageMutedChats').addEventListener('click', () => {
  renderMutedChats()
  openSettingsSubview('mutedChatsView', 'manageMutedChats', 'notificationSettingsView')
})
$('closeMutedChats').addEventListener('click', closeSettingsSubview)
$('openAccountSettings').addEventListener('click', () => openSettingsSubview('accountSettingsView', 'openAccountSettings'))
$('closeAccountSettings').addEventListener('click', closeSettingsSubview)
$('manageDevicesButton').addEventListener('click', () => openSettingsSubview('linkedDevicesView', 'manageDevicesButton', 'accountSettingsView'))
$('closeLinkedDevices').addEventListener('click', closeSettingsSubview)
$('manageNotificationsButton').addEventListener('click', () => openSettingsSubview('notificationSettingsView', 'manageNotificationsButton'))
$('closeNotificationSettings').addEventListener('click', closeSettingsSubview)
$('openAppearanceSettings').addEventListener('click', () => openSettingsSubview('appearanceSettingsView', 'openAppearanceSettings'))
$('closeAppearanceSettings').addEventListener('click', closeSettingsSubview)
$('openChatSettings').addEventListener('click', () => {
  $('chatSettingsView').dataset.initialDraft = chatSettingsDraft()
  openSettingsSubview('chatSettingsView', 'openChatSettings')
})
$('closeChatSettings').addEventListener('click', closeSettingsSubview)
$('openRecoverySettings').addEventListener('click', () => openSettingsSubview('recoverySettingsView', 'openRecoverySettings'))
$('closeRecoverySettings').addEventListener('click', closeSettingsSubview)
$('toggleArchived').addEventListener('click', () => { showArchived = !showArchived; selectedFolderId = 'all'; renderGroups($('search').value) })
$('groupActions').addEventListener('click', () => {
  if (!activeGroup) return
  if (!$('groupMenu').classList.contains('hidden') && groupMenuTrigger === $('groupActions')) {
    closeGroupMenu()
    return
  }
  openGroupMenu(activeGroup, $('groupActions'))
})
$('groupMenu').addEventListener('keydown', event => {
  handleMenuKeydown(event, $('groupMenu'), closeGroupMenu)
})
$('groupMenu').addEventListener('click', event => {
  const action = event.target.closest('[data-group-action]')?.dataset.groupAction
  if (activeGroup && action) {
    void manageGroup(activeGroup, action)
  }
})
$('createFolderForm').addEventListener('submit', async event => {
  event.preventDefault()
  const session = connection
  if (!session) return
  const name = $('newFolderName').value.trim().slice(0, 40)
  if (!name) return
  if (folders.some(folder => folder.name.toLowerCase() === name.toLowerCase())) { message('A folder with that name already exists.', true); return }
  const created = { id: crypto.randomUUID(), name }
  folders.push(created)
  try { await saveFolders(session) }
  catch (error) { folders = folders.filter(folder => folder.id !== created.id); message(error?.message || String(error), true); return }
  if (connection !== session) return
  $('newFolderName').value = ''
  renderFolderManager()
  renderGroups($('search').value)
})
$('closeFolderManager').addEventListener('click', () => closeModal('folderManagerDialog'))
$('cancelFolderAssignment').addEventListener('click', () => closeModal('folderAssignmentDialog'))
$('folderAssignmentForm').addEventListener('submit', async event => {
  event.preventDefault()
  const groupId = event.currentTarget.dataset.groupId
  const folderId = $('folderAssignmentSelect').value || null
  await setChatUiState(groupId, { folderId })
  closeModal('folderAssignmentDialog')
  await refreshGroups()
  const folder = folders.find(item => item.id === folderId)
  message(folder ? `Chat moved to ${folder.name}.` : 'Chat removed from its folder.')
})
$('closeGroupDetails').addEventListener('click', closeConversationSubview)
$('closeSharedMedia').addEventListener('click', closeConversationSubview)
$('loadMoreSharedMedia').addEventListener('click', () => void loadSharedMediaPage(false))
$('sharedMediaFilters').addEventListener('click', event => {
  const tab = event.target.closest('[data-media-filter]')
  selectSharedMediaCategory(tab)
})
$('sharedMediaFilters').addEventListener('keydown', event => {
  const tabs = [...$('sharedMediaFilters').querySelectorAll('[data-media-filter]')]
  const current = tabs.indexOf(document.activeElement)
  if (current < 0) return
  let next = null
  if (event.key === 'ArrowRight') next = (current + 1) % tabs.length
  else if (event.key === 'ArrowLeft') next = (current - 1 + tabs.length) % tabs.length
  else if (event.key === 'Home') next = 0
  else if (event.key === 'End') next = tabs.length - 1
  if (next == null) return
  event.preventDefault()
  tabs[next].focus()
  tabs[next].click()
})

function selectSharedMediaCategory(tab) {
  if (!tab || !sharedMediaViewState) return
  stopSharedMediaPlayback($('sharedMediaList'))
  sharedMediaViewState.category = tab.dataset.mediaFilter
  for (const candidate of $('sharedMediaFilters').querySelectorAll('[data-media-filter]')) {
    const selected = candidate === tab
    candidate.setAttribute('aria-selected', String(selected))
    candidate.tabIndex = selected ? 0 : -1
  }
  const cached = sharedMediaViewState.pages.get(sharedMediaViewState.category)
  if (cached) {
    renderSharedMediaItems(cached.items)
    $('loadMoreSharedMedia').classList.toggle('hidden', !cached.hasMore)
  } else void loadSharedMediaPage(true)
}
$('cancelGroupSettings').addEventListener('click', closeGroupSettings)
$('keepEditorChanges').addEventListener('click', () => finishEditorDiscard(false))
$('discardEditorChanges').addEventListener('click', () => finishEditorDiscard(true))
$('closeReactionDetails').addEventListener('click', closeReactionDetails)
$('clearGroupPhoto').addEventListener('click', async () => {
  const form = $('groupSettingsForm')
  const preview = $('editGroupPhotoPreview')
  const button = $('clearGroupPhoto')
  if ($('editGroupPhoto').files?.length && form.dataset.hasPhoto !== 'true') {
    $('editGroupPhoto').value = ''
    button.disabled = true
    button.textContent = 'Remove photo'
    return
  }
  if ($('editGroupPhoto').files?.length) $('editGroupPhoto').value = ''
  const clearing = form.dataset.clearPhoto !== 'true'
  form.dataset.clearPhoto = String(clearing)
  button.textContent = clearing ? 'Undo remove' : 'Remove photo'
  if (clearing) preview.classList.add('hidden')
  else if (preview.dataset.imageUrl) preview.classList.remove('hidden')
  else {
    const group = groups.find(item => item.idStr === form.dataset.groupId)
    if (group) void loadGroupPhoto(group, preview)
  }
})
$('editGroupPhoto').addEventListener('change', () => {
  const form = $('groupSettingsForm')
  form.dataset.clearPhoto = 'false'
  const hasSelectedPhoto = $('editGroupPhoto').files?.length > 0
  $('clearGroupPhoto').disabled = !hasSelectedPhoto && form.dataset.hasPhoto !== 'true'
  $('clearGroupPhoto').textContent = hasSelectedPhoto && form.dataset.hasPhoto !== 'true' ? 'Remove selected photo' : 'Remove photo'
})
$('groupSettingsForm').addEventListener('submit', async event => {
  event.preventDefault()
  const form = event.currentTarget
  const group = groups.find(item => item.idStr === form.dataset.groupId)
  if (!group || !connection) return
  const submit = form.querySelector('button[type="submit"]')
  submit.disabled = true
  try {
    const groupRelaysVisible = !$('groupRelayEditor').classList.contains('hidden')
    const requestedRelays = groupRelaysVisible ? groupRelayListFromInput($('editGroupRelays').value) : null
    const originalRelays = JSON.parse(form.dataset.originalRelays || '[]')
    const relayListChanged = groupRelaysVisible && !sameRelaySet(requestedRelays, originalRelays)
    const retention = Number($('editGroupRetention').value)
    if (!Number.isSafeInteger(retention) || retention < 0) throw new Error('Choose a valid disappearing-message duration.')
    const photo = $('editGroupPhoto').files?.[0]
    const clearPhoto = form.dataset.clearPhoto === 'true' && !photo
    let photoData = null
    if (photo) {
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(photo.type) || photo.size > 5 * 1024 * 1024) throw new Error('Choose a JPEG, PNG or WebP image smaller than 5 MB.')
      const bytes = new Uint8Array(await photo.arrayBuffer())
      try { photoData = { plaintext_base64: bytesToBase64(bytes), media_type: photo.type } }
      finally { bytes.fill(0) }
    }
    const result = await connection.operations.saveGroupSettings(group, {
      name: $('editGroupName').value.trim(),
      description: $('editGroupDescription').value.trim(),
      retentionSeconds: retention,
      relays: relayListChanged ? requestedRelays : null,
      photo: photoData,
      clearPhoto,
      blossomReady: connection.blossomReady,
      blossomServers: connection.blossomServers
    })
    if (photo || clearPhoto) {
      if (isMarmotAppGroup(group)) invalidateMarmotGroupPhoto(group.idStr)
      else photoFailures.clear()
    }
    closeConversationSubview()
    await refreshGroups()
    const refreshed = groups.find(item => item.idStr.toLowerCase() === group.idStr.toLowerCase())
    if (refreshed) {
      if (activeGroup?.idStr.toLowerCase() === group.idStr.toLowerCase()) {
        activeGroup = refreshed
        $('conversationTitle').textContent = refreshed.name
        await showMessages()
      }
      showGroupDetails(refreshed)
    }
    message(result.acceptDisposition === 'completion_unknown'
      ? 'The group update may not have propagated. Check the group before retrying.'
      : result.acceptDisposition === 'accepted_pending'
        ? 'Group update queued; relay delivery is pending.'
        : 'Group details updated for members.', result.acceptDisposition === 'completion_unknown')
  } catch (error) {
    message(error?.message || String(error), true)
  } finally {
    submit.disabled = false
  }
})
document.addEventListener('click', event => {
  if (!event.target.closest('#groupMenu, #groupActions, .row-menu')) {
    closeGroupMenu()
  }
  if (!event.target.closest('#newChatMenu, #newChat')) {
    closeNewChatMenu()
  }
  if (!event.target.closest('#composerMenu, #plusButton')) {
    closeComposerMenu()
  }
})
document.addEventListener('keydown', event => {
  const modal = [...document.querySelectorAll('.modal-backdrop:not(.hidden)')].at(-1)
  if (event.key === 'Escape' && modal) {
    event.preventDefault()
    if (modal.id === 'sidebarActionConfirmDialog') {
      finishSidebarActionConfirmation(false)
      return
    }
    if (modal.id === 'adminHandoffDialog') adminHandoffState = null
    if (modal.id === 'editorDiscardDialog') finishEditorDiscard(false)
    else closeModal(modal.id)
    return
  }
  if (event.key === 'Tab' && modal) {
    const focusable = modalFocusables(modal)
    if (!focusable.length) {
      event.preventDefault()
      modal.querySelector('[role="dialog"]')?.focus()
      return
    }
    const first = focusable[0]
    const last = focusable.at(-1)
    if (event.shiftKey && (document.activeElement === first || !modal.contains(document.activeElement))) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && (document.activeElement === last || !modal.contains(document.activeElement))) {
      event.preventDefault()
      first.focus()
    }
    return
  }
  if (event.key === 'Escape' && messageSelectionMode && !$('conversationView').classList.contains('conversation-subview-open')) {
    event.preventDefault()
    exitMessageSelection()
    return
  }
  if (event.key === 'Escape' && !$('contactsPicker').classList.contains('hidden')) {
    event.preventDefault()
    if (inviteSelectionReviewOpen) {
      inviteSelectionReviewOpen = false
      renderContactPickerStep()
      $('contactSearch').focus()
    } else closeContactsPicker()
    return
  }
  if (event.key === 'Escape' && $('conversationView').classList.contains('conversation-subview-open')) {
    event.preventDefault()
    if (!$('forwardSelectedMessagesView').classList.contains('hidden')) {
      if (forwardSelectionSending) return
      forwardSelectionSnapshot = null
    }
    if (!$('groupSettingsView').classList.contains('hidden')) closeGroupSettings()
    else closeConversationSubview()
    return
  }
  if (event.key === 'Escape' && settingsView.classList.contains('settings-subview-open')) {
    event.preventDefault()
    closeSettingsSubview()
    return
  }
  if (event.key === 'Escape' && $('mainView').classList.contains('invite-review-open')) {
    event.preventDefault()
    closeInviteReview()
    return
  }
  if (event.key === 'Escape' && mainView.classList.contains('main-subview-open')) {
    event.preventDefault()
    if ($('createGroupButton').disabled) return
    closeMainSubview()
    return
  }
  if (event.key !== 'Escape') return
  closeGroupMenu(true)
  closeNewChatMenu(!$('newChatMenu').classList.contains('hidden') && $('newChatMenu').contains(document.activeElement))
  closeComposerMenu(!$('composerMenu').classList.contains('hidden') && $('composerMenu').contains(document.activeElement))
  if (!$('contactsPicker').classList.contains('hidden')) closeContactsPicker()
})
$('closeButton').addEventListener('click', () => void ncc.runtime.closePanel())
document.querySelectorAll('[data-copy-identity]').forEach(button => {
  button.addEventListener('click', async () => {
    const value = $(button.dataset.copyIdentity)?.textContent
    try {
      await copyIdentityValue(navigator.clipboard, value)
      message(`${button.getAttribute('aria-label')?.replace(/^Copy /, '') || 'Identity'} copied.`)
    } catch (error) {
      message(error?.message || 'Could not copy this identity.', true)
    }
  })
})
const resizeHandle = $('resizeHandle')
let resizeStartX = 0
let resizeStartWidth = 0
function finishPanelResize(event) {
  if (event && resizeHandle.hasPointerCapture(event.pointerId)) resizeHandle.releasePointerCapture(event.pointerId)
  resizeHandle.classList.remove('dragging')
}
resizeHandle.addEventListener('pointerdown', event => {
  if (event.button !== 0) return
  event.preventDefault()
  resizeStartX = event.screenX
  resizeStartWidth = window.innerWidth
  resizeHandle.setPointerCapture(event.pointerId)
  resizeHandle.classList.add('dragging')
})
resizeHandle.addEventListener('pointermove', event => {
  if (!resizeHandle.hasPointerCapture(event.pointerId)) return
  void ncc.runtime.setPanelWidth(resizeStartWidth + resizeStartX - event.screenX)
})
resizeHandle.addEventListener('pointerup', finishPanelResize)
resizeHandle.addEventListener('pointercancel', finishPanelResize)
resizeHandle.addEventListener('lostpointercapture', () => resizeHandle.classList.remove('dragging'))
resizeHandle.addEventListener('keydown', event => {
  if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return
  event.preventDefault()
  void ncc.runtime.setPanelWidth(window.innerWidth + (event.key === 'ArrowLeft' ? 20 : -20))
})
$('setupButton').addEventListener('click', showSettings)
$('backButton').addEventListener('click', () => {
  if (settingsView.classList.contains('settings-subview-open')) {
    closeSettingsSubview()
    return
  }
  showMain()
})
$('connectButton').addEventListener('click', () => void connect())
$('connectButtonSettings').addEventListener('click', () => { void connect() })
$('refreshDeviceLink').addEventListener('click', async event => {
  const button = event.currentTarget
  button.disabled = true
  try { await refreshDeviceLinkState() }
  catch (error) { message(error?.message || String(error), true) }
  finally { button.disabled = false }
})
$('startDeviceLink').addEventListener('click', async event => {
  const button = event.currentTarget
  if (!marmotAccountRef) return
  button.disabled = true
  try {
    await connection.operations.startDeviceLink()
    await refreshDeviceLinkState()
    message('Device link request started. Confirm the matching code on both devices before linking.')
  } catch (error) { message(error?.message || String(error), true) }
  finally { button.disabled = false }
})
$('deviceLinkState').addEventListener('click', async event => {
  const button = event.target.closest('[data-device-action]')
  if (!button || !marmotAccountRef) return
  button.disabled = true
  try {
    const action = button.dataset.deviceAction
    const promptId = button.dataset.promptId
    await connection.operations.deviceLinkAction(action, {
      promptId,
      label: $('deviceLinkLabel').value.trim() || 'NCC Browser',
      addAllChats: $('deviceLinkAddAll').checked,
      bringHistory: $('deviceLinkBringHistory').checked
    })
    await refreshDeviceLinkState()
    await refreshGroups()
  } catch (error) { message(error?.message || String(error), true) }
  finally { button.disabled = false }
})
$('linkedDeviceList').addEventListener('click', async event => {
  const button = event.target.closest('[data-device-action]')
  const session = connection
  if (!button || !session?.accountRef) return
  const card = button.closest('.device-link-card')
  const slotIdHex = button.dataset.slotId
  button.disabled = true
  try {
    if (button.dataset.deviceAction === 'rename') {
      await session.operations.updateLinkedDevice('rename', slotIdHex, card.querySelector('[data-device-label]').value.trim())
      if (connection !== session) return
      message('Device name updated.')
    } else if (button.dataset.deviceAction === 'settings') {
      const settings = Object.fromEntries([...card.querySelectorAll('[data-device-setting]')]
        .map(input => [input.dataset.deviceSetting, input.checked]))
      await session.operations.updateLinkedDevice('settings', slotIdHex, settings)
      if (connection !== session) return
      message('Device settings updated.')
    } else if (button.dataset.deviceAction === 'remove') {
      const device = (marmotDeviceState?.devices || []).find(item => item.slot_id_hex === slotIdHex)
      const name = device?.label || device?.client || device?.platform || 'this device'
      const confirmed = await confirmSidebarAction({
        title: 'Remove linked device?',
        message: `Remove ${name} from this account? MarmotApp will request removal from the device group and chats. The change may remain pending until the device group processes it.`,
        confirmLabel: 'Remove device',
        destructive: true
      })
      if (!confirmed) return
      if (connection !== session) {
        message('The active account changed. Reopen linked devices before removing a device.', true)
        return
      }
      await session.operations.updateLinkedDevice('remove', slotIdHex)
      if (connection !== session) return
      message('Device removal requested. MarmotApp will show when it is still pending.')
    }
    if (connection !== session) return
    marmotDeviceState = await session.operations.accountOverview()
    if (connection !== session) return
    renderMarmotDeviceStatus()
    await refreshDeviceLinkState()
  } catch (error) { message(error?.message || String(error), true) }
  finally { button.disabled = false }
})
$('cancelMarmotSetup').addEventListener('click', async event => {
  const button = event.currentTarget
  if (!marmotAccountRef || !marmotAccountOperations || !marmotOnboardingPending) return
  button.disabled = true
  try {
    await marmotAccountOperations.cancelOnboarding()
    marmotOnboardingPending = false
    marmotAccountError = null
    marmotAccountRef = null
    marmotAccountOperations = null
    marmotOnboardingSnapshot = null
    renderMarmotDeviceStatus()
    message('MarmotApp account setup cancelled.')
  } catch (error) {
    marmotAccountError = error?.message || String(error)
    renderMarmotDeviceStatus()
    message(marmotAccountError, true)
  } finally {
    button.disabled = false
  }
})
$('marmotOnboardingActions').addEventListener('click', async event => {
  const editButton = event.target.closest('[data-onboarding-edit]')
  if (editButton) {
    if (!marmotAccountRef || !marmotAccountOperations) return
    const action = editButton.dataset.onboardingEdit
    const step = editButton.dataset.onboardingStep
    const accountOperations = marmotAccountOperations
    if (action !== 'EditRelays' || marmotOnboardingSnapshot?.proposal?.step === step) {
      openMarmotOnboardingEditor(action, step)
      return
    }
    connectionAttempt = true
    renderMarmotDeviceStatus()
    try {
      marmotOnboardingSnapshot = await accountOperations.onboardingAction(
        action, step, marmotOnboardingSnapshot.revision, marmotOnboardingSnapshot.recovery_epoch
      )
      renderMarmotDeviceStatus()
      openMarmotOnboardingEditor(action, step)
    } catch (error) {
      marmotAccountError = error?.message || String(error)
      message(marmotAccountError, true)
    } finally {
      connectionAttempt = false
      renderMarmotDeviceStatus()
    }
    return
  }
  const button = event.target.closest('[data-onboarding-action]')
  if (!button || !marmotAccountRef || !marmotAccountOperations || !marmotOnboardingPending || connectionAttempt) return
  const action = button.dataset.onboardingAction
  const step = button.dataset.onboardingStep
  const revision = Number(button.dataset.onboardingRevision)
  const accountRef = marmotAccountRef
  const retryingProfileDiscovery = action === 'Retry' && step === 'Profile'
  const accountOperations = marmotAccountOperations
  const confirmOnboardingAction = async options => {
    if (!await confirmSidebarAction(options)) return false
    if (marmotAccountRef !== accountRef || marmotOnboardingSnapshot?.revision !== revision) {
      message('Account setup changed while the confirmation was open. Review the latest setup step and try again.', true)
      return false
    }
    return true
  }
  if (action === 'ContinueAnyway' && !await confirmOnboardingAction({
    title: 'Continue with one device?',
    message: 'No other device has been confirmed yet. You can link another device later from Settings.',
    confirmLabel: 'Continue anyway'
  })) return
  if (action === 'ContinueWithout' && !await confirmOnboardingAction({
    title: 'Skip this setup step?',
    message: 'This optional account setup step will be skipped.',
    confirmLabel: 'Skip step'
  })) return
  if (action === 'ApproveRepair') {
    const proposal = marmotOnboardingSnapshot.proposal
    if (proposal?.inconclusive && !await confirmOnboardingAction({
      title: 'Approve an uncertain repair?',
      message: 'Relay discovery was inconclusive because a lookup source failed or no declared relay answered. A newer record may exist on a source that did not answer. Approve this change at your own risk?',
      confirmLabel: 'Approve repair',
      destructive: true
    })) return
    // The proposal details are shown in full next to this explicit approval
    // button. Only an inconclusive relay proposal needs a separate risk prompt.
  }
  button.disabled = true
  connectionAttempt = true
  marmotAccountError = null
  renderMarmotDeviceStatus()
  try {
    if (retryingProfileDiscovery && connection) {
      const result = await retryProfileDiscovery({
        lookupCache: profiles,
        pubkey: connection.pubkey,
        retry: () => accountOperations.onboardingAction(
          action, step, revision, marmotOnboardingSnapshot.recovery_epoch
        )
      })
      marmotOnboardingSnapshot = result.onboarding
      if (result.profile) renderAccountProfile(result.profile)
    } else {
      marmotOnboardingSnapshot = await accountOperations.onboardingAction(
        action, step, revision, marmotOnboardingSnapshot.recovery_epoch
      )
    }
    marmotOnboardingPending = !marmotOnboardingSnapshot.ready
    if (marmotOnboardingPending) {
      message(action.startsWith('Use') || action.startsWith('Remove') ? 'Relay repair preview updated. Review it before approving.' : 'Account setup updated. Review the remaining steps in Settings.', true)
    } else {
      marmotDeviceState = await accountOperations.accountOverview()
      message('MarmotApp account setup is complete. Connect the account to load chats.')
    }
  } catch (error) {
    marmotAccountError = error?.message || String(error)
    try { marmotOnboardingSnapshot = await accountOperations.onboardingSnapshot() } catch {}
    marmotOnboardingPending = Boolean(marmotOnboardingSnapshot && !marmotOnboardingSnapshot.ready)
    message(marmotAccountError, true)
  } finally {
    connectionAttempt = false
    button.disabled = false
    renderMarmotDeviceStatus()
  }
})
$('cancelMarmotOnboardingEdit').addEventListener('click', () => closeMarmotOnboardingEditor())
$('marmotOnboardingEditor').addEventListener('submit', async event => {
  event.preventDefault()
  if (!marmotAccountRef || !marmotAccountOperations || !marmotOnboardingSnapshot || connectionAttempt) return
  const editor = event.currentTarget
  const action = editor.dataset.action
  const step = editor.dataset.step
  const accountOperations = marmotAccountOperations
  const edit = action === 'EditProfile'
    ? Object.fromEntries([...editor.querySelectorAll('[data-profile-field]')].map(input => [input.dataset.profileField, input.value.trim() || null]))
    : action === 'EditFollows'
      ? { follows: editor.querySelector('[data-follow-list]').value.split(/\r?\n/).map(value => value.trim()).filter(Boolean) }
      : action === 'EditDiscoveryRelays'
        ? { discovery_relays: editor.querySelector('[data-discovery-relays]').value.split(/\r?\n/).map(value => value.trim()).filter(Boolean) }
      : Object.fromEntries([...editor.querySelectorAll('[data-relay-role]')].map(input => [input.dataset.relayRole, input.value.split(/\r?\n/).map(value => value.trim()).filter(Boolean)]))
  connectionAttempt = true
  marmotAccountError = null
  const accountRef = marmotAccountRef
  const revision = marmotOnboardingSnapshot.revision
  const confirmed = action !== 'EditDiscoveryRelays' || await confirmSidebarAction({
    title: 'Change discovery sources?',
    message: 'Changing discovery sources reruns account setup now. MarmotApp may publish setup records for other steps that become ready. Review any repair proposal before approving it.',
    confirmLabel: 'Change sources'
  })
  if (!confirmed || marmotAccountRef !== accountRef || marmotOnboardingSnapshot?.revision !== revision) {
    connectionAttempt = false
    renderMarmotDeviceStatus()
    if (confirmed) message('Account setup changed while the confirmation was open. Review the latest setup step and try again.', true)
    return
  }
  renderMarmotDeviceStatus()
  try {
    marmotOnboardingSnapshot = await accountOperations.onboardingAction(
      action, step, marmotOnboardingSnapshot.revision, marmotOnboardingSnapshot.recovery_epoch, edit
    )
    marmotOnboardingPending = !marmotOnboardingSnapshot.ready
    dismissOnboardingEditor(editor)
    message('Proposal prepared. Review every field below before approving it.')
  } catch (error) {
    marmotAccountError = error?.message || String(error)
    try { marmotOnboardingSnapshot = await accountOperations.onboardingSnapshot() } catch {}
    marmotOnboardingPending = Boolean(marmotOnboardingSnapshot && !marmotOnboardingSnapshot.ready)
    message(marmotAccountError, true)
  } finally {
    connectionAttempt = false
    renderMarmotDeviceStatus()
  }
})
$('newChat').addEventListener('click', () => {
  if (!$('newChatMenu').classList.contains('hidden')) {
    closeNewChatMenu()
    return
  }
  $('newChatMenu').classList.remove('hidden')
  $('newChat').setAttribute('aria-expanded', 'true')
  $('newChatMenu').querySelector('[role="menuitem"]:not(.hidden)')?.focus()
})
$('newChatMenu').addEventListener('click', event => {
  const action = event.target.closest('[data-new-action]')?.dataset.newAction
  closeNewChatMenu()
  if (action === 'group') {
    openMainSubview('createGroupView', 'newChat')
    $('groupName').focus()
  }
  else if (action === 'chat') void openContactsPicker()
  else if (action === 'keypackage') void publishKeyPackage()
})
$('newChatMenu').addEventListener('keydown', event => {
  handleMenuKeydown(event, $('newChatMenu'), closeNewChatMenu, true)
})
let contactPickerPurpose = 'chat'
let contactsPickerReturnFocus = null
let contactAvatarObserver = null
let inviteSelectionReviewOpen = false
let inviteGroupMemberIds = []
let invitePendingRecipientIds = []
const inviteInitialAdminPubkeys = new Set()
function renderInitialAdminChoices() {
  const target = $('inviteInitialAdmins')
  target.replaceChildren()
  const enabled = contactAction === 'invite' && isMarmotAppGroup(activeGroup)
  target.classList.toggle('hidden', !enabled)
  if (!enabled) return
  let pubkeys
  try {
    pubkeys = parseInviteAddresses($('contactAddress').value, decodeContactNpub, connection?.pubkey)
  } catch { return }
  if (!pubkeys.length) return
  const heading = document.createElement('h2')
  heading.textContent = 'Review members and initial admins'
  const hint = document.createElement('p')
  hint.textContent = 'Choose invitees who should have the admin role when they join.'
  target.append(heading, hint)
  for (const pubkey of pubkeys) {
    const label = document.createElement('label')
    const checkbox = document.createElement('input')
    checkbox.type = 'checkbox'
    checkbox.value = pubkey
    checkbox.checked = inviteInitialAdminPubkeys.has(pubkey)
    checkbox.setAttribute('aria-label', `Make ${formatPubkey(pubkey)} an initial admin`)
    checkbox.addEventListener('change', () => {
      if (checkbox.checked) inviteInitialAdminPubkeys.add(pubkey)
      else inviteInitialAdminPubkeys.delete(pubkey)
    })
    const name = document.createElement('span')
    name.textContent = `${formatPubkey(pubkey)} · initial admin`
    label.append(checkbox, name)
    target.append(label)
  }
}
async function openContactsPicker(purpose = 'chat') {
  contactPickerPurpose = purpose
  inviteSelectionReviewOpen = false
  relayProfileEntries = []
  $('relayProfileSearchStatus').textContent = ''
  if (purpose === 'invite') selectedInviteContacts.clear()
  contactsPickerReturnFocus = document.activeElement
  $('contactsPickerTitle').textContent = purpose === 'invite' ? 'Choose a member to invite' : 'New chat'
  if (mainView.classList.contains('main-subview-open')) closeMainSubview()
  if (purpose === 'invite') {
    $('conversationView').classList.add('hidden')
    mainView.classList.remove('hidden')
  }
  openMainSubview('contactsPicker', 'newChat')
  $('useSelectedInviteContacts').classList.toggle('hidden', purpose !== 'invite')
  $('useSelectedInviteContacts').disabled = true
  $('directAddressForm').classList.toggle('hidden', purpose === 'invite')
  $('useSelectedInviteContacts').textContent = 'Review selected members'
  renderContactPickerStep()
  inviteGroupMemberIds = []
  invitePendingRecipientIds = []
  if (purpose === 'invite' && activeGroup && connection) {
    const session = connection
    const group = activeGroup
    try {
      const roster = await session.operations.inviteRoster(group)
      if (connection !== session || activeGroup !== group) {
        closeContactsPicker()
        return
      }
      inviteGroupMemberIds = (roster.members || []).map(member => member.member_id_hex).filter(Boolean)
      invitePendingRecipientIds = roster.pending_member_ids || []
    } catch (error) {
      closeContactsPicker()
      message(error?.message || 'The current group roster could not be checked.', true)
      return
    }
  }
  $('contactSearch').focus()
  await loadContacts(false)
}
function closeContactsPicker() {
  closeMainSubview()
  inviteSelectionReviewOpen = false
  if (contactPickerPurpose === 'invite' && activeGroup) {
    mainView.classList.add('hidden')
    $('conversationView').classList.remove('hidden')
  }
  const returnFocus = contactsPickerReturnFocus
  contactsPickerReturnFocus = null
  if (returnFocus?.isConnected && !returnFocus.closest('.hidden')) returnFocus.focus()
}
function renderContactPickerStep() {
  const reviewing = contactPickerPurpose === 'invite' && inviteSelectionReviewOpen
  $('contactsPickerTitle').textContent = reviewing
    ? 'Review members'
    : contactPickerPurpose === 'invite' ? 'Choose members to invite' : 'New chat'
  $('closeContactsPicker').setAttribute('aria-label', reviewing ? 'Back to member selection' : 'Back')
  for (const tools of $('contactsPicker').querySelectorAll('.contacts-picker-tools')) {
    tools.classList.toggle('hidden', reviewing)
  }
  $('contactsList').classList.toggle('hidden', reviewing)
  $('directAddressForm').classList.toggle('hidden', contactPickerPurpose === 'invite' || reviewing)
  $('selectedInviteReview').classList.toggle('hidden', !reviewing)
  const action = $('useSelectedInviteContacts')
  action.classList.toggle('hidden', contactPickerPurpose !== 'invite' || selectedInviteContacts.size === 0)
  action.disabled = selectedInviteContacts.size === 0
  const count = selectedInviteContacts.size
  action.textContent = reviewing
    ? `Use ${count} selected member${count === 1 ? '' : 's'}`
    : `Review ${count} selected member${count === 1 ? '' : 's'}`
  if (reviewing) renderSelectedInviteReview()
}
function renderSelectedInviteReview() {
  const target = $('selectedInviteReview')
  target.replaceChildren()
  const heading = document.createElement('h2')
  heading.textContent = 'Selected members'
  const hint = document.createElement('p')
  hint.textContent = isMarmotAppGroup(activeGroup)
    ? 'Remove anyone you do not want to invite. Choose initial admins for the group.'
    : 'Remove anyone you do not want to invite.'
  target.append(heading, hint)
  const contacts = [...contactEntries, ...relayProfileEntries]
  for (const pubkey of selectedInviteContacts.values()) {
    const key = pubkey.toLowerCase()
    const contact = contacts.find(item => String(item.pubkey || '').toLowerCase() === key)
    const profile = knownProfile(pubkey)
    const name = contact?.displayName?.trim() || contact?.name?.trim() || profile?.name || shortPubkey(pubkey)
    const row = document.createElement('div')
    row.className = 'selected-invite-row'
    const avatar = document.createElement('span')
    avatar.className = 'chat-avatar'
    setAvatar(avatar, profile, name.slice(0, 1).toUpperCase() || '•')
    const copy = document.createElement('span')
    copy.className = 'selected-invite-copy'
    const label = document.createElement('strong')
    label.textContent = name
    const address = document.createElement('code')
    address.textContent = formatPubkey(pubkey)
    copy.append(label, address)
    row.append(avatar, copy)
    if (isMarmotAppGroup(activeGroup)) {
      const adminLabel = document.createElement('label')
      adminLabel.className = 'selected-invite-admin'
      const admin = document.createElement('input')
      admin.type = 'checkbox'
      admin.checked = inviteInitialAdminPubkeys.has(key)
      admin.setAttribute('aria-label', `Make ${name} an initial admin`)
      admin.addEventListener('change', () => {
        if (admin.checked) inviteInitialAdminPubkeys.add(key)
        else inviteInitialAdminPubkeys.delete(key)
      })
      const adminText = document.createElement('span')
      adminText.textContent = 'Admin'
      adminLabel.append(admin, adminText)
      row.append(adminLabel)
    }
    const remove = document.createElement('button')
    remove.type = 'button'
    remove.className = 'text-button'
    remove.textContent = 'Remove'
    remove.setAttribute('aria-label', `Remove ${name} from selected members`)
    remove.addEventListener('click', () => {
      selectedInviteContacts.delete(key)
      inviteInitialAdminPubkeys.delete(key)
      renderContactPickerStep()
    })
    row.append(remove)
    target.append(row)
  }
}
let contactEntries = []
let relayProfileEntries = []
async function loadContacts(refresh) {
  const list = $('contactsList')
  list.replaceChildren()
  const loading = document.createElement('div')
  loading.className = 'contacts-empty'
  loading.textContent = refresh ? 'Refreshing contacts…' : 'Loading contacts…'
  list.append(loading)
  try {
    let state = refresh ? await ncc.contacts.refresh() : await ncc.contacts.state()
    if (!state?.list) state = await ncc.contacts.refresh()
    contactEntries = Array.isArray(state?.list?.contacts) ? state.list.contacts : []
    renderContactChoices($('contactSearch').value)
  } catch (error) {
    list.replaceChildren()
    const empty = document.createElement('div')
    empty.className = 'contacts-empty'
    empty.textContent = error?.message || 'Contacts could not be loaded.'
    list.append(empty)
  }
}

$('searchRelayProfiles').addEventListener('click', async () => {
  const session = connection
  const term = $('contactSearch').value.trim()
  if (!session || !term) {
    $('relayProfileSearchStatus').textContent = 'Enter a name or profile detail to search.'
    return
  }
  const button = $('searchRelayProfiles')
  button.disabled = true
  button.textContent = 'Searching…'
  $('relayProfileSearchStatus').textContent = 'Searching public profile metadata on the account relays…'
  try {
    const events = await ncc.nostr.requestEvents(session.relays, [{ kinds: [0], search: term, limit: 50 }])
    if (connection !== session || $('contactSearch').value.trim() !== term) return
    const currentMembers = contactPickerPurpose === 'invite'
      ? [...inviteGroupMemberIds, ...invitePendingRecipientIds]
      : []
    relayProfileEntries = projectProfileSearchResults(events, [session.pubkey, ...currentMembers])
    renderContactChoices(term)
    $('relayProfileSearchStatus').textContent = relayProfileEntries.length
      ? `${relayProfileEntries.length} profile result${relayProfileEntries.length === 1 ? '' : 's'} added. Relay search support varies.`
      : 'No profile results. Relay search support varies; you can still paste an npub.'
  } catch (error) {
    if (connection === session) $('relayProfileSearchStatus').textContent = `Relay search unavailable: ${error?.message || String(error)}`
  } finally {
    button.disabled = false
    button.textContent = 'Find profiles on relays'
  }
})

function renderContactChoices(query = '') {
  const list = $('contactsList')
  contactAvatarObserver?.disconnect()
  contactAvatarObserver = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue
      const avatar = entry.target.querySelector('.chat-avatar')
      const pubkey = entry.target.dataset.pubkey
      contactAvatarObserver.unobserve(entry.target)
      void profileFor(pubkey).then(profile => {
        if (avatar?.isConnected) setAvatar(avatar, profile, entry.target.dataset.fallback || '•')
      })
    }
  }, { root: list, rootMargin: '80px 0px' })
  list.replaceChildren()
  const term = query.trim().toLocaleLowerCase()
  const eligibleKeys = contactPickerPurpose === 'invite'
    ? new Set(filterInvitePubkeys(contactEntries.map(contact => contact.pubkey), [...inviteGroupMemberIds, ...invitePendingRecipientIds], connection?.pubkey).eligible)
    : null
  const combined = new Map()
  for (const contact of [...contactEntries, ...relayProfileEntries]) {
    const key = String(contact.pubkey || '').toLowerCase()
    if (key && !combined.has(key)) combined.set(key, contact)
  }
  const matchingContacts = [...combined.values()].filter(contact => [contact.displayName, contact.name, contact.nip05, contact.pubkey].some(value => String(value || '').toLocaleLowerCase().includes(term)))
  const matches = eligibleKeys ? matchingContacts.filter(contact => eligibleKeys.has(String(contact.pubkey).toLowerCase())) : matchingContacts
  if (!matches.length) {
    const empty = document.createElement('div')
    empty.className = 'contacts-empty'
    empty.textContent = contactPickerPurpose === 'invite' && matchingContacts.length
      ? 'Matching contacts are already members or have an outstanding invitation.'
      : contactEntries.length ? 'No matching contacts.' : contactPickerPurpose === 'invite'
      ? 'No contacts found. Follow someone to add them from contacts.'
      : 'No contacts found. Follow someone or enter their npub below.'
    list.append(empty)
    return
  }
  for (const contact of matches.slice(0, 200)) {
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'contact-choice'
    const avatar = document.createElement('span')
    avatar.className = 'chat-avatar'
    const name = contact.displayName?.trim() || contact.name?.trim() || contact.nip05?.trim() || shortPubkey(contact.pubkey)
    setAvatar(avatar, null, name.slice(0, 1).toUpperCase())
    const copy = document.createElement('span')
    copy.className = 'contact-choice-copy'
    const strong = document.createElement('strong')
    strong.textContent = name
    const small = document.createElement('small')
    small.textContent = contact.nip05 || shortPubkey(contact.pubkey)
    copy.append(strong, small)
    button.append(avatar, copy)
    button.dataset.pubkey = contact.pubkey
    button.dataset.fallback = name.slice(0, 1).toUpperCase()
    if (contactPickerPurpose === 'invite') {
      const selected = selectedInviteContacts.has(contact.pubkey.toLowerCase())
      button.setAttribute('aria-pressed', String(selected))
      button.classList.toggle('contact-choice-selected', selected)
    }
    contactAvatarObserver.observe(button)
    button.addEventListener('click', () => {
      if (contactPickerPurpose === 'invite') {
        const key = contact.pubkey.toLowerCase()
        if (selectedInviteContacts.has(key)) selectedInviteContacts.delete(key)
        else selectedInviteContacts.set(key, contact.pubkey)
        renderContactPickerStep()
        renderContactChoices($('contactSearch').value)
      } else {
        void startDirectChat(contact.pubkey, name, button)
      }
    })
    list.append(button)
  }
}
$('useSelectedInviteContacts').addEventListener('click', () => {
  if (!inviteSelectionReviewOpen) {
    if (!selectedInviteContacts.size) return
    inviteSelectionReviewOpen = true
    renderContactPickerStep()
    $('contactsPicker').focus()
    return
  }
  const selected = [...selectedInviteContacts.values()]
  if (!selected.length) return
  $('contactAddress').value = mergeInviteSelections($('contactAddress').value, selected)
  $('contactAddress').placeholder = `${selected.length} member${selected.length === 1 ? '' : 's'} selected · review before inviting`
  closeContactsPicker()
  $('contactAddress').focus()
  renderInitialAdminChoices()
  message(`${selected.length} member${selected.length === 1 ? '' : 's'} added. Review the addresses before inviting.`)
})
async function startDirectChat(address, name, button = null) {
  if (!connection) { message('Connect your browser account first.', true); return }
  let pubkey
  try { pubkey = decodeContactNpub(address) }
  catch (error) { message(error?.message || String(error), true); return }
  if (!name || name === 'New chat') name = `Chat · ${shortPubkey(pubkey)}`
  const existing = groups.find(group => {
    const members = group.instance?.snapshot?.members || []
    return members.length === 2 && members.includes(connection.pubkey) && members.includes(pubkey)
  })
  if (existing) {
    closeContactsPicker()
    await openGroup(existing)
    return
  }
  if (button) button.disabled = true
  $('contactsList').setAttribute('aria-busy', 'true')
  try {
    message(`Starting an encrypted chat with ${name}.`)
    const groupId = (await connection.operations.startDirectConversation(pubkey, name, connection.relays)).group_id_hex
    closeContactsPicker()
    await refreshGroups()
    const entry = groups.find(item => item.idStr.toLowerCase() === String(groupId).toLowerCase())
    if (entry) await openGroup(entry)
    message(`Chat started with ${name}.`)
  } catch (error) { message(error?.message || String(error), true) }
  finally {
    $('contactsList').removeAttribute('aria-busy')
    if (button) button.disabled = false
  }
}
$('closeContactsPicker').addEventListener('click', () => {
  if (inviteSelectionReviewOpen) {
    inviteSelectionReviewOpen = false
    renderContactPickerStep()
    $('contactSearch').focus()
  } else closeContactsPicker()
})
$('refreshContacts').addEventListener('click', () => void loadContacts(true))
$('contactSearch').addEventListener('input', event => renderContactChoices(event.target.value))
$('directAddressForm').addEventListener('submit', event => {
  event.preventDefault()
  const address = $('directAddress').value.trim()
  if (!address) return
  void startDirectChat(address, 'New chat')
})
$('cancelCreateGroup').addEventListener('click', () => {
  if ($('createGroupButton').disabled) return
  closeMainSubview()
})
$('createGroupForm').addEventListener('submit', async event => {
  event.preventDefault()
  if (!connection) { message('Connect your browser account first.', true); return }
  const name = $('groupName').value.trim()
  if (!name) { message('Enter a group name.', true); return }
  const initialPhoto = $('groupInitialImage').files?.[0]
  if (initialPhoto && (!['image/jpeg', 'image/png', 'image/webp'].includes(initialPhoto.type) || initialPhoto.size > 5 * 1024 * 1024)) {
    message('Choose a JPEG, PNG or WebP image smaller than 5 MB.', true)
    return
  }
  $('createGroupButton').disabled = true
  let photoWarning = ''
  try {
    message(`Creating “${name}”.`)
    let initialImage = null
    if (initialPhoto) {
      const bytes = new Uint8Array(await initialPhoto.arrayBuffer())
      try { initialImage = { plaintext_base64: bytesToBase64(bytes), media_type: initialPhoto.type } }
      finally { bytes.fill(0) }
    }
    const created = await connection.operations.createGroup(
      name,
      $('groupDescription').value,
      Number($('groupRetention').value),
      initialImage,
      {
        relays: connection.relays,
        blossomReady: connection.blossomReady,
        blossomServers: connection.blossomServers
      }
    )
    const groupId = created.group_id_hex
    photoWarning = created.photo_warning || ''
    if (!groupId) throw new Error('MarmotApp did not create the group. Check member readiness and try again.')
    closeMainSubview()
    $('groupDescription').value = ''
    $('groupRetention').value = '0'
    $('groupInitialImage').value = ''
    await refreshGroups()
    const entry = groups.find(item => item.idStr.toLowerCase() === String(groupId).toLowerCase())
    if (entry) await openGroup(entry)
    message(photoWarning ? `Group created, but its photo could not be set: ${photoWarning}. You can retry in group settings.` : 'Group created.', Boolean(photoWarning))
  } catch (error) { message(error?.message || String(error), true) }
  finally { $('createGroupButton').disabled = false }
})
$('backConversation').addEventListener('click', () => {
  if ($('conversationView').classList.contains('conversation-subview-open')) {
      closeConversationSubview()
    return
  }
  leaveComposer()
  $('conversationView').classList.add('hidden')
  if (retentionRefreshTimeout) clearTimeout(retentionRefreshTimeout)
  retentionRefreshTimeout = null
  activeGroup = null
  clearReplyTarget()
  showMain()
})
$('plusButton').addEventListener('click', async () => {
  const menu = $('composerMenu')
  const open = menu.classList.toggle('hidden') === false
  $('plusButton').setAttribute('aria-expanded', String(open))
  const mediaActions = [$('addMediaButton'), $('addFileButton')]
  const mediaHint = $('mediaUnavailableHint')
  mediaHint.textContent = 'This group’s settings allow text only.'
  mediaHint.classList.add('hidden')
  if (!open) return
  if (!activeGroup || !isMarmotAppGroup(activeGroup)) {
    mediaActions.forEach(button => button.classList.remove('hidden'))
    menu.querySelector('[role="menuitem"]:not(.hidden)')?.focus()
    return
  }
  mediaActions.forEach(button => button.classList.add('hidden'))
  menu.querySelector('[role="menuitem"]:not(.hidden)')?.focus()
  const session = connection
  const group = activeGroup
  try {
    const details = await connection.operations.groupDetails(activeGroup)
    if (connection !== session || activeGroup !== group || menu.classList.contains('hidden')) return
    if (details.media_enabled) mediaActions.forEach(button => button.classList.remove('hidden'))
    else mediaHint.classList.remove('hidden')
  } catch (error) {
    if (connection === session && activeGroup === group && !menu.classList.contains('hidden')) {
      mediaHint.textContent = 'Could not check this group’s media settings.'
      mediaHint.classList.remove('hidden')
    }
    console.debug('[white-noise] MarmotApp media capability unavailable:', error?.message || error)
  }
})
$('composerMenu').addEventListener('keydown', event => {
  handleMenuKeydown(event, $('composerMenu'), closeComposerMenu, true)
})
$('selectMessagesButton').addEventListener('click', enterMessageSelection)
$('exitMessageSelection').addEventListener('click', () => exitMessageSelection())
$('copySelectedMessages').addEventListener('click', () => void copySelectedMessages())
$('forwardSelectedMessages').addEventListener('click', openForwardSelectedMessages)
$('forwardTargetList').addEventListener('change', () => {
  $('confirmForwardSelectedMessages').disabled = !$('forwardTargetList').querySelector('input:checked')
})
$('forwardTargetSearch').addEventListener('input', event => filterForwardTargets(event.currentTarget.value))
$('cancelForwardSelectedMessages').addEventListener('click', () => {
  if (forwardSelectionSending) return
  forwardSelectionSnapshot = null
  closeConversationSubview()
})
$('confirmForwardSelectedMessages').addEventListener('click', () => void sendForwardedMessages())
$('infoSelectedMessage').addEventListener('click', showSelectedMessageInfo)
$('copySelectedMessageId').addEventListener('click', () => void copySelectedMessageId())
$('closeSelectedMessageInfo').addEventListener('click', () => closeModal('selectedMessageInfoDialog'))
$('cancelSidebarActionConfirm').addEventListener('click', () => finishSidebarActionConfirmation(false))
$('confirmSidebarAction').addEventListener('click', () => finishSidebarActionConfirmation(true))
$('saveSelectedAttachments').addEventListener('click', () => void saveSelectedAttachments())
$('replyToSelectedMessage').addEventListener('click', replyToSelectedMessage)
$('inviteContactButton').addEventListener('click', () => {
  closeComposerMenu()
  openContactTask('invite')
})
$('shareContactButton').addEventListener('click', () => {
  closeComposerMenu()
  openContactTask('share')
})
$('chooseInviteContact').addEventListener('click', () => void openContactsPicker('invite'))
function chooseAttachments(accept = '') {
  closeComposerMenu()
  const input = $('attachmentInput')
  input.accept = accept
  input.click()
}
$('addMediaButton').addEventListener('click', () => chooseAttachments('image/*,video/*'))
$('addFileButton').addEventListener('click', () => chooseAttachments())
$('attachmentInput').addEventListener('change', event => {
  addAttachments(event.currentTarget.files || [])
  event.currentTarget.value = ''
  event.currentTarget.accept = ''
})
$('composer').addEventListener('paste', event => {
  const files = filesFromClipboard(event.clipboardData)
  if (!files.length) return
  event.preventDefault()
  addAttachments(files)
})
$('cancelInvite').addEventListener('click', cancelContactTask)
$('cancelReply').addEventListener('click', clearReplyTarget)
$('createPollButton').addEventListener('click', () => {
  closeComposerMenu()
  $('pollForm').reset()
  $('pollOptions').replaceChildren()
  addPollOption('Option 1')
  addPollOption('Option 2')
  openConversationSubview('pollCreateView', 'plusButton')
  $('pollQuestion').focus()
})
$('addPollOption').addEventListener('click', () => addPollOption())
$('cancelPoll').addEventListener('click', closeConversationSubview)
$('pollForm').addEventListener('submit', async event => {
  event.preventDefault()
  if (!connection || !activeGroup) { message('Open a group and connect your browser account first.', true); return }
  const button = $('pollForm').querySelector('button[type="submit"]')
  const options = [...$('pollOptions').querySelectorAll('input')].map(input => input.value)
  button.disabled = true
  try {
    await connection.operations.createPoll(activeGroup, $('pollQuestion').value, options, $('pollType').value)
    closeConversationSubview()
    await showMessages()
    message('Poll posted.')
  } catch (error) { message(error?.message || String(error), true) }
  finally { button.disabled = false }
})
$('inviteForm').addEventListener('submit', async event => {
  event.preventDefault()
  const button = $('inviteForm').querySelector('button[type="submit"]')
  if (!connection || !activeGroup) return
  const submissionSession = connection
  const submissionGroup = activeGroup
  button.disabled = true
  try {
    let outcome
    let pubkeys = parseInviteAddresses($('contactAddress').value,
      address => decodeContactNpub(address), connection.pubkey)
    if (contactAction === 'share') {
      await submissionSession.operations.shareContacts(submissionGroup, pubkeys)
      if (connection !== submissionSession || activeGroup !== submissionGroup) return
      $('contactAddress').value = ''
      $('contactAddress').placeholder = 'Paste one or more profile addresses'
      closeConversationSubview()
      await showMessages()
      message(`${pubkeys.length} contact${pubkeys.length === 1 ? '' : 's'} shared.`)
      return
    }
    if (contactAction === 'invite') {
      const roster = await submissionSession.operations.inviteRoster(submissionGroup)
      if (connection !== submissionSession || activeGroup !== submissionGroup) return
      const excludedMembers = [
        ...(roster.members || []).map(member => member.member_id_hex),
        ...(roster.pending_member_ids || [])
      ]
      const filtered = filterInvitePubkeys(pubkeys, excludedMembers, connection.pubkey)
      pubkeys = filtered.eligible
      if (filtered.skipped.length) message(`${filtered.skipped.length} existing member${filtered.skipped.length === 1 ? '' : 's'} or outstanding invitation${filtered.skipped.length === 1 ? ' was' : 's were'} removed from the invitation list.`)
      if (!pubkeys.length) {
        message('Every selected contact is already a member or has an outstanding invitation.', true)
        return
      }
    }
    const initialAdmins = isMarmotAppGroup(submissionGroup)
      ? pubkeys.filter(pubkey => inviteInitialAdminPubkeys.has(pubkey))
      : []
    message(`Finding invitations for ${pubkeys.length} contact${pubkeys.length === 1 ? '' : 's'}…`)
    const inviteSession = submissionSession
    const inviteGroup = submissionGroup
    outcome = await inviteSession.operations.inviteMembers(inviteGroup, pubkeys, initialAdmins)
    if (connection !== inviteSession || activeGroup !== inviteGroup) return
    const isRustInvite = isMarmotAppGroup(inviteGroup)
    const rows = isRustInvite
      ? projectMemberInviteOutcomes(outcome, pubkey => formatPubkey(pubkey))
      : projectMemberInviteOutcomes({ outcomes: outcome?.outcomes || [] }, formatPubkey)
    renderInviteOutcomeResults(rows)
    if (isRustInvite) {
      const summary = summarizeMemberInvites(outcome, pubkey => formatPubkey(pubkey))
      message(summary.text, summary.error, summary.warning)
      await refreshGroups()
      if (connection !== inviteSession || activeGroup !== inviteGroup) return
      try { await refreshInviteDeliveryStatus(inviteGroup) } catch (error) {
        console.warn('[white-noise] invitation delivery status could not be loaded', error?.message || error)
      }
    } else {
      const summary = summarizeCompatibilityInvites(outcome?.outcomes || [], formatPubkey)
      message(summary.text || 'Invite delivery could not be confirmed.', summary.error, summary.warning)
      await refreshGroups()
    }
  } catch (error) { message(error?.message || String(error), true) }
  finally { button.disabled = false }
})

function renderInviteOutcomeResults(rows) {
  const target = $('inviteOutcomeResults')
  target.replaceChildren()
  const heading = document.createElement('h2')
  heading.textContent = 'Invitation results'
  target.append(heading)
  if (!rows.length) {
    const empty = document.createElement('p')
    empty.textContent = 'The runtime returned no per-contact outcome. Check group details before retrying.'
    target.append(empty)
  }
  for (const item of rows) {
    const row = document.createElement('div')
    row.className = 'invite-outcome-row'
    const title = document.createElement('strong')
    title.textContent = `${item.account || 'Contact'} · ${item.status}`
    const detail = document.createElement('p')
    detail.textContent = item.detail
    row.append(title, detail)
    target.append(row)
  }
  target.classList.remove('hidden')
}
$('sendButton').addEventListener('click', () => {
  const text = $('composer').value.trim()
  if ((!text && !pendingAttachments.length) || !activeGroup || !connection) return
  // Everything the message needs is taken now, because the open chat can change
  // before sending finishes.
  const chat = activeGroup
  outbox.submit(chat.idStr, { text, reply: replyTarget, attachments: [...pendingAttachments], group: chat, session: connection })
  $('composer').value = ''
  pendingAttachments = []
  renderPendingAttachments()
  clearReplyTarget()
  drafts.delete(chat.idStr)
  followLatest = true
  void showMessages()
})

async function deliverMessage(entry) {
  const { session, group, text, reply, attachments } = entry
  if (connection !== session) throw new Error('The account changed before this could be sent.')
  return session.operations.sendMessage(group, text, reply, attachments, id => { entry.rumorId = id })
}

function messageSent(entry, result) {
  if (!result.saved && entry.attachments.length) message('MarmotApp did not return a message id. Check the chat before retrying.', true)
  else if (!result.saved) message(`Message sent to ${entry.group.name}, but it could not be saved on this device.`, true)
  else if (entry.attachments.length && result.acceptDisposition === 'accepted_pending') message('Attachment queued in MarmotApp; relay delivery is pending.')
  else if (entry.attachments.length && result.acceptDisposition === 'completion_unknown') message('MarmotApp could not confirm attachment delivery. Check the chat before retrying.', true)
  else if (entry.attachments.length && result.acceptDisposition === 'published') message(`Attachment sent; ${result.published} relay${result.published === 1 ? '' : 's'} accepted it.`)
  else message(entry.reply ? 'Reply sent.' : entry.attachments.length ? 'Attachment sent.' : 'Message sent.')
  if (activeGroup?.idStr === entry.chatId) void showMessages()
}

async function messageFailed(entry) {
  // The library may already have saved it. That copy stays, since a relay could have
  // received it, but it is marked so it does not look sent.
  let saved = false
  if (entry.rumorId && connection === entry.session) {
    try {
      saved = await entry.session.operations.containsMessage(entry.group, entry.rumorId)
      if (saved && !isMarmotAppGroup(entry.group)) await setUnconfirmed(entry.session, entry.rumorId, true)
    } catch (error) { console.warn('[white-noise] could not check a failed message', error) }
    if (connection !== entry.session) return
  }
  const open = composerChatId === entry.chatId
  const current = open ? readComposer() : drafts.get(entry.chatId)
  // The saved copy takes the place of the pending row.
  if (saved) outbox.discard(entry.key)
  // Put it back in its own chat unless something else has been written there since.
  if (!hasDraft(current)) {
    outbox.discard(entry.key)
    drafts.set(entry.chatId, { text: entry.text, reply: entry.reply, attachments: [...entry.attachments] })
    if (open) showDraft(entry.chatId)
  }
  message(`${saved ? `No relay confirmed your message to ${entry.group.name}.` : `Not sent to ${entry.group.name}.`} ${entry.error}`, true)
  if (activeGroup?.idStr === entry.chatId) void showMessages()
}
$('composer').addEventListener('keydown', event => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); $('sendButton').click() } })
$('saveButton').addEventListener('click', async () => {
  const relays = $('relayInput').value.split(/\r?\n/).map(value => value.trim()).filter(Boolean)
  if (!relays.length || !relays.every(value => /^wss:\/\//i.test(value))) { message('Relay addresses must start with wss://.', true); return }
  const normalizedRelays = [...new Set(relays.map(value => {
    const url = new URL(value)
    if (url.protocol !== 'wss:' || !['relay.eu.whitenoise.chat', 'relay.us.whitenoise.chat', 'relay.damus.io', 'relay.primal.net', 'relay.ditto.pub', 'nos.lol'].includes(url.hostname) || url.port || url.username || url.password || url.pathname !== '/' || url.search || url.hash) throw new Error(`Relay host is not permitted by this prototype: ${url.hostname}`)
    return url.toString().replace(/\/$/, '')
  }))]
  const keyPackageEncoding = $('keyPackageEncoding').value === 'mdk08-raw' ? 'mdk08-raw' : 'framed'
  const fallbackRelays = withWhiteNoiseFallbacks(normalizedRelays)
  let relayOutcome = null
  if (connection) {
    if (connection.accountRef && !sameRelays(connection.relays, normalizedRelays)) marmotUpdateGeneration += 1
    try {
      relayOutcome = await connection.operations.applyRelaySettings({
        previousRelays: connection.relays,
        relays: normalizedRelays,
        fallbackRelays,
        live: liveConnection,
        inviteListener: connection.inviteListener
      })
    }
    catch (error) {
      if (connection.accountRef) void watchMarmotAppUpdates(connection)
      message(error?.message || String(error), true)
      return
    }
  }
  await chrome.storage.local.set({ relays: normalizedRelays, relaysConfigured: true, keyPackageEncoding })
  window.__NCC_WHITE_NOISE_KEY_PACKAGE_ENCODING__ = keyPackageEncoding
  selectedRelays = normalizedRelays
  if (connection && relayOutcome) {
    liveConnection = relayOutcome.live
    connection = {
      ...connection,
      relays: selectedRelays,
      fallbackRelays,
      live: relayOutcome.live,
      inviteListener: relayOutcome.inviteListener
    }
    if (relayOutcome.refreshGroupWatcher) {
      groupWatchStop?.()
      watchClient(connection)
    }
    await refreshGroups()
    await refreshInvites()
    if (relayOutcome.refreshAccountWatcher) void watchMarmotAppUpdates(connection)
    if (relayOutcome.refreshDeviceLinkState) await refreshDeviceLinkState()
    message(relayOutcome.summary, relayOutcome.error)
  } else message('Relay list saved. It will be used when you connect your browser account.')
})
$('relayInput').setAttribute('placeholder', 'Primary relays, one per line. White Noise EU/US are selected by default.')
$('search').addEventListener('input', debounce(() => renderGroups($('search').value)))
async function initialize() {
  const { connectedSignerPubkey } = await chrome.storage.local.get('connectedSignerPubkey')
  if (connectedSignerPubkey) await connect()
  else await load()
}

void initialize()
