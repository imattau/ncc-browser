import { coalesce, createOutbox, createKeyedList, QUICK_REACTIONS, reactionLabel, getMediaAttachments, getMediaAttachmentOutcomes, formatPubkey, decodeContactNpub, encodeContactNpub, recovery, verifyEvent } from './panel-runtime.bundle.js'
import { filesFromClipboard } from './clipboard-files.js'
import { resolveAccountDiscoveryRelays } from './account-discovery-relays.js'
import { resolveAccountOnboardingRelays } from './account-onboarding-relays.js'
import { normalizeRelayUrl } from './relay-url.js'
import { createProfileLookupCache, retryProfileDiscovery } from './profile-cache.js'
import { connectCompatibilitySession, connectMarmotAppAccount, createMarmotAppSession, createMarmotUiOperations, refreshOptionalAccountMetadata } from './marmot-app-session.js'
import { localDayKey } from './timeline-presentation.js'
import { parseInviteAddresses } from './invite-input.js'
import { inviteDeliveryStateLabel, projectMemberInviteOutcomes, summarizeCompatibilityInvites, summarizeMemberInvites } from './invite-outcome.js'
import { messageDeliveryCopy } from './message-delivery-copy.js'
import { normalizeMarmotAcceptDisposition } from './marmot-accept-disposition.js'
import { runFencedOnboardingAction } from './onboarding-operation.js'
import { createLatestRequestFence } from './latest-request-fence.js'
import { groupRelayListFromInput, sameRelaySet } from './group-relay-input.js'
import { applyThemeMode as setDocumentThemeMode, normalizeThemeMode } from './theme-mode.js'
import { saveDesktopNotifications } from './desktop-notifications.js'
import { isWithinMessageRetention, nextTimelineExpiry, retainTimelineRows } from './message-retention.js'
import { hasOptimisticPendingSend, marmotLatestMessageDeliveryByGroup, marmotPresentationTitle, pendingMarmotMessageIds, pendingSendForChat, projectCompatibilityChat, projectMarmotAppChat, rememberPendingSend } from './chat-list-projection.js'
import { parseFolderParticipantInput } from './folder-participant-input.js'
import { attachmentSelectionNotice, isAttachmentSelectionNotice, MAX_ATTACHMENT_BYTES, MAX_COMPATIBILITY_ATTACHMENT_BYTES, selectAttachmentsWithinBudget } from './attachment-limits.js'
import { mountSmartFolderTreeEditor } from './smart-folder-editor.js'
import { smartFolderFilterCanUseRustQuery, smartFolderFilterReferences } from './smart-folder-filter.js'
import { createMobileChatRow } from './mobile-chat-row.js'
import { renderMobileProfileAvatar } from './mobile-profile-avatar.js'
import { createMobileMessageItem } from './mobile-message-item.js'
import { renderMobileInviteInbox } from './mobile-invite-inbox.js'
import { mountMobileComposerShelf } from './mobile-composer-shelf.js'
import { mountMobileComposerMenu } from './mobile-composer-menu.js'
import { mountMobileComposerField } from './mobile-composer-field.js'
import { renderMobileReplyPreview } from './mobile-reply-preview.js'
import { renderMobileReactionControls, renderMobileReactionDetails } from './mobile-reaction-controls.js'
import { renderMobilePollCard } from './mobile-poll-card.js'
import { comparePollVoteCursor, createMobilePollVotesPager, renderMobilePollVotesContent } from './mobile-poll-votes.js'
import { renderMobileGroupMember } from './mobile-group-member.js'
import { mountMobileGroupDetailsView, mountMobileGroupMemberList, renderMobileGroupDetails } from './mobile-group-details.js'
import { mountMobileGroupSettingsView, mountMobileGroupSettingsForm, resetMobileGroupPhotoEditor, bindMobileGroupPhotoEditor, selectMobileGroupRetention, setMobileGroupRelayEditorAvailable } from './mobile-group-settings.js'
import { createMobileSharedMediaCard, handleMobileSharedMediaTabKeydown, mountMobileSharedMediaView, renderMobileSharedMediaFailure, renderMobileSharedMediaItems, renderMobileSharedMediaLoading, renderMobileSharedMediaPagination, selectMobileSharedMediaTab } from './mobile-shared-media.js'
import { hideMobileInviteReview, mountMobileInviteReview, projectMobileInviteReview, renderMobileInviteReview, showMobileInviteReview } from './mobile-invite-review.js'
import { mountMobilePollCreateView, mountMobilePollCreateForm } from './mobile-poll-create.js'
import { mountMobileCreateGroupForm } from './mobile-create-group.js'
import { renderMobileSelectedInviteReview } from './mobile-selected-invite-review.js'
import { mountMobileGroupMenu, renderMobileGroupMenu } from './mobile-group-menu.js'
import { mountMobileMessageSelectionToolbar, renderMobileMessageSelectionToolbar, renderMobileSelectedMessageInfo } from './mobile-message-selection-toolbar.js'
import { mountMobileAdminHandoffDialog, renderMobileAdminHandoff } from './mobile-admin-handoff.js'
import { isWelcomeRetryUnavailableError, mountMobileInviteDeliveryStatus, projectMobileInviteDeliveryStatus, renderMobileInviteDeliveryStatus } from './mobile-invite-delivery.js'
import { collectMobileOnboardingEdit, inboxRelayRepublishSuccessMessage, mergeMobileLinkedDeviceRoster, mobileAccountSetupFailureMessage, mountMobileAccountSettings, onboardingEditorProposal, renderMobileAccountDeviceSummary, renderMobileDeviceLinkState, renderMobileLinkedDevices, renderMobileOnboardingEditorFields, renderMobileOnboardingProposal } from './mobile-account-settings.js'
import { mountMobileRecoverySettings, mountMobileRestoreConfirmation } from './mobile-recovery-settings.js'
import { mountMobileChatSettings, renderMobileMutedChats } from './mobile-chat-settings.js'
import { mobileConnectionStatusLabel, renderMobileOnboardingStatus, shouldOfferOptionalMetadataRefresh } from './mobile-onboarding-status.js'
import { renderMobileContactCard } from './mobile-contact-card.js'
import { renderMobileMessageAttachments, appendMobileAttachmentPreview } from './mobile-message-attachments.js'
import { mountMobileChatGestureSettings, normalizeChatSwipeActions, renderMobileChatGestureSettings, wrapMobileChatRow } from './mobile-chat-swipe.js'
import { renderMobileInitialAdminChoices, renderMobileInviteOutcomeResults } from './mobile-invite-selection.js'
import { mountMobileForwardMessagesView, mountMobileForwardMessages, renderMobileForwardTargets, filterMobileForwardTargets } from './mobile-forward-messages.js'
import { mountMobileInviteForm } from './mobile-invite-form.js'
import { mountMobileContactPicker, renderMobileContactChoices, renderMobileContactPickerStep, renderMobileContactLoading, renderMobileContactFailure } from './mobile-contact-picker.js'
import { mountMobileConversationHeader } from './mobile-conversation-header.js'
import { mountMobileChatHomeHeader } from './mobile-chat-home-header.js'
import { createMobileChatSearch } from './mobile-chat-search.js'
import { mountMobileSettingsView } from './mobile-settings-view.js'
import { createMobileSettingsSearch } from './mobile-settings-search.js'
import { mountMobileChatHomeScreens, renderMobileChatList } from './mobile-chat-home-screens.js'
import { createMobileFolderEditor, mountMobileFolderAssignmentDialog, mountMobileFolderManagerView, renderMobileFolderAssignmentOptions, renderMobileFolderBar, renderMobileFolderManagerList } from './mobile-folder-manager.js'
import { createMobileModalController, handleMobileModalKeydown, mountMobileSidebarDialogs } from './mobile-dialogs.js'
import { renderMobileAccountConnectButtons } from './mobile-account-connect.js'
import { captureSettingsOrigin, restoreSettingsOrigin as restoreMobileSettingsOrigin, showChatHomeView, showSettingsView } from './mobile-settings-navigation.js'
import { closeMobileSubview, openMobileSubview } from './mobile-view-navigation.js'
import { bindMobileMenuOutsideDismissal, closeMobileMenu, handleMobileMenuKeydown, openMobileMenu } from './mobile-menus.js'
import { projectMobileTimeline } from './mobile-timeline-screen.js'
import { bindMobileTimelineScroll } from './mobile-timeline-scroll.js'
import { chatMatchesFolder, missingDefaultFolders, normalizeFolderRule, removeDeletedFolderAssignment, restoreDefaultFolders, sortChatsForFolder, visibleChatFolders } from './folder-projection.js'
import { isReceivedMessage } from './unread-message.js'
import { memberMatchesSearch } from './group-member-search.js'
import { filterInvitePubkeys, mergeInviteSelections } from './invite-selection.js'
import { projectProfileSearchResults } from './profile-search.js'
import { canCheckInboxRelays, inboxCheckAvailabilityMessage, queryInboxGiftWrapSummary } from './inbox-welcome-diagnostic.js'
import { nextPollClosingTime, projectPollView } from './poll-projection.js'
import { dismissOnboardingEditor, onboardingEditorDraftChanged, snapshotOnboardingEditorDraft } from './onboarding-editor-draft.js'
import { stopSharedMediaPlayback } from './shared-media-lifecycle.js'
import { assignPhotoUrl, consumeMediaDownloadResults, createPhotoRequestGate, isMediaUrlInUse, pruneMediaUrlCache, releasePhotoTarget, replacePhotoCacheEntry } from './media-download-lifecycle.js'
import { scrollBehaviorForMotionPreference } from './motion-preference.js'
import { createAccountInboxRelayPublisher, createInboxRelayRetry } from './inbox-relay-retry.js'
import { canReconnectInboxRelays, isCurrentInboxRelayOperation, loadInboxRelayCheck, selectUnavailableInboxRelays, shouldOfferInboxRelayReconnect, summarizeInboxRelayReconnect } from './inbox-relay-reconnect.js'
import { copyIdentityValue } from './identity-copy.js'
const defaults = { relays: ['wss://relay.eu.whitenoise.chat', 'wss://relay.us.whitenoise.chat'], desktopNotifications: false, keyPackageEncoding: 'framed', themeMode: 'system', chatSwipeActions: { left: 'off', right: 'off' } }
const previousDefaults = [
  ['wss://relay.damus.io', 'wss://relay.primal.net', 'wss://nos.lol'],
  ['wss://relay.damus.io', 'wss://nos.lol'],
  ['wss://relay.eu.whitenoise.chat', 'wss://relay.us.whitenoise.chat', 'wss://relay.damus.io', 'wss://relay.primal.net', 'wss://relay.ditto.pub'],
  ['wss://relay.damus.io', 'wss://relay.primal.net', 'wss://relay.ditto.pub', 'wss://relay.eu.whitenoise.chat', 'wss://relay.us.whitenoise.chat']
]
const WHITE_NOISE_FALLBACK_RELAYS = ['wss://relay.eu.whitenoise.chat', 'wss://relay.us.whitenoise.chat']
const $ = (id) => document.getElementById(id)
const mobileModalController = createMobileModalController({ findById: $, documentRef: document })
mountMobileGroupDetailsView($('conversationView'))
mountMobileGroupSettingsView($('conversationView'))
mountMobilePollCreateView($('conversationView'))
const forwardMessagesView = mountMobileForwardMessagesView($('conversationView'))
const forwardMessagesUi = mountMobileForwardMessages(forwardMessagesView)
mountMobileChatHomeHeader($('chatHomeHeaderMount'))
mountMobileSettingsView($('settingsView'))
const chatGestureSettings = mountMobileChatGestureSettings($('settingsView'))
mountMobileChatHomeScreens($('mainView'))
mountMobileFolderManagerView($('mainView'))
const smartFolderTreeUi = mountSmartFolderTreeEditor($('smartFolderTreeEditor'), { decodeAddress: decodeContactNpub })
const folderEditorUi = createMobileFolderEditor($('folderManagerView'), {
  smartFolderTreeUi,
  normalizeRule: normalizeFolderRule
})
mountMobileFolderAssignmentDialog($('folderAssignmentDialogMount'))
mountMobileSidebarDialogs($('mobileDialogsMount'))
$('closePollVotes').addEventListener('click', closePollVotes)
mountMobileConversationHeader($('conversationHeaderMount'))
mountMobileSharedMediaView($('conversationView'))
mountMobileChatSettings($('chatSettingsMount'))
mountMobileAccountSettings($('accountSettingsMount'))
mountMobileRecoverySettings($('recoverySettingsMount'))
mountMobileRestoreConfirmation($('restoreChatsDialog'))
const adminHandoffUi = mountMobileAdminHandoffDialog($('adminHandoffDialog'))
const messageSelectionUi = mountMobileMessageSelectionToolbar($('messageSelectionToolbar'))
mountMobileGroupMenu($('groupMenu'))
const inviteReviewElements = mountMobileInviteReview($('inviteReviewView'))
mountMobileInviteForm($('conversationView'))
mountMobileContactPicker($('mainView'))
const pollCreateUi = mountMobilePollCreateForm($('pollFormMount'))
mountMobileCreateGroupForm($('createGroupView'))
mountMobileGroupSettingsForm($('groupSettingsFormMount'))
mountMobileComposerMenu($('composerMenu'))
const composerField = mountMobileComposerField($('composerFieldMount'))
const composerShelf = mountMobileComposerShelf({
  parent: $('composerWrap'),
  before: $('composerWrap').querySelector('.composer'),
  onCancelReply: () => clearReplyTarget()
})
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
let editorDiscardResolve = null
let editorDiscardOnConfirm = null
let sidebarConfirmResolve = null
let adminHandoffState = null
let reactionDetailsState = null
let pollVotesState = null
let messageSelectionMode = false
const selectedMessageIds = new Set()
let selectableMessages = new Map()
function openModal(id) {
  mobileModalController.open(id)
}

function closeModal(id) {
  mobileModalController.close(id)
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
const settingsSearch = createMobileSettingsSearch({
  heading: settingsView.querySelector('.settings-heading'),
  trigger: $('settingsSearchButton'),
  input: $('settingsSearchInput'),
  groups: [...settingsView.children]
    .filter(element => element.classList.contains('settings-list'))
    .map(element => ({ element, rows: [...element.querySelectorAll('.settings-list-row')].map(row => ({ element: row })) })),
  emptyState: $('settingsSearchEmpty')
})
let connection = null
let connectionAttempt = false
let initializationAttempt = false
const pendingGroupMemberUpdates = new Set()
let marmotAccountRef = null
let marmotAccountOperations = null
let marmotUpdateGeneration = 0
let marmotDeviceState = null
let marmotDeviceStateFetchedAt = 0
let marmotDeviceStatePromise = null
let marmotDeviceStatePromiseSession = null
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
let chatSwipeActions = normalizeChatSwipeActions()
let activeGroup = null
let settingsOrigin = null
let groupMenuTrigger = null
const groupInstanceStops = new Map()
let liveConnection = null
let groupWatchStop = null
let selectedRelays = defaults.relays
let groupRefreshTimer = null
let showArchived = false
let showGroupChats = false
let pendingAttachments = []
let renderedMediaUrls = []
const mediaUrlCache = new Map()
let mediaUrlCacheBytes = 0
const MEDIA_URL_CACHE_LIMIT = 48 * 1024 * 1024
let inviteRefreshTimer = null
let inboxRelayDeclarationReady = true
const INBOX_RETRY_EXHAUSTED_MESSAGE = 'Account connected. Invitation setup needs attention. Retry it in Account settings.'
const publishAccountInboxRelaysOnce = createAccountInboxRelayPublisher()
const inboxRelayRetry = createInboxRelayRetry({
  publish: ({ accountRef, operations }) => publishAccountInboxRelaysOnce(accountRef, operations),
  isCurrent: ({ session, accountRef, operations }) => connection === session && marmotAccountRef === accountRef && marmotAccountOperations === operations,
  onReady: () => {
    inboxRelayDeclarationReady = true
    message('Invitation inbox is ready.')
  },
  onFailure: error => console.warn('[white-noise] Inbox relay declaration retry failed:', error?.message || error),
  onExhausted: () => message(INBOX_RETRY_EXHAUSTED_MESSAGE, false, true)
})
let signerWatchTimer = null
let pendingInvites = []
let pendingMarmotInvites = []
const inviteDeliveryStatusRequests = createLatestRequestFence()
let activeInviteReview = null
let inviteReviewReturnFocus = null
let contactAction = 'invite'
const selectedInviteContacts = new Map()
let replyTarget = null
let retentionRefreshTimeout = null
let folders = []
let nativeSmartFolderMatchIds = new Map()
let selectedFolderId = 'all'
let folderEditor = null
let onboardingProfileContext = null
const profiles = createProfileLookupCache({
  getConnection: () => connection || onboardingProfileContext,
  requestProfile: (pubkey, current) => ncc.nostr.getProfile(pubkey, current.relays),
  onProfile: (pubkey, profile, current) => {
    if (pubkey === current.pubkey) renderAccountProfile(profile)
    if (connection === current) renderGroups($('search').value)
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
const optimisticPendingSends = new Map()
let pendingMarmotMessageIdsForTimeline = new Set()
let marmotLatestMessageDeliveryForGroup = new Map()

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
const photoRequestGate = createPhotoRequestGate()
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
  composerField.resize()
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
  $('composer').disabled = !enabled
  $('sendButton').disabled = !enabled
  $('plusButton').disabled = !enabled
  $('groupActions').disabled = !enabled
  $('composer').placeholder = enabled ? 'Message' : status === 'active' ? 'Connect to send messages' : `Chat is ${status}`
}

function forgetDrafts() {
  drafts.clear()
  composerChatId = null
  $('composer').value = ''
  composerField.resize()
  pendingAttachments = []
  renderPendingAttachments()
  clearReplyTarget()
}

function setStatus(text, connected = false) {
  $('statusText').textContent = mobileConnectionStatusLabel(text, { connecting: Boolean(connectionAttempt), connected })
  $('statusDot').classList.toggle('connected', connected)
}

let messageTimeout = null

function message(text, error = false, warning = false) {
  if (messageTimeout) clearTimeout(messageTimeout)
  $('message').textContent = text
  $('message').classList.toggle('error', error)
  $('message').classList.toggle('warning', warning)
  messageTimeout = text && !error && !warning
    ? setTimeout(() => {
      $('message').textContent = ''
      messageTimeout = null
    }, 5000)
    : null
}

function cancelInboxRelayDeclarationRetry() {
  inboxRelayRetry.cancel()
}

function scheduleInboxRelayDeclarationRetry(session) {
  if (!marmotAccountRef || !marmotAccountOperations) return
  inboxRelayRetry.start({ session, accountRef: marmotAccountRef, operations: marmotAccountOperations })
}

async function refreshInviteDeliveryStatus(group, target = $('inviteDeliveryStatus')) {
  const requestToken = inviteDeliveryStatusRequests.begin(target)
  target.replaceChildren()
  target.classList.add('hidden')
  const usesActiveStatusTarget = target === $('inviteDeliveryStatus')
  const session = connection
  if (!session || !group?.marmotApp || !session.operations.allInviteDeliveries) return
  const operations = session.operations
  const [deliveriesResult, pendingResult, detailsResult] = await Promise.allSettled([
    operations.allInviteDeliveries(),
    operations.pendingWelcomeDeliveries(),
    operations.groupDetails(group)
  ])
  if (!inviteDeliveryStatusRequests.isCurrent(target, requestToken) ||
    connection !== session || session.operations !== operations ||
    (usesActiveStatusTarget && activeGroup !== group)) return
  const deliveries = deliveriesResult.status === 'fulfilled' ? deliveriesResult.value : []
  const pending = pendingResult.status === 'fulfilled' ? pendingResult.value : []
  const groupDeliveries = (Array.isArray(deliveries) ? deliveries : []).filter(item => String(item.group_id_hex).toLowerCase() === group.idStr.toLowerCase())
  const groupPending = (Array.isArray(pending) ? pending : []).filter(item => String(item.group_id_hex).toLowerCase() === group.idStr.toLowerCase())
  const members = new Set(detailsResult.status === 'fulfilled'
    ? (detailsResult.value.members || []).map(member => String(member.member_id_hex || '').toLowerCase())
    : [])
  const notJoined = item => !members.has(String(item.recipient_hex || '').toLowerCase())
  let unavailableIds = new Set()
  if (pendingResult.status === 'fulfilled' && typeof operations.unavailableWelcomeRetryIds === 'function') {
    try {
      unavailableIds = new Set(await operations.unavailableWelcomeRetryIds(pending))
    } catch (error) {
      console.warn('[white-noise] Could not restore unavailable Welcome retry states', error?.message || error)
    }
  }
  const status = projectMobileInviteDeliveryStatus({
    groupId: group.idStr,
    deliveries: groupDeliveries.filter(notJoined),
    pendingWelcomes: groupPending.filter(notJoined),
    unavailableIds
  })
  renderMobileInviteDeliveryStatus(target, {
    groupId: group.idStr,
    ...status,
    deliveryStatusAvailable: deliveriesResult.status === 'fulfilled',
    historyError: deliveriesResult.status === 'rejected' ? deliveriesResult.reason?.message || String(deliveriesResult.reason) : null,
    queueError: pendingResult.status === 'rejected' ? pendingResult.reason?.message || String(pendingResult.reason) : null,
    formatAddress: formatPubkey,
    stateLabel: inviteDeliveryStateLabel
  })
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
    if (connection === session && activeGroup === group) {
      if (isWelcomeRetryUnavailableError(error)) {
        await session.operations.markWelcomeRetryUnavailable(button.dataset.retryWelcomeId)
        await refreshInviteDeliveryStatus(group)
        if (connection !== session || activeGroup !== group) return
        message('This Welcome cannot be retried from this device. Check with the recipient before inviting them again.', false, true)
      } else {
        message(error?.message || String(error), true)
      }
    }
  } finally {
    if (button.isConnected) button.disabled = false
  }
})

function shortPubkey(pubkey) {
  return `${String(pubkey || '').slice(0, 10)}…${String(pubkey || '').slice(-6)}`
}

function showSettings() {
  if (!settingsView.classList.contains('hidden')) return
  settingsSearch.reset()
  settingsOrigin = captureSettingsOrigin({
    conversationVisible: !$('conversationView').classList.contains('hidden'),
    activeGroup,
    session: connection,
    focusedElementId: document.activeElement?.id
  })
  const opened = showSettingsView({
    settingsView,
    mainView,
    conversationView: $('conversationView'),
    pages: [...document.querySelectorAll('#settingsView > .settings-subview')]
  })
  if (!opened) return
  void refreshDeviceLinkState().catch(error => console.warn('[white-noise] MarmotApp device-link refresh failed', error?.message || error))
  if (!marmotDeviceLinkRefreshTimer) {
    marmotDeviceLinkRefreshTimer = setInterval(() => {
      if (!settingsView.classList.contains('hidden') && marmotAccountRef) {
        void refreshDeviceLinkState().catch(error => console.warn('[white-noise] MarmotApp device-link refresh failed', error?.message || error))
      }
    }, 5000)
  }
}
function showMain() {
  settingsSearch.reset()
  showChatHomeView({ settingsView, mainView, conversationView: $('conversationView') })
  settingsOrigin = null
}

function restoreSettingsOrigin() {
  settingsSearch.reset()
  const origin = settingsOrigin
  settingsOrigin = null
  restoreMobileSettingsOrigin({
    origin,
    session: connection,
    activeGroup,
    settingsView,
    mainView,
    conversationView: $('conversationView'),
    findById: $
  })
}

function openSettingsSubview(id, returnFocusId, returnViewId = '') {
  openMobileSubview({
    container: settingsView,
    pages: [...document.querySelectorAll('#settingsView > .settings-subview')],
    findById: $,
    id,
    returnFocusId,
    returnViewId,
    containerClass: 'settings-subview-open'
  })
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
  closeMobileSubview({
    container: settingsView,
    pages: [...document.querySelectorAll('#settingsView > .settings-subview')],
    findById: $,
    containerClass: 'settings-subview-open',
    fallbackFocusId: 'manageMutedChats'
  })
}

function chatSettingsDraft() {
  return JSON.stringify({ relays: $('relayInput').value, keyPackageEncoding: $('keyPackageEncoding').value })
}

function chatSettingsDraftChanged() {
  return Boolean($('chatSettingsView').dataset.initialDraft &&
    chatSettingsDraft() !== $('chatSettingsView').dataset.initialDraft)
}

function openConversationSubview(id, returnFocusId = 'groupActions') {
  openMobileSubview({
    container: $('conversationView'),
    pages: [...document.querySelectorAll('#conversationView > .conversation-subview')],
    findById: $,
    id,
    returnFocusId,
    containerClass: 'conversation-subview-open'
  })
}

function closeConversationSubview() {
  if (!$('conversationView').classList.contains('conversation-subview-open')) return
  const activePage = document.querySelector('#conversationView > .conversation-subview:not(.hidden)')
  if (activePage?.id === 'sharedMediaView') stopSharedMediaPlayback(activePage)
  closeMobileSubview({
    container: $('conversationView'),
    pages: [...document.querySelectorAll('#conversationView > .conversation-subview')],
    findById: $,
    containerClass: 'conversation-subview-open',
    fallbackFocusId: 'groupActions'
  })
}

function openMainSubview(id, returnFocusId = 'newChat') {
  openMobileSubview({
    container: mainView,
    pages: [...document.querySelectorAll('#mainView > .main-subview')],
    findById: $,
    id,
    returnFocusId,
    containerClass: 'main-subview-open'
  })
}

function closeMainSubview() {
  closeMobileSubview({
    container: mainView,
    pages: [...document.querySelectorAll('#mainView > .main-subview')],
    findById: $,
    containerClass: 'main-subview-open',
    fallbackFocusId: 'newChat'
  })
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
  composerShelf.setReply(null)
  $('composer').placeholder = 'Message'
  $('composer').setAttribute('aria-label', 'Message')
}

function selectReplyTarget(rumor) {
  replyTarget = rumor
  const author = rumor.pubkey === connection.pubkey ? 'your message' : `message from ${formatPubkey(rumor.pubkey)}`
  const attachments = getMediaAttachments(rumor.tags || [])
  const preview = rumor.content.replace(/^nostr:nevent1[^\s\r\n]*(?:\r?\n|$)/, '').trim()
  composerShelf.setReply({
    title: `Replying to ${author}`,
    text: preview || (attachments.length ? attachments.map(item => item.filename).join(', ') : 'Message')
  })
  $('composer').placeholder = 'Reply'
  $('composer').setAttribute('aria-label', `Reply to ${author}`)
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

async function load() {
  const saved = await chrome.storage.local.get({ ...defaults, relaysConfigured: false })
  applyThemeMode(saved.themeMode)
  chatSwipeActions = renderMobileChatGestureSettings(chatGestureSettings, saved.chatSwipeActions)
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
  renderMobileAccountConnectButtons(document, {
    connected: Boolean(connection),
    connecting: connectionAttempt,
    onboardingPending: marmotOnboardingPending
  })
  if (connectionAttempt) setStatus('Setting up your secure account…')
  else if (connection) setStatus('Relay session active', true)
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
  renderMobileProfileAvatar(document.querySelector('.account .avatar'), profile, '●')
  const settingsName = $('settingsProfileName')
  const settingsKey = $('settingsProfileKey')
  if (settingsName) settingsName.textContent = connection
    ? profile?.name || 'Your account'
    : 'Not connected'
  if (settingsKey) settingsKey.textContent = connection
    ? `npub · ${formatPubkey(connection.pubkey)}`
    : 'Connect your browser account'
  const settingsAvatar = $('settingsProfileAvatar')
  if (settingsAvatar) renderMobileProfileAvatar(settingsAvatar, profile, '●')
}

const setAvatar = renderMobileProfileAvatar

function clearMediaUrlCache() {
  for (const entry of mediaUrlCache.values()) URL.revokeObjectURL(entry.url)
  mediaUrlCache.clear()
  mediaUrlCacheBytes = 0
  renderedMediaUrls = []
}

function setGroupPhotoTarget(image, url) {
  assignPhotoUrl(image, url, URL.revokeObjectURL, isCachedMarmotGroupPhotoUrl)
  if (image instanceof HTMLImageElement) image.src = url
  else image.style.backgroundImage = `url("${url}")`
  image.classList.remove('hidden')
  if (image.classList.contains('chat-avatar')) image.textContent = ''
}

function replaceMarmotGroupPhotoCache(key, entry) {
  replacePhotoCacheEntry(marmotGroupPhotoCache, key, entry)
}

function isCachedMarmotGroupPhotoUrl(url) {
  return [...marmotGroupPhotoCache.values()].some(entry => entry?.url === url)
}

function releaseGroupPhotoTarget(image) {
  releasePhotoTarget(image, URL.revokeObjectURL, isCachedMarmotGroupPhotoUrl)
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
  mediaUrlCacheBytes = pruneMediaUrlCache(mediaUrlCache, MEDIA_URL_CACHE_LIMIT,
    url => isMediaUrlInUse(document, url))
  return url
}

function cachedMedia(key) {
  const entry = mediaUrlCache.get(key)
  if (!entry) return null
  mediaUrlCache.delete(key)
  mediaUrlCache.set(key, entry)
  return entry
}

function sameRelays(left, right) {
  return Array.isArray(left) && left.length === right.length && left.every(relay => right.includes(relay))
}

function withWhiteNoiseFallbacks(primaryRelays) {
  return [...new Set([...primaryRelays, ...WHITE_NOISE_FALLBACK_RELAYS])]
}

function renderGroups(filter = '') {
  const list = $('chatList')
  for (const image of list.querySelectorAll('[data-image-url]')) releaseGroupPhotoTarget(image)
  for (const group of groups) {
    const optimistic = hasOptimisticPendingSend(optimisticPendingSends, group)
    group.pendingSend = pendingSendForChat(group, outbox.pending(group.idStr).length + Number(optimistic))
  }
  const query = filter.trim().toLowerCase()
  renderFolderBar()
  const selectedFolder = folders.find(folder => folder.id === selectedFolderId)
  const archivedScope = showArchived || Boolean(selectedFolder?.rule?.archivedOnly)
  const matching = sortChatsForFolder(groups
    .filter(group => {
      const conversationKind = String(group.conversationKind || '').toLowerCase()
      const isGroup = conversationKind === 'group'
      return Boolean(group.archived) === archivedScope &&
        (showGroupChats ? isGroup : !isGroup) &&
        (selectedFolderId === 'all' || chatMatchesFolder(selectedFolder, group)) &&
        (group.name || 'Untitled group').toLowerCase().includes(query)
    }), selectedFolder)
  $('toggleArchived').textContent = archivedScope ? 'Chats' : 'Archived'
  $('chatSectionTitle').textContent = archivedScope ? 'Archived chats' : 'Chats'
  $('toggleArchived').setAttribute('aria-selected', String(archivedScope))
  $('chatTabChats').setAttribute('aria-selected', String(!archivedScope))
  $('chatTabGroups').setAttribute('aria-selected', String(showGroupChats && !archivedScope))
  $('chatTabChats').classList.toggle('selected', !archivedScope)
  $('chatTabGroups').classList.toggle('selected', showGroupChats && !archivedScope)
  $('toggleArchived').classList.toggle('selected', archivedScope)
  if (!matching.length) {
    if (connectionAttempt || (!connection && marmotAccountRef && marmotOnboardingPending)) {
      renderMobileChatList(list, matching, {
        emptyState: { title: 'Setting up your secure account…', progress: true }
      })
      return
    }
    const automaticFolder = Boolean(selectedFolder?.rule)
    const title = query ? 'No chats match your search' : selectedFolderId !== 'all' ? automaticFolder ? 'No chats match this folder' : 'This folder is empty' : connection ? 'No chats yet' : 'Connect to get started'
    const description = query ? 'Try a different name.' : selectedFolderId !== 'all' ? automaticFolder ? 'Chats that match this folder’s filters will appear here.' : 'Move a chat here from its chat options.' : connection ? 'Link an existing White Noise device in Settings to choose which chats and history sync to this device.' : 'Connect your browser account to load your chats.'
    const actionLabel = query ? undefined : connection ? 'Set up invitations' : 'Connect account'
    const onAction = connection ? () => void publishKeyPackage() : () => void connect()
    renderMobileChatList(list, matching, { emptyState: { title, description, actionLabel, onAction } })
    return
  }
  renderMobileChatList(list, matching, { renderRow: group => {
    const row = createMobileChatRow(group, {
      currentPubkey: connection?.pubkey,
      isAccountGroup: isMarmotAppGroup,
      formatTimestamp: chatListTimestamp,
      loadCompatibilityPhoto: loadGroupPhoto,
      loadAccountPhoto: loadMarmotAppGroupPhoto,
      loadProfile: profileFor,
      setAvatar,
      onOpen: openGroup,
      onMenu: openGroupMenu
    })
    const allowedSwipe = action => group.accepted !== false && (action !== 'pinUnpin' || !group.archived) ? action : 'off'
    const leftAction = allowedSwipe(chatSwipeActions.left)
    const rightAction = allowedSwipe(chatSwipeActions.right)
    const swipeLabel = action => action === 'readUnread' ? group.unread ? 'Mark read' : 'Mark unread'
      : action === 'muteUnmute' ? group.muted ? 'Unmute' : 'Mute'
        : action === 'pinUnpin' ? group.pinned ? 'Unpin' : 'Pin'
          : 'Off'
    return wrapMobileChatRow(row, {
      leftAction,
      rightAction,
      leftLabel: swipeLabel(leftAction),
      rightLabel: swipeLabel(rightAction),
      onAction: action => void manageGroup(group, ({ readUnread: 'unread', muteUnmute: 'mute', pinUnpin: 'pin' })[action])
    })
  } })
}

function renderMutedChats() {
  const list = $('mutedChatsList')
  renderMobileMutedChats(list, groups, {
    connected: Boolean(connection),
    onUnmute: async (group, button) => {
      button.disabled = true
      await manageGroup(group, 'mute')
      renderMutedChats()
    },
  })
}

function renderFolderBar() {
  const bar = $('folderBar')
  const shortcut = $('manageFolders')
  const visibleFolders = visibleChatFolders(folders, groups)
  if (selectedFolderId !== 'all' && !visibleFolders.some(folder => folder.id === selectedFolderId)) selectedFolderId = 'all'
  renderMobileFolderBar(bar, visibleFolders, selectedFolderId, {
    hidden: showArchived || !shortcut.classList.contains('folder-menu-open'),
    onSelect: id => {
      selectedFolderId = id
      closeFolderMenu()
      renderGroups($('search').value)
      renderFolderBar()
    },
    onManage: () => {
      closeFolderMenu()
      renderFolderManager()
      openMainSubview('folderManagerView', 'manageFolders')
    },
  })
}

function folderStorageKey(session = connection) {
  return session ? `marmot:folders:${session.pubkey}` : null
}

function folderDefaultsInitializedKey(session = connection) {
  return session ? `marmot:folders-defaults-initialized:${session.pubkey}` : null
}

async function saveFolders(session = connection, folderRows = folders) {
  const key = folderStorageKey(session)
  if (!key) return
  await chrome.storage.local.set({ [key]: folderRows })
}

function openFolderEditor(folderId = null) {
  const folder = folderId ? folders.find(item => item.id === folderId) : null
  if (folderId && !folder) return
  folderEditor = { folderId, session: connection, returnFocus: folderId ? $('folderManagerList').querySelector(`[data-folder-edit="${CSS.escape(folderId)}"]`) : $('createFolderButton') }
  folderEditorUi.open(folder)
}

function closeFolderEditor() {
  if (!folderEditor) return
  const { folderId, returnFocus } = folderEditor
  folderEditor = null
  folderEditorUi.close()
  renderFolderManager()
  const target = returnFocus?.isConnected
    ? returnFocus
    : folderId
      ? $('folderManagerList').querySelector(`[data-folder-edit="${CSS.escape(folderId)}"]`)
      : $('createFolderButton')
  target?.focus()
}

function renderFolderManager() {
  renderMobileFolderManagerList($('folderManagerList'), folders, groups, {
    nativeSmartFolderMatchIds,
    onEdit: openFolderEditor,
    onDelete: (folderId, button) => void deleteFolder(folderId, button),
    onRestoreDefaults: (button) => void restoreFolderDefaults(button),
    missingDefaults: missingDefaultFolders(folders).length > 0
  })
}

async function restoreFolderDefaults(button) {
  const session = connection
  if (!session || !missingDefaultFolders(folders).length) return
  button.disabled = true
  const restored = restoreDefaultFolders(folders)
  try { await saveFolders(session, restored) }
  catch (error) { button.disabled = false; message(error?.message || String(error), true); return }
  if (connection !== session) return
  folders = restored
  renderFolderManager()
  renderFolderBar()
  renderGroups($('search').value)
  message('Default folders restored.')
}

async function deleteFolder(folderId, button) {
  const folder = folders.find(item => item.id === folderId)
  const session = connection
  if (!folder || !session) return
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
  button.disabled = true
  const remainingFolders = folders.filter(item => item.id !== folderId)
  const assignedGroups = groups.filter(group => group.folderId === folderId)
  try {
    await Promise.all(assignedGroups.map(group => setChatUiState(group.idStr, { folderId: null }, session)))
    await chrome.storage.local.set({ [folderStorageKey(session)]: remainingFolders })
    if (connection !== session) return
    folders = remainingFolders
    groups = removeDeletedFolderAssignment(groups, folderId)
    if (selectedFolderId === folderId) selectedFolderId = 'all'
    renderFolderManager()
    renderGroups($('search').value)
  } catch (error) {
    button.disabled = false
    message(error?.message || String(error), true)
  }
}

function openFolderAssignment(group) {
  const select = $('folderAssignmentSelect')
  renderMobileFolderAssignmentOptions(select, folders, group.folderId)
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
    if (update?.type === 'queued-outbound-delivery' && update.appEventId) {
      void setUnconfirmed(owner, update.appEventId, !update.accepted)
    }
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
  const defaultsKey = folderDefaultsInitializedKey(current)
  const storedFolderState = await chrome.storage.local.get([foldersKey, defaultsKey])
  if (connection !== current) return
  const storedFolders = storedFolderState[foldersKey]
  folders = Array.isArray(storedFolders)
    ? storedFolders.filter(folder => folder && typeof folder.id === 'string' && typeof folder.name === 'string' && folder.name.trim()).slice(0, 100)
      .map(folder => ({
        ...folder,
        rule: normalizeFolderRule(folder.rule),
        systemKind: ['unread', 'groups'].includes(folder.systemKind) ? folder.systemKind : null
      }))
    : []
  if (storedFolderState[defaultsKey] !== true) {
    const migrated = restoreDefaultFolders(folders)
    await chrome.storage.local.set({ [foldersKey]: migrated, [defaultsKey]: true })
    if (connection !== current) return
    folders = migrated
  }
  if (selectedFolderId !== 'all' && !folders.some(folder => folder.id === selectedFolderId)) selectedFolderId = 'all'
  let accountOverview = null
  try { accountOverview = await getMarmotDeviceState(current) }
  catch (error) { console.warn('[white-noise] MarmotApp chat list refresh failed', error?.message || error) }
  if (connection !== current) return
  marmotDeviceState = accountOverview
  let quarantinedGroups = []
  try { quarantinedGroups = await current.operations.quarantinedGroups() }
  catch (error) { console.warn('[white-noise] MarmotApp recovery list refresh failed', error?.message || error) }
  if (connection !== current) return
  const loaded = await current.operations.compatibilityGroups()
  if (connection !== current) return
  const loadedGroups = (await Promise.all(loaded.map(async group => {
    const historyPage = await current.operations.timelinePage(group, { limit: 200 })
    if (connection !== current) return null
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
          if ((activeGroup?.idStr !== group.idStr || document.visibilityState === 'hidden') && (rumor?.kind === 9 || rumor?.kind === 1068) && isWithinMessageRetention(rumor, historyPage.retention_seconds)) {
            if (isReceivedMessage(rumor, current.pubkey)) {
              void current.operations.updateUnread(group, true)
              void notifyIncomingMessage(rumor, group, current)
            }
          }
          historyChanged()
        }
      })
      groupInstanceStops.set(group, stop)
    }
    const key = `marmot:chat-ui:${current.pubkey}:${group.idStr}`
    const uiState = (await chrome.storage.local.get(key))[key] || {}
    if (connection !== current) return null
    return projectCompatibilityChat(group, historyPage.messages, uiState, loaded.indexOf(group), historyPage.retention_seconds)
  }))).filter(Boolean)
  const legacyIds = new Set(loadedGroups.map(group => group.idStr.toLowerCase()))
  const runtimeChats = marmotDeviceState?.available ? marmotDeviceState.chats || [] : []
  const nativeFolderMatches = new Map()
  if (current.operations.smartFolderChatIds) {
    for (const folder of folders) {
      const filter = normalizeFolderRule(folder.rule)?.smartFilter
      if (!filter || !smartFolderFilterCanUseRustQuery(filter)) continue
      try {
        const ids = await current.operations.smartFolderChatIds(filter)
        if (connection !== current) return
        if (Array.isArray(ids)) nativeFolderMatches.set(folder.id, new Set(ids.map(id => String(id).toLowerCase())))
      } catch (error) {
        // Keep matching through the projected row when Rust says its query
        // projection is still preparing; the next refresh retries the query.
        console.warn('[white-noise] native smart-folder query deferred', error?.message || error)
      }
    }
  }
  const runtimeGroups = (await Promise.all(runtimeChats.flatMap((chat, index) => {
    const row = chat.row
    if (!row?.group_id_hex || legacyIds.has(String(row.group_id_hex).toLowerCase())) return []
    return [async () => {
      const key = `marmot:chat-ui:${current.pubkey}:${row.group_id_hex}`
      const saved = (await chrome.storage.local.get(key))[key] || {}
      if (connection !== current) return null
      const projected = projectMarmotAppChat(chat, saved, index)
      const optimistic = hasOptimisticPendingSend(optimisticPendingSends, projected)
      projected.pendingSend = pendingSendForChat(projected,
        outbox.pending(row.group_id_hex).length + Number(optimistic))
      projected.smartFolderMatches = Object.fromEntries([...nativeFolderMatches].map(([folderId, ids]) => [folderId, ids.has(String(row.group_id_hex).toLowerCase())]))
      return projected
    }]
  }).map(load => load()))).filter(Boolean)
  const quarantineById = new Map((quarantinedGroups || [])
    .filter(row => /^[0-9a-f]{64}$/i.test(String(row.group_id_hex || '')))
    .map(row => [String(row.group_id_hex).toLowerCase(), row]))
  for (const group of runtimeGroups) {
    const row = quarantineById.get(group.idStr.toLowerCase())
    if (row) {
      group.recoveryRequired = true
      group.hydrationQuarantineReason = row.reason
      group.status = 'recovery required'
      group.accepted = false
    }
  }
  const runtimeIds = new Set(runtimeGroups.map(group => group.idStr.toLowerCase()))
  for (const [idStr, row] of quarantineById) {
    if (runtimeIds.has(idStr)) continue
    const key = `marmot:chat-ui:${current.pubkey}:${idStr}`
    const saved = (await chrome.storage.local.get(key))[key] || {}
    if (connection !== current) return
    runtimeGroups.push({
      id: idStr,
      idStr,
      name: 'Conversation needs recovery',
      description: '',
      status: 'recovery required',
      accepted: false,
      instance: null,
      marmotApp: true,
      recoveryRequired: true,
      hydrationQuarantineReason: row.reason,
      pinned: Boolean(saved.pinned),
      muted: Boolean(saved.muted),
      unread: Boolean(saved.unread),
      archived: Boolean(saved.archived),
      folderId: typeof saved.folderId === 'string' ? saved.folderId : null,
      order: Number.isFinite(saved.order) ? saved.order : runtimeGroups.length
    })
  }
  const needsParticipantRosters = folders.some(folder => {
    const rule = normalizeFolderRule(folder.rule)
    return rule?.participantPubkeys.length || smartFolderFilterReferences(rule?.smartFilter, 'PARTICIPANTS')
  })
  if ((needsParticipantRosters || runtimeGroups.some(group => String(group.conversationKind).toLowerCase() === 'direct' && !group.peerPubkey)) && runtimeGroups.length && current.operations.groupMemberIdsPage) {
    const rowsById = new Map(runtimeGroups.map(group => [group.id.toLowerCase(), group]))
    const ids = [...rowsById.keys()]
    const pageSize = 64
    for (let offset = 0; offset < ids.length; offset += pageSize) {
      try {
        const page = await current.operations.groupMemberIdsPage(ids.slice(offset, offset + pageSize))
        if (connection !== current) return
        for (const roster of page || []) {
          const group = rowsById.get(String(roster.group_id_hex || '').toLowerCase())
          if (group && Array.isArray(roster.member_ids_hex)) {
            group.memberPubkeys = roster.member_ids_hex
            if (!group.peerPubkey && String(group.conversationKind).toLowerCase() === 'direct') {
              group.peerPubkey = roster.member_ids_hex.find(pubkey => String(pubkey).toLowerCase() !== current.pubkey.toLowerCase())
            }
          }
        }
      } catch (error) {
        // The roster is unknown for this page; participant-only automatic
        // membership stays false until a later refresh succeeds.
        console.warn('[white-noise] participant folder roster refresh failed', error?.message || error)
      }
    }
  }
  // The account may have been switched or disconnected while this was loading.
  if (connection !== current) return
  nativeSmartFolderMatchIds = nativeFolderMatches
  const previousLatestDelivery = marmotLatestMessageDeliveryForGroup
  marmotLatestMessageDeliveryForGroup = marmotLatestMessageDeliveryByGroup(runtimeChats)
  pendingMarmotMessageIdsForTimeline = pendingMarmotMessageIds(runtimeChats)
  const activeGroupId = activeGroup?.marmotApp ? activeGroup.idStr.toLowerCase() : null
  const previousActiveDelivery = activeGroupId ? previousLatestDelivery.get(activeGroupId) : null
  const nextActiveDelivery = activeGroupId ? marmotLatestMessageDeliveryForGroup.get(activeGroupId) : null
  const activeDeliveryChanged = Boolean(activeGroupId && (
    previousActiveDelivery?.messageId !== nextActiveDelivery?.messageId ||
    previousActiveDelivery?.deliveryState !== nextActiveDelivery?.deliveryState
  ))
  groups = [...runtimeGroups, ...loadedGroups]
  const unreadChats = groups.filter(group => group.unread && !group.archived).length
  const badgeText = unreadChats === 0 ? '' : unreadChats > 99 ? '99+' : String(unreadChats)
  void chrome.action.setBadgeText({ text: badgeText })
  renderGroups($('search').value)
  if (activeDeliveryChanged && connection === current) void showMessages()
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
    try {
      marmotDeviceState = await getMarmotDeviceState(current)
      if (connection !== current) return
      pendingMarmotInvites = (marmotDeviceState?.chats || []).filter(chat => chat.row?.pending_confirmation)
    } catch (error) {
      pendingMarmotInvites = []
      console.warn('[white-noise] MarmotApp invitation refresh failed', error?.message || error)
    }
    renderInvites()
  } catch (error) {
    if (connection === current) message(error?.message || String(error), true)
  }
}

const MARMOT_OVERVIEW_CACHE_MS = 5000

async function getMarmotDeviceState(session) {
  if (!session || connection !== session || !marmotAccountRef) return null
  if (marmotDeviceState && Date.now() - marmotDeviceStateFetchedAt < MARMOT_OVERVIEW_CACHE_MS) return marmotDeviceState
  if (marmotDeviceStatePromise && marmotDeviceStatePromiseSession === session) return marmotDeviceStatePromise
  marmotDeviceStatePromiseSession = session
  const request = session.operations.accountOverviewIfAvailable().then(state => {
    if (connection === session) {
      marmotDeviceState = state
      marmotDeviceStateFetchedAt = Date.now()
    }
    return state
  }).finally(() => {
    if (marmotDeviceStatePromise === request) {
      marmotDeviceStatePromise = null
      marmotDeviceStatePromiseSession = null
    }
  })
  marmotDeviceStatePromise = request
  return request
}

function renderInvites() {
  const section = $('incomingInvites')
  const invitations = [
    ...pendingInvites.map(item => {
      const inviter = item.preview.inviter
      const relayCount = item.preview.group?.relays?.length || item.preview.relays?.length || 0
      const inviterName = inviter ? formatPubkey(inviter) : null
      const detail = !item.canJoin
        ? 'This account no longer has the information needed to accept this invite.'
        : inviterName ? `Invited by ${inviterName} · ${relayCount} group relays` : `${relayCount} group relays`
      return {
        kind: 'compatibility',
        item,
        inviter,
        relayCount,
        title: item.preview.group?.name || 'Encrypted group invitation',
        detail
      }
    }),
    ...pendingMarmotInvites.map(chat => {
      const row = chat.row
      return {
        kind: 'marmot-app',
        item: chat,
        title: marmotPresentationTitle(chat.presentation?.title) || row.title || row.group_name || 'Encrypted group invitation',
        detail: 'Review this authenticated White Noise group invitation.'
      }
    })
  ]
  const inviteConnection = connection
  const rendered = renderMobileInviteInbox(section, invitations, {
    onDismissAll: button => void dismissAllInvites(button),
    onReview: (invitation, button) => openInviteReview(invitation.kind, invitation.item, button)
  })
  for (const { invitation, element, details } of rendered) {
    if (invitation.kind !== 'compatibility' || !invitation.item.canJoin || !invitation.inviter) continue
    void profileFor(invitation.inviter).then(profile => {
      if (!profile?.name || !element.isConnected || connection !== inviteConnection ||
          !pendingInvites.includes(invitation.item)) return
      details.textContent = `Invited by ${profile.name} · ${invitation.relayCount} group relays`
    })
  }
}

function openInviteReview(kind, item, returnFocus) {
  activeInviteReview = { kind, item, connection, accountRef: marmotAccountRef }
  inviteReviewReturnFocus = returnFocus
  renderMobileInviteReview(inviteReviewElements, projectMobileInviteReview({
    kind,
    item,
    formatPubkey,
    formatTitle: marmotPresentationTitle
  }))
  showMobileInviteReview($('inviteReviewView'), $('mainView'), $('incomingInvites'))
}

function closeInviteReview() {
  if (!activeInviteReview) return
  activeInviteReview = null
  hideMobileInviteReview($('inviteReviewView'), $('mainView'))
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
    if (connection !== review.connection || marmotAccountRef !== review.accountRef) return
    pendingInvites = pendingInvites.filter(invite => invite.rumor.id !== review.item.rumor?.id)
    pendingMarmotInvites = pendingMarmotInvites.filter(invite => String(invite.row?.group_id_hex || '').toLowerCase() !== String(review.item.row?.group_id_hex || '').toLowerCase())
    await refreshGroups()
    if (connection !== review.connection || marmotAccountRef !== review.accountRef) return
    await refreshInvites()
    if (connection !== review.connection || marmotAccountRef !== review.accountRef || activeInviteReview !== review) return
    message('Joined the encrypted group.')
    closeInviteReview()
  } catch (error) {
    if (connection === review.connection && marmotAccountRef === review.accountRef && activeInviteReview === review) {
      message(error?.message || String(error), true)
    }
  } finally {
    if (activeInviteReview === review) {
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
    if (connection !== review.connection || marmotAccountRef !== review.accountRef) return
    pendingInvites = pendingInvites.filter(invite => invite.rumor.id !== review.item.rumor?.id)
    pendingMarmotInvites = pendingMarmotInvites.filter(invite => String(invite.row?.group_id_hex || '').toLowerCase() !== String(review.item.row?.group_id_hex || '').toLowerCase())
    await refreshGroups()
    if (connection !== review.connection || marmotAccountRef !== review.accountRef) return
    await refreshInvites()
    if (connection !== review.connection || marmotAccountRef !== review.accountRef || activeInviteReview !== review) return
    message('Invitation dismissed.')
    closeInviteReview()
  } catch (error) {
    if (connection === review.connection && marmotAccountRef === review.accountRef && activeInviteReview === review) {
      message(error?.message || String(error), true)
    }
  } finally {
    if (activeInviteReview === review) {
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
  const startupStarted = performance.now()
  const timedStartup = async (stage, task) => {
    const started = performance.now()
    try { return await task() }
    finally { console.debug(`[white-noise] startup timing: ${stage} ${Math.round(performance.now() - started)} ms`) }
  }
  connectionAttempt = true
  message('')
  renderMarmotDeviceStatus()
  marmotAccountError = null
  let requestedPubkey = null
  try {
    await load()
    setStatus('Reading browser account…')
    const configured = $('relayInput').value.split(/\r?\n/).map(value => value.trim()).filter(Boolean)
    const savedSettings = await chrome.storage.local.get({ relaysConfigured: false })
    const preferredRelays = savedSettings.relaysConfigured ? configured : defaults.relays
    const configuredRelays = [...new Set(preferredRelays.map(normalizeRelayUrl))]
    const publicKey = await ncc.nostr.getPublicKey()
    requestedPubkey = publicKey
    await chrome.storage.local.set({ onboardingSignerPubkey: publicKey })
    setStatus('Finding account relays…')
    const accountRelays = await resolveAccountOnboardingRelays(
      ncc.nostr,
      publicKey,
      configuredRelays,
      defaults.relays,
      verifyEvent
    )
    const relays = accountRelays.relays
    const inboxRelays = accountRelays.inboxRelays
    const fallbackRelays = withWhiteNoiseFallbacks(relays)
    onboardingProfileContext = { pubkey: publicKey, relays: fallbackRelays }
    const account = await timedStartup('account restore and chat snapshot', () => connectMarmotAppAccount({
      marmot: ncc.marmot,
      publicKey,
      relays,
      relayReadRelays: accountRelays.readRelays,
      relayWriteRelays: accountRelays.writeRelays,
      inboxRelays,
      inboxKnown: accountRelays.inboxKnown,
      getCurrentPublicKey: () => ncc.nostr.getPublicKey(),
      resolveDiscoveryRelays: (key, configuredRelays) => resolveAccountDiscoveryRelays(ncc.nostr, key, configuredRelays),
      onStatus: setStatus,
      onConfirmSingleDevice: snapshot => {
        const discovery = snapshot?.single_device_notice?.discovery
        const details = discovery === 'OtherInstallationPossible'
          ? 'Another device may already use this account. Continue setup in this browser? You can link it from Settings afterward. Chats will not sync between devices until they are linked.'
          : 'We could not confirm whether another device uses this account. Continuing may leave this browser separate until you link it from Settings. Continue only if you want to set up this device now.'
        return confirmSidebarAction({
          title: 'Continue account setup?',
          message: details,
          confirmLabel: 'Continue setup'
        })
      },
      onAccountOperations: operations => { marmotAccountOperations = operations },
      onSnapshot: (accountRef, snapshot) => {
        marmotAccountRef = accountRef
        marmotOnboardingSnapshot = snapshot
        marmotOnboardingPending = Boolean(snapshot && !snapshot.ready)
        renderMarmotDeviceStatus()
      },
      onDeviceLinkError: error => console.warn('[white-noise] deferred device-link state will retry', error?.message || error)
    }))
    marmotAccountRef = account.accountRef
    marmotAccountOperations = account.accountOperations
    inboxRelayDeclarationReady = account.inboxRelayDeclarationReady !== false
    marmotOnboardingSnapshot = account.snapshot
    marmotOnboardingPending = false
    marmotAccountError = null
    marmotDeviceState = account.accountState
    marmotDeviceStateFetchedAt = Date.now()
    marmotDeviceLinkState = null
    renderMarmotDeviceStatus()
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
    onboardingProfileContext = null
    document.body.dataset.backend = runtime.backend
    updateComposerAvailability()
    liveConnection = runtime.live
    watchClient(connection)
    useBlossomServers(connection)
    setStatus('Loading your chats…')
    if (connection.client) await loadUnconfirmed(connection)
    await timedStartup('initial chat list', refreshGroups)
    void timedStartup('initial invitation inbox', refreshInvites).catch(error => console.warn('[white-noise] initial invitation load failed', error?.message || error))
    void timedStartup('device-link state (deferred)', refreshDeviceLinkState).catch(error => console.warn('[white-noise] device-link state refresh failed', error?.message || error))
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
    await chrome.storage.local.remove('onboardingSignerPubkey')
    setStatus(`Connected · ${relays.length} relays`, true)
    console.debug(`[white-noise] startup timing: connection complete ${Math.round(performance.now() - startupStarted)} ms`)
    if (inboxRelayDeclarationReady) {
      message('Account connected. Your encrypted chats and invitation inbox are ready.')
    } else {
      message('Account connected. Your encrypted chats are ready; the invitation inbox is syncing.')
      scheduleInboxRelayDeclarationRetry(connection)
    }
    void profileFor(runtime.pubkey)
  } catch (error) {
    if (requestedPubkey) {
      try {
        const currentPubkey = await ncc.nostr.getPublicKey()
        if (currentPubkey.toLowerCase() !== requestedPubkey.toLowerCase()) {
          onboardingProfileContext = null
          marmotAccountRef = null
          marmotAccountOperations = null
          marmotOnboardingSnapshot = null
          marmotOnboardingPending = false
          marmotDeviceState = null
          marmotDeviceLinkState = null
        }
      } catch {}
    }
    const retryablePendingSetup = Boolean(marmotAccountRef && marmotOnboardingPending)
    if (retryablePendingSetup) marmotOnboardingPending = false
    if (!marmotOnboardingPending) onboardingProfileContext = null
    const onboardingFailure = Boolean(requestedPubkey)
    const userError = mobileAccountSetupFailureMessage(error, onboardingFailure)
    if (onboardingFailure) console.warn(
      '[white-noise] account onboarding failed:',
      error?.message || error,
      error?.diagnostics || ''
    )
    setStatus('Connection failed')
    marmotAccountError = userError
    if (retryablePendingSetup && requestedPubkey) {
      await chrome.storage.local.set({ onboardingSignerPubkey: requestedPubkey })
    } else {
      await chrome.storage.local.remove('onboardingSignerPubkey')
    }
    message(userError, true)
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
      const accountMatches = !result.account_id_hex || result.account_id_hex.toLowerCase() === accountRef.toLowerCase()
      if (accountMatches && ['group_joined', 'group_state_updated', 'account_error', 'invite_delivery_changed', 'welcome_delivery_pending'].includes(result.event_type)) {
        console.debug('[white-noise] MarmotApp runtime event:', result.event_type)
      }
      if (!accountMatches) continue
      if (['group_joined', 'group_state_updated', 'message_received', 'projection_updated', 'group_event'].includes(result.event_type)) {
        marmotDeviceStateFetchedAt = 0
        void refreshGroups()
      }
      if (['group_joined', 'invite_delivery_changed', 'other'].includes(result.event_type)) void refreshInvites()
      if (activeGroup && isMarmotAppGroup(activeGroup) && ['group_joined', 'group_state_updated', 'message_received', 'projection_updated', 'group_event'].includes(result.event_type)) void showMessages()
      if (activeGroup && isMarmotAppGroup(activeGroup) && ['group_state_updated', 'invite_delivery_changed', 'welcome_delivery_pending'].includes(result.event_type)) void refreshInviteDeliveryStatus(activeGroup)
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
  renderMobileAccountConnectButtons(document, {
    connected: Boolean(connection),
    connecting: connectionAttempt,
    onboardingPending: marmotOnboardingPending
  })
  const inboxCheckButton = $('checkInboxRelaysButton')
  const inboxRepublishButton = $('republishInboxRelaysButton')
  const inboxCheckStatus = $('inboxRelayHealth')
  inboxCheckButton.disabled = !canCheckInboxRelays({
    accountRef: marmotAccountRef,
    session: connection,
    connectionAttempt
  })
  if (inboxRepublishButton) inboxRepublishButton.disabled = !marmotAccountRef || !marmotAccountOperations || !connection || connectionAttempt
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
  const hasSetup = Boolean(marmotAccountRef && marmotOnboardingPending)
  proposalTarget.replaceChildren()
  proposalTarget.classList.add('hidden')
  renderMobileOnboardingStatus(steps, actionsTarget, marmotOnboardingSnapshot, {
    hasSetup
  })
  $('refreshAccountMetadataButton').classList.toggle('hidden', !shouldOfferOptionalMetadataRefresh(marmotOnboardingSnapshot))
  renderLinkedDevices()
  const cancelSetup = $('cancelMarmotSetup')
  cancelSetup.classList.add('hidden')
  renderMobileAccountDeviceSummary(target, {
    accountRef: marmotAccountRef,
    accountError: marmotAccountError,
    deviceState: marmotDeviceState,
    connecting: connectionAttempt,
    onboardingPending: marmotOnboardingPending
  })
}

function openMarmotOnboardingEditor(action, step, discoveredProfile = null) {
  const editor = $('marmotOnboardingEditor')
  const fields = $('marmotOnboardingEditorFields')
  $('marmotOnboardingEditorSubmit').textContent = action === 'EditDiscoveryRelays' ? 'Search again' : 'Preview changes'
  editor.dataset.action = action
  editor.dataset.step = step
  const proposal = onboardingEditorProposal(marmotOnboardingSnapshot?.proposal, discoveredProfile)
  renderMobileOnboardingEditorFields(fields, action, step, proposal)
  editor.classList.remove('hidden')
  editor.dataset.initialDraft = snapshotOnboardingEditorDraft(editor)
}

function renderLinkedDevices() {
  const target = $('linkedDeviceList')
  if (!target) return
  renderMobileLinkedDevices(target, marmotDeviceState?.devices || [])
}

function renderDeviceLinkState() {
  const target = $('deviceLinkState')
  if (!target) return
  renderMobileDeviceLinkState(target, marmotDeviceLinkState)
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
  const { linkState, devices } = await session.operations.deviceLinkState()
  if (connection !== session) return
  if (marmotAccountRef !== accountRef) return
  marmotDeviceLinkState = linkState
  marmotDeviceState = mergeMobileLinkedDeviceRoster(marmotDeviceState, devices)
  marmotDeviceStateFetchedAt = Date.now()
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
  void chrome.action.setBadgeText({ text: '' })
  closePollVotes()
  stopSharedMediaPlayback(document)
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
  cancelInboxRelayDeclarationRetry()
  inboxRelayDeclarationReady = true
  connection = null
  onboardingProfileContext = null
  nativeSmartFolderMatchIds = new Map()
  exitMessageSelection(false)
  marmotAccountRef = null
  marmotAccountOperations = null
  marmotDeviceState = null
  marmotDeviceLinkState = null
  marmotDeviceStateFetchedAt = 0
  if (marmotDeviceLinkRefreshTimer) clearInterval(marmotDeviceLinkRefreshTimer)
  marmotDeviceLinkRefreshTimer = null
  marmotAccountError = null
  marmotOnboardingPending = false
  for (const image of document.querySelectorAll('#editGroupPhotoPreview, .chat-avatar')) {
    photoRequestGate.invalidate(image)
  }
  for (const cached of marmotGroupPhotoCache.values()) {
    if (cached?.url) URL.revokeObjectURL(cached.url)
  }
  marmotGroupPhotoCache.clear()
  profiles.clear()
  photoFailures.clear()
  outbox.clear()
  optimisticPendingSends.clear()
  unconfirmed = new Set()
  pendingMarmotMessageIdsForTimeline = new Set()
  marmotLatestMessageDeliveryForGroup = new Map()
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
window.addEventListener('focus', () => {
  if (connection) void checkActiveSigner()
  else void initialize()
})
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return
  if (connection) void checkActiveSigner()
  else void initialize()
})

async function publishKeyPackage() {
  const session = connection
  if (!session) return
  const button = $('newChat')
  button.disabled = true
  try {
    message('Preparing your invitation setup…')
    const entry = await session.operations.publishKeyPackage(session.relays)
    if (connection === session) message(entry.summary, entry.error, entry.warning)
  } catch (error) {
    if (connection === session) message(error?.message || String(error), true)
  } finally { if (button.isConnected) button.disabled = false }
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
    }).sort((left, right) => {
      const byTime = Number(left.timeline_at ?? left.created_at ?? 0) - Number(right.timeline_at ?? right.created_at ?? 0)
      return byTime || String(left.message_id_hex || left.id || '').localeCompare(String(right.message_id_hex || right.id || ''))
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
  const pending = outbox.pending(group.idStr)
  const { items } = projectMobileTimeline({
    allHistory,
    history,
    group,
    selfPubkey: session.pubkey,
    query,
    getMediaAttachments,
    sendingIds: new Set(pending.map(entry => entry.rumorId).filter(Boolean)),
    pending,
    isExpiredHistory: allHistory.length > history.length,
    createMessageItem: messageItem,
    onMovePendingToComposer: movePendingToComposer,
    onDiscardPending: discardPendingMessage
  })
  messageRows.sync(items)
  if (followLatest) list.scrollTop = list.scrollHeight
  updateLatestMessagesButton()
}

function updateMessageSelectionToolbar() {
  const selected = selectedMessages()
  const selectedCount = selected.length
  const pendingIds = new Set(outbox.pending(activeGroup?.idStr || '').map(entry => entry.rumorId).filter(Boolean))
  const singleCommittedSelection = selectedCount === 1 && !pendingIds.has(selected[0]?.id)
  const ownPubkey = String(connection?.pubkey || '').toLowerCase()
  const canDelete = Boolean(activeGroup?.marmotApp && ownPubkey && selectedCount > 0 && selected.every(rumor =>
    rumor?.kind === 9 && !rumor.deleted && !rumor.invalidated && !pendingIds.has(rumor.id) && String(rumor.pubkey || '').toLowerCase() === ownPubkey))
  const canForward = selectedCount > 0 && selected.every(rumor => forwardableMessage(rumor))
  const canSaveAttachments = selectedCount > 0 && selected.every(rumor => !pendingIds.has(rumor.id) &&
    getMediaAttachmentOutcomes(rumor.tags || []).some(outcome => outcome.kind === 'accepted'))
  renderMobileMessageSelectionToolbar(messageSelectionUi, {
    count: selectedCount,
    active: messageSelectionMode,
    canCopy: selectedCount > 0 && !selected.some(rumor => !visibleChatContent(rumor.content).trim()),
    canForward,
    canInspect: singleCommittedSelection,
    canSaveAttachments,
    canReply: singleCommittedSelection,
    canDelete
  })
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

async function deleteSelectedMessages() {
  const session = connection
  const group = activeGroup
  const messages = selectedMessages()
  const ownPubkey = String(session?.pubkey || '').toLowerCase()
  const pendingIds = new Set(outbox.pending(group?.idStr || '').map(entry => entry.rumorId).filter(Boolean))
  const eligible = Boolean(session && group?.marmotApp && messages.length && ownPubkey && messages.every(rumor =>
    rumor?.kind === 9 && !rumor.deleted && !rumor.invalidated && !pendingIds.has(rumor.id) && String(rumor.pubkey || '').toLowerCase() === ownPubkey))
  if (!eligible) return
  const confirmed = await confirmSidebarAction({
    title: messages.length === 1 ? 'Delete message for everyone?' : `Delete ${messages.length} messages for everyone?`,
    message: 'This sends a deletion request to the group. Other devices and relays may take time to receive it.',
    confirmLabel: 'Delete for everyone',
    destructive: true
  })
  if (!confirmed || connection !== session || activeGroup !== group) return

  let submitted = 0
  const dispositions = []
  let failure = null
  for (const rumor of messages) {
    if (connection !== session || activeGroup !== group) {
      failure = new Error('The active account or chat changed.')
      break
    }
    try {
      const outcome = await session.operations.deleteMessage(group, rumor)
      if (connection !== session || activeGroup !== group) return
      dispositions.push(outcome?.accept_disposition || 'unknown')
      submitted += 1
    } catch (error) {
      failure = error
      break
    }
  }
  if (connection !== session || activeGroup !== group) return
  exitMessageSelection(false)
  await showMessages()
  if (connection !== session || activeGroup !== group) return
  if (failure) {
    message(`${submitted} deletion request${submitted === 1 ? '' : 's'} submitted; the next request failed: ${failure?.message || 'unknown error'}.`, true)
  } else {
    const pendingCount = dispositions.filter(value => value === 'accepted_pending').length
    const unknownCount = dispositions.filter(value => value === 'completion_unknown').length
    const details = [
      pendingCount ? `${pendingCount} queued` : '',
      unknownCount ? `${unknownCount} with unknown delivery` : ''
    ].filter(Boolean).join('; ')
    message(`${submitted} deletion request${submitted === 1 ? '' : 's'} accepted${details ? ` (${details})` : ''}. Relay propagation may take time.`)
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
  const expiry = Number(rumor.retention_expires_at)
  renderMobileSelectedMessageInfo({
    content: $('selectedMessageInfoText'),
    sender: $('selectedMessageInfoSender'),
    timeLabel: $('selectedMessageInfoTimeLabel'),
    time: $('selectedMessageInfoTime'),
    id: $('selectedMessageInfoId'),
    expiryRow: $('selectedMessageInfoExpiryRow'),
    expiry: $('selectedMessageInfoExpiry'),
  }, {
    content: visibleChatContent(rumor.content).trim(),
    sender: rumor.pubkey === connection?.pubkey ? 'You' : formatPubkey(rumor.pubkey),
    timeLabel: rumor.pubkey === connection?.pubkey ? 'Sent' : 'Received',
    timeText: new Date(rumor.created_at * 1000).toLocaleString(),
    messageId: rumor.id,
    expiry: Number.isFinite(expiry) && expiry > 0 ? new Date(expiry * 1000).toLocaleString() : null,
  })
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
  renderMobileForwardTargets(forwardMessagesUi, targets)
  $('confirmForwardSelectedMessages').dataset.sourceGroupId = sourceGroup?.idStr || ''
  $('forwardSelectedMessagesStatus').textContent = ''
  $('confirmForwardSelectedMessages').textContent = 'Forward'
  openConversationSubview('forwardSelectedMessagesView', 'forwardSelectedMessages')
  $('forwardTargetSearch').focus()
}

function filterForwardTargets(query = '') {
  filterMobileForwardTargets(forwardMessagesUi, query)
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
  const oldest = [...state.older, ...(state.latest || [])].reduce((candidate, row) => {
    if (!candidate) return row
    const order = Number(row.timeline_at ?? 0) - Number(candidate.timeline_at ?? 0)
    return order < 0 || (order === 0 && String(row.message_id_hex || '').localeCompare(String(candidate.message_id_hex || '')) < 0) ? row : candidate
  }, null)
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
    state.older = [...state.older, ...page.messages]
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
  sharedMediaViewState = { accountRef, groupId: group.idStr, group, operations: connection.operations, category: 'Image', pages: new Map(), loading: false }
  $('sharedMediaTitle').textContent = `Shared media · ${group.name || 'Group'}`
  selectMobileSharedMediaTab($('sharedMediaFilters'), 'Image')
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
  if (reset) {
    pageState.items = []
    pageState.cursor = null
    pageState.hasMore = true
  }
  renderMobileSharedMediaLoading(list, loadMore, { reset })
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
      state.pages.set(category, pageState)
      renderMobileSharedMediaFailure(list, error, { preserveItems: !reset })
    }
  } finally {
    state.loading = false
    const visiblePage = state.pages.get(state.category)
    renderMobileSharedMediaPagination(loadMore, { hasMore: visiblePage?.hasMore })
    if (sharedMediaViewState === state && state.category !== category && !visiblePage) void loadSharedMediaPage(true)
  }
}

function renderSharedMediaItems(items) {
  const list = $('sharedMediaList')
  renderMobileSharedMediaItems(list, items, sharedMediaViewState?.category, {
    createCard: createSharedMediaButton
  })
}

function createSharedMediaButton(item, visual) {
  const state = sharedMediaViewState
  const key = `${connection.pubkey}:${state.groupId}:${item.rumor.id}:${item.index}:${item.attachment?.url || ''}`
  const cached = visual ? cachedMedia(key) : null
  const card = createMobileSharedMediaCard(item, {
    visual,
    author: formatPubkey(item.rumor.pubkey),
    previewUrl: cached?.url,
    onPreview: installPreview => void loadSharedMediaPreview(item, card.element, installPreview),
    onOpen: () => void openSharedMediaItem(item)
  })
  return card.element
}

async function loadSharedMediaPreview(item, card, installPreview) {
  const state = sharedMediaViewState
  if (!state || !item.attachment || item.previewLoading) return
  const session = connection
  if (!session) return
  item.previewLoading = true
  try {
    const data = await state.operations.downloadAttachment(state.group, item.rumor, item.index)
    if (connection !== session) {
      data.fill(0)
      return
    }
    const key = `${session.pubkey}:${state.groupId}:${item.rumor.id}:${item.index}:${item.attachment.url || ''}`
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

async function openSharedMediaItem(item) {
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
    const oldest = [...timeline.older, ...(timeline.latest || [])].reduce((candidate, row) => {
      if (!candidate) return row
      const order = Number(row.timeline_at ?? 0) - Number(candidate.timeline_at ?? 0)
      return order < 0 || (order === 0 && String(row.message_id_hex || '').localeCompare(String(candidate.message_id_hex || '')) < 0) ? row : candidate
    }, null)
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

function messageItem(rumor, history, group, { startsRun = true, showName = false, showAvatar = false } = {}) {
  return createMobileMessageItem(rumor, history, group, {
    selfPubkey: connection.pubkey,
    startsRun,
    showName,
    showAvatar,
    selectionMode: messageSelectionMode,
    selected: selectedMessageIds.has(rumor.id),
    onSelectionChange: (selected, id) => {
      if (selected) selectedMessageIds.add(id)
      else selectedMessageIds.delete(id)
    },
    onSelectionToolbarUpdate: updateMessageSelectionToolbar,
    getProfile: knownProfile,
    formatPubkey,
    setAvatar,
    projectPollView,
    renderPoll,
    renderReplyContext,
    renderContactCard,
    visibleChatContent,
    isUnconfirmed: id => unconfirmed.has(id) || pendingMarmotMessageIdsForTimeline.has(String(id).toLowerCase()),
    onDiscardFailedSend: (rumor, group) => void discardFailedSend(rumor, group),
    selectReplyTarget,
    getMediaAttachmentOutcomes,
    renderAttachments,
    reactionSummary: reactionSummaryFor,
    renderReactions
  })
}

function reactionSummaryFor(target, history, group) {
  return connection.operations.summarizeReactions(group, target, history)
}

async function discardFailedSend(rumor, group) {
  const session = connection
  if (!session || !group?.marmotApp || rumor?.invalidationStatus !== 'local_publish_failed') return
  const confirmed = await confirmSidebarAction({
    title: 'Discard failed message?',
    message: 'This removes the failed message and its encrypted media from this device. Nothing will be sent to the group.',
    confirmLabel: 'Discard message',
    destructive: true
  })
  if (!confirmed || connection !== session || activeGroup !== group) return
  try {
    const result = await session.operations.discardFailedSend(group, rumor)
    if (connection !== session || activeGroup !== group) return
    if (result?.outcome === 'discarded') {
      for (const hash of result.media_ciphertext_sha256 || []) {
        for (const [key, cached] of mediaUrlCache) {
          if (cached.attachment?.ciphertextSha256 !== hash) continue
          URL.revokeObjectURL(cached.url)
          mediaUrlCache.delete(key)
          mediaUrlCacheBytes -= cached.size
        }
      }
      await showMessages()
      message(result.erasure_pending ? 'Failed message discarded; secure storage cleanup will retry on the next deletion.' : 'Failed message discarded from this device.')
    } else if (result?.outcome === 'still_sending') {
      message('This group still has a send in progress. Wait for it to settle, then try again.', true)
    } else {
      message('This message is no longer a locally failed send. Refreshing the conversation.', true)
      await showMessages()
    }
  } catch (error) {
    message(error?.message || 'Could not discard the failed message.', true)
  }
}

function movePendingToComposer(entry) {
  if (hasDraft(readComposer())) {
    message('Send or clear what is in the message box first.', true)
    return
  }
  outbox.discard(entry.key)
  drafts.set(entry.chatId, { text: entry.text, reply: entry.reply, attachments: [...entry.attachments] })
  showDraft(entry.chatId)
  void showMessages()
  if (connection === entry.session) void refreshGroups()
}

function discardPendingMessage(entry) {
  outbox.discard(entry.key)
  void showMessages()
  if (connection === entry.session) void refreshGroups()
}

function renderAttachments(area, row, rumor, group) {
  const session = connection
  const attachmentOutcomes = getMediaAttachmentOutcomes(rumor.tags || [])
  const acceptedOutcomes = attachmentOutcomes.filter(outcome => outcome.kind === 'accepted')
  const attachments = acceptedOutcomes.map(outcome => outcome.attachment)
  const mediaKeys = attachments.map((attachment, index) => `${connection.pubkey}:${group.idStr}:${rumor.id}:${index}:${attachment.url}`)
  const ready = mediaKeys.map(cachedMedia)
  const rendered = renderMobileMessageAttachments(area, attachmentOutcomes, ready, {
    onLoad: async ({ button, content, accepted }) => {
      button.disabled = true
      button.textContent = 'Downloading and decrypting…'
      try {
        const results = await session.operations.downloadAttachments(group, rumor, accepted)
        const isCurrent = () => connection === session && activeGroup?.idStr?.toLowerCase() === group.idStr?.toLowerCase()
        if (!isCurrent()) {
          await consumeMediaDownloadResults(results, { isCurrent })
          return
        }
        content.replaceChildren()
        const outcome = await consumeMediaDownloadResults(results, {
          isCurrent,
          onReady: (result, index) => {
            const url = rememberMediaUrl(mediaKeys[index], result.attachment, result.data)
            if (!url) return false
            appendMobileAttachmentPreview(content, { url, attachment: result.attachment })
            return true
          }
        })
        if (outcome.stale) return
        if (outcome.failed) message('Some attachments could not be downloaded or decrypted.', true)
        button.disabled = false
        button.textContent = 'Reload attachments'
      } catch (error) {
        if (connection === session && activeGroup?.idStr?.toLowerCase() === group.idStr?.toLowerCase()) {
          button.disabled = false
          button.textContent = 'Retry download'
          message(error?.message || String(error), true)
        }
      }
    }
  })
  if (rendered?.shouldAutoLoad) {
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return
      observer.disconnect()
      if (!rendered.button.disabled && rendered.button.textContent.startsWith('Load ')) rendered.button.click()
    }, { root: $('messageList'), rootMargin: '250px 0px' })
    observer.observe(row)
  }
}

function renderReactions(row, target, history, group) {
  const reactions = reactionSummaryFor(target, history, group)
  renderMobileReactionControls(row, {
    reactions,
    quickReactions: QUICK_REACTIONS,
    label: reactionLabel,
    onView: emoji => showReactionDetails(target, group, history, reactions, emoji),
    onToggle: (emoji, choice) => sendReaction(target, emoji, group, choice)
  })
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
  renderMobileReactionDetails(filters, $('reactionDetailPeople'), state.reactions, state.selectedEmoji, {
    label: reactionLabel,
    displayName: pubkey => knownProfile(pubkey)?.name || formatPubkey(pubkey),
    formatAddress: formatPubkey,
    onSelect: emoji => {
      state.selectedEmoji = emoji
      renderReactionDetails()
    },
    onProfileNeeded: (pubkey, name) => {
      if (knownProfile(pubkey)?.name) return
      void profiles.get(pubkey).then(profile => {
        if (reactionDetailsState === state && name.isConnected && profile?.name) name.textContent = profile.name
      })
    },
    onRemove: async (selected, remove) => {
      const session = connection
      if (!session) return
      const group = state.group
      remove.disabled = true
      try {
        await session.operations.toggleReaction(group, state.target, selected.emoji, true)
        if (connection !== session || activeGroup !== group || reactionDetailsState !== state) return
        reactionDetailsState = null
        closeModal('reactionDetailsDialog')
        await showMessages()
        if (connection === session && activeGroup === group) message('Reaction removed.')
      } catch (error) {
        if (remove.isConnected) remove.disabled = false
        if (connection === session && activeGroup === group && reactionDetailsState === state) message(error?.message || String(error), true)
      }
    },
  })
}

function renderReactionDetailPeople() {
  renderReactionDetails()
}

function closeReactionDetails() {
  reactionDetailsState = null
  closeModal('reactionDetailsDialog')
}

async function sendReaction(target, emoji, group, control) {
  const session = connection
  if (!session) return
  control.disabled = true
  try {
    const removing = reactionSummaryFor(target, [], group).some(reaction => reaction.emoji === emoji && reaction.reacted)
    const action = await session.operations.toggleReaction(group, target, emoji, removing)
    if (connection !== session || activeGroup !== group) return
    await showMessages()
    if (connection === session && activeGroup === group) message(action === 'removed' ? 'Reaction removed.' : 'Reaction sent.')
  } catch (error) {
    if (control.isConnected) control.disabled = false
    if (connection === session && activeGroup === group) message(error?.message || String(error), true)
  } finally {
    if (control.isConnected) control.disabled = false
  }
}

function isMarmotAppGroup(group) {
  return Boolean(connection?.operations.isMarmotAppGroup(group))
}

function visibleChatContent(content) {
  return content.replace(/^nostr:nevent1[^\s\r\n]*(?:\r?\n|$)/, '')
}

function renderReplyContext(row, rumor, history) {
  const replyTag = (rumor.tags || []).find(tag => tag[0] === 'q' && /^[0-9a-f]{64}$/i.test(tag[1] || ''))
  if (!replyTag) return
  const parent = history.find(item => item.id === replyTag[1])
  const author = parent?.pubkey === connection.pubkey ? 'You' : parent ? formatPubkey(parent.pubkey) : 'Original message'
  const body = parent ? visibleChatContent(parent.content).trim() || getMediaAttachments(parent.tags || []).map(item => item.filename).join(', ') || 'Message' : 'Message is not in the loaded history.'
  renderMobileReplyPreview(row, { author, body: body.slice(0, 140) })
}

function renderContactCard(row, rumor) {
  const npub = rumor.content.match(/^nostr:(npub1[023456789acdefghjklmnpqrstuvwxyz]+)$/i)?.[1]
  const taggedPubkey = (rumor.tags || []).find(tag => tag[0] === 'p')?.[1]
  if (!npub || !/^[0-9a-f]{64}$/i.test(taggedPubkey || '') || decodeContactNpub(npub) !== taggedPubkey.toLowerCase()) return false
  renderMobileContactCard(row, npub, {
    onCopy: async address => {
    try {
      await navigator.clipboard.writeText(address)
      message('Contact profile address copied.')
    } catch (error) { message(error?.message || 'Could not copy the profile address.', true) }
    }
  })
  return true
}

function renderPoll(row, poll, group, view) {
  const session = connection
  const owner = `${session?.pubkey || ''}:${group.idStr || group.id}:${poll.id}`
  if (pollVotesState?.owner === owner && pollVotesState.signature !== (view.signature || '')) {
    pollVotesState.signature = view.signature || ''
    pollVotesState.view = view
    void pollVotesState.pager.refresh()
  }
  renderMobilePollCard(row, poll, view, {
    onVote: async next => {
      await session.operations.castPollVote(group, poll.id, next)
      if (connection !== session || activeGroup !== group) return
      await showMessages()
      if (connection === session && activeGroup === group) message('Vote sent.')
    },
    onViewVotes: () => openPollVotes(group, poll, view),
    pubkey: session.pubkey,
    formatPubkey,
    onError: error => {
      if (connection === session && activeGroup === group) message(error, true)
    }
  })
}

function openPollVotes(group, poll, view) {
  closePollVotes()
  const session = connection
  const owner = `${session?.pubkey || ''}:${group.idStr || group.id}:${poll.id}`
  const state = { owner, session, group, poll, view, signature: view.signature || '', pager: null }
  state.pager = createMobilePollVotesPager({
    read: (cursor, limit) => readPollVotes(session, group, poll, state.view, cursor, limit),
    isCurrent: () => pollVotesState === state && connection === session && activeGroup === group,
    onChange: snapshot => {
      if (pollVotesState !== state) return
      renderMobilePollVotesContent($('pollVotesContent'), snapshot, state.view.options, {
        pubkey: session?.pubkey,
        formatPubkey,
        profileFor,
        setAvatar,
        statusElement: $('pollVotesStatus'),
        onRetry: () => state.pager.retry(),
        onLoadMore: () => state.pager.loadMore(),
        documentRef: document
      })
    }
  })
  pollVotesState = state
  openModal('pollVotesDialog')
  void state.pager.refresh()
}

async function readPollVotes(session, group, poll, view, cursor, limit) {
  if (session?.backend === 'marmot-app') return session.operations.pollVotes(group, poll.id, cursor, limit)
  const all = [...(view.latestVotes || new Map()).entries()].map(([voter, entry]) => ({
    voter,
    voted_at: entry.vote?.created_at || 0,
    option_ids: entry.responses || []
  })).sort(comparePollVoteCursor)
  const after = cursor
    ? all.filter(vote => comparePollVoteCursor(vote, cursor) > 0)
    : all
  return { votes: after.slice(0, limit), has_more_after: after.length > limit }
}

function closePollVotes() {
  if (pollVotesState) pollVotesState.pager.dispose()
  pollVotesState = null
  closeModal('pollVotesDialog')
}

function debounce(run, delay = 150) {
  let timer = null
  return () => {
    clearTimeout(timer)
    timer = setTimeout(run, delay)
  }
}

bindMobileTimelineScroll({
  list: $('messageList'),
  latestButton: $('latestMessagesButton'),
  getActiveGroup: () => activeGroup,
  loadOlder: loadOlderTimeline,
  getFollowingLatest: () => followLatest,
  setFollowingLatest: value => { followLatest = value },
  updateLatestButton: updateLatestMessagesButton
})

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
  const session = connection
  if (!session) return
  if (pollVotesState && pollVotesState.group !== group) closePollVotes()
  if (group.recoveryRequired) {
    closeConversationSubview()
    activeGroup = group
    $('conversationTitle').textContent = group.name
    $('conversationView').classList.remove('hidden')
    mainView.classList.add('hidden')
    updateComposerAvailability()
    await showGroupDetails(group)
    if (connection !== session || activeGroup !== group) return
    return
  }
  closeConversationSubview()
  saveDraft()
  activeGroup = group
  showDraft(group.idStr)
  followLatest = true
  if (session.operations.isMarmotAppGroup(group) && group.memberCountStable !== true && group.conversationKind !== 'Direct') {
    const selectedGroup = group
    void session.operations.groupDetails(group).then(details => {
      if (connection !== session || activeGroup !== selectedGroup || !Number.isSafeInteger(details.member_count)) return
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
  if (connection !== session || activeGroup !== group) return
  await session.operations.updateUnread(group, false)
  if (connection !== session || activeGroup !== group) return
  await refreshGroups()
}

async function manageGroup(group, action) {
  const session = connection
  if (!session) return
  closeGroupMenu()
  if (action === 'leave') {
    await requestLeaveGroup(group)
    return
  }
  if (action === 'shared-media') {
    await showSharedMedia(group)
    return
  }
  if (session.operations.isMarmotAppGroup(group)) {
    try {
      if (action === 'details') {
        if ($('conversationView').classList.contains('hidden')) await openGroup(group)
        if (connection !== session || activeGroup !== group) return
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
          setChatUiState(group.idStr, { order: other.order }, session),
          setChatUiState(other.idStr, { order: group.order }, session)
        ])
        if (connection !== session) return
        await refreshGroups()
        if (connection !== session) return
        message('Chat order updated.')
        return
      } else if (action === 'pin' || action === 'mute' || action === 'archive') {
        await session.operations.chatAction(group.idStr, action, !group[{ pin: 'pinned', mute: 'muted', archive: 'archived' }[action]])
        if (connection !== session) return
      } else if (action === 'unread') {
        const shouldMarkUnread = !group.unread
        await session.operations.updateUnread(group, shouldMarkUnread)
        if (connection !== session) return
      } else if (action === 'delete') {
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
      if (connection !== session) return
      message(action === 'pin' ? (group.pinned ? 'Chat unpinned.' : 'Chat pinned.')
        : action === 'mute' ? (group.muted ? 'Notifications unmuted.' : 'Notifications muted.')
          : action === 'archive' ? (group.archived ? 'Chat restored.' : 'Chat archived.')
            : group.unread ? 'Chat marked read.' : 'Chat marked unread.')
    } catch (error) { if (connection === session) message(error?.message || String(error), true) }
    return
  }
  if (action === 'details') {
    if ($('conversationView').classList.contains('hidden')) await openGroup(group)
    if (connection !== session || activeGroup !== group) return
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
      await setChatUiState(group.idStr, { [field]: value }, session)
      if (connection !== session) return
      await refreshGroups()
      if (connection !== session) return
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
        setChatUiState(group.idStr, { order: other.order }, session),
        setChatUiState(other.idStr, { order: group.order }, session)
      ])
      if (connection !== session) return
      await refreshGroups()
      if (connection !== session) return
      message('Chat order updated.')
    } else if (action === 'rename') {
      await openGroupSettings(group)
    } else if (action === 'archive' || action === 'restore') {
      const shouldArchive = action === 'archive' && !group.archived
      await setChatUiState(group.idStr, { archived: shouldArchive }, session)
      if (connection !== session) return
      await refreshGroups()
      if (connection !== session) return
      message(shouldArchive ? 'Chat archived.' : 'Chat restored.')
    } else if (action === 'clear') {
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
      if (connection !== session) return
      message('Local message history cleared.')
    } else if (action === 'delete') {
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
    if (connection === session) message(error?.message || String(error), true)
  }
}

async function requestLeaveGroup(group) {
  const session = connection
  if (!session) return
  try {
    const plan = await session.operations.leavePlan(group)
    if (connection !== session) return
    if (plan.requiresAdminHandoff) {
      await openAdminHandoff(group, session)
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
    if (connection === session) message(error?.message || String(error), true)
  }
}

function updateGroupMenu(group) {
  const isMarmotApp = isMarmotAppGroup(group)
  renderMobileGroupMenu($('groupMenu'), group, { isMarmotApp })
  if (isMarmotApp) {
    void connection.operations.groupDetails(group).then(details => {
      if (activeGroup === group && !$('groupMenu').classList.contains('hidden')) {
        renderMobileGroupMenu($('groupMenu'), group, { isMarmotApp, canRename: details.self_is_admin })
      }
    }).catch(error => console.debug('[white-noise] group menu capabilities unavailable:', error?.message || error))
  }
}

function closeGroupMenu(restoreFocus = false) {
  closeMobileMenu($('groupMenu'), groupMenuTrigger, { restoreFocus })
  $('groupActions').setAttribute('aria-expanded', 'false')
  groupMenuTrigger = null
}

function closeNewChatMenu(restoreFocus = false) {
  closeMobileMenu($('newChatMenu'), $('newChat'), { restoreFocus })
}

function closeComposerMenu(restoreFocus = false) {
  closeMobileMenu($('composerMenu'), $('plusButton'), { restoreFocus })
}

function openGroupMenu(group, trigger) {
  if (groupMenuTrigger && groupMenuTrigger !== trigger) groupMenuTrigger.setAttribute('aria-expanded', 'false')
  activeGroup = group
  groupMenuTrigger = trigger
  updateGroupMenu(group)
  const menu = $('groupMenu')
  openMobileMenu(menu, trigger)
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
}

async function setChatUiState(groupId, patch, session = connection) {
  if (!session) return
  const key = `marmot:chat-ui:${session.pubkey}:${groupId}`
  const current = (await chrome.storage.local.get(key))[key] || {}
  await chrome.storage.local.set({ [key]: { ...current, ...patch } })
}

function showGroupDetails(group) {
  const session = connection
  return renderGroupDetails(group).catch(error => {
    if (connection === session) message(error?.message || String(error), true)
  })
}

async function renderGroupDetails(group) {
  const session = connection
  if (!session) return
  const recovery = session.operations.groupRecoveryState(group)
  if (recovery.required) {
    const content = $('groupDetailsContent')
    content.replaceChildren()
    renderMobileGroupDetails(content, group, {
      recoveryRequired: true,
      hydration_quarantine_reason: recovery.reason
    }, {
      onRetryHydration: button => void retryGroupRecovery(group, session, button)
    })
    openConversationSubview('groupDetailsView')
    return
  }
  const details = await session.operations.groupDetails(group)
  if (connection !== session) return
  const content = $('groupDetailsContent')
  content.replaceChildren()
  renderMobileGroupDetails(content, group, details, {
    onEdit: () => openGroupSettings(group),
    onEnableMedia: () => void enableGroupMedia(group)
  })
  let memberList
  memberList = mountMobileGroupMemberList(content, details.members || [], {
    matches: (member, query) => memberMatchesSearch(member, knownProfile(member.member_id_hex), query),
    renderMember: (parent, member) => {
      const pubkey = member.member_id_hex
      const cachedProfile = knownProfile(pubkey)
      const memberName = member.display_name || cachedProfile?.name || formatPubkey(pubkey)
      renderMobileGroupMember(parent, member, {
        name: memberName,
        profile: cachedProfile,
        canToggleAdmin: details.self_is_admin && details.supports_admin_changes && !member.is_self,
        canRemove: details.self_is_admin && !member.is_self,
        onAvatar: setAvatar,
        onProfileLoad: async key => {
          if (profiles.has(key)) return
          await profileFor(key)
          if (memberList.list.isConnected) memberList.render()
        },
        onToggleAdmin: () => updateGroupMember(group, member, 'set-admin', !member.is_admin),
        onRemove: () => updateGroupMember(group, member, 'remove')
      })
    }
  })
  if (isMarmotAppGroup(group)) {
    const deliveryStatus = mountMobileInviteDeliveryStatus(content)
    try { await refreshInviteDeliveryStatus(group, deliveryStatus) } catch (error) {
      console.warn('[white-noise] invitation delivery status could not be loaded', error?.message || error)
    }
  }
  if (connection !== session || activeGroup?.idStr !== group.idStr) return
  openConversationSubview('groupDetailsView')
}

async function retryGroupRecovery(group, session, button) {
  if (connection !== session || activeGroup?.idStr !== group.idStr) return
  button.disabled = true
  try {
    const recovered = await session.operations.retryGroupRecovery(group)
    if (connection !== session || activeGroup?.idStr !== group.idStr) return
    if (!recovered) {
      message('The conversation could not be recovered. Reconnect the account before retrying.', true)
      return
    }
    await refreshGroups()
    if (connection !== session || activeGroup?.idStr !== group.idStr) return
    const refreshedGroup = groups.find(item => item.idStr.toLowerCase() === group.idStr.toLowerCase()) || group
    activeGroup = refreshedGroup
    updateComposerAvailability()
    await showMessages()
    if (connection !== session || activeGroup?.idStr !== group.idStr) return
    await renderGroupDetails(refreshedGroup)
    message('Group recovery succeeded.')
  } catch (error) {
    if (connection === session && activeGroup?.idStr === group.idStr) message(error?.message || String(error), true)
  } finally {
    if (button.isConnected) button.disabled = false
  }
}

function openGroupSettings(group) {
  const session = connection
  return renderGroupSettings(group).catch(error => {
    if (connection === session) message(error?.message || String(error), true)
  })
}

async function renderGroupSettings(group) {
  const session = connection
  if (!session) return
  $('groupSettingsView').dataset.returnView = $('groupDetailsView').classList.contains('hidden') ? '' : 'groupDetailsView'
  const details = await session.operations.groupDetails(group)
  if (connection !== session) return
  if (!details.self_is_admin) throw new Error('Only a group admin can edit group details.')
  $('groupSettingsForm').dataset.originalRelays = JSON.stringify(details.relays || [])
  setMobileGroupRelayEditorAvailable($('groupRelayEditor'), !isMarmotAppGroup(group))
  $('editGroupRelays').value = (details.relays || []).join('\n')
  $('editGroupName').value = details.name || group.name
  $('editGroupDescription').value = details.description || ''
  $('editGroupPhoto').value = ''
  resetMobileGroupPhotoEditor($('groupSettingsForm'), $('editGroupPhotoPreview'), $('clearGroupPhoto'), {
    hasPhoto: isMarmotAppGroup(group) ? Boolean(details.image_present) : true
  })
  selectMobileGroupRetention($('editGroupRetention'), details.retention_seconds)
  $('groupSettingsForm').dataset.groupId = group.idStr
  $('groupSettingsForm').dataset.initialDraft = groupSettingsDraft($('groupSettingsForm'))
  openConversationSubview('groupSettingsView')
  await loadGroupPhoto(group, $('editGroupPhotoPreview'))
}

async function loadGroupPhoto(group, image) {
  const session = connection
  if (!session || !image) return false
  const isLatest = photoRequestGate.begin(image)
  const attempt = `${session.pubkey}:${group.idStr}:${group.epoch}`
  if (Date.now() - (photoFailures.get(attempt) ?? -PHOTO_RETRY) < PHOTO_RETRY) return false
  let result
  try {
    await session.blossomReady
    if (connection !== session || !image.isConnected || !isLatest()) return false
    result = await session.operations.readGroupImage(group, session.blossomServers)
    if (result.kind !== 'available' && result.reason !== 'no-image') photoFailures.set(attempt, Date.now())
    if (result.kind !== 'available' || connection !== session || !image.isConnected || !isLatest()) return false
    if (image === $('editGroupPhotoPreview') && $('groupSettingsForm').dataset.clearPhoto === 'true') return false
    const url = URL.createObjectURL(new Blob([result.bytes], { type: result.mediaType }))
    setGroupPhotoTarget(image, url)
    return true
  } catch (error) {
    photoFailures.set(attempt, Date.now())
    console.debug('[white-noise] group image unavailable:', error?.message || error)
  } finally {
    result?.bytes?.fill?.(0)
  }
  return false
}

async function loadMarmotAppGroupPhoto(group, image, knownDetails = null) {
  const session = connection
  if (!session?.accountRef || !image) return false
  const isLatest = photoRequestGate.begin(image)
  try {
    const details = knownDetails || await session.operations.groupDetails(group)
    if (connection !== session || !image.isConnected || !isLatest()) return false
    if (!details.image_present) {
      invalidateMarmotGroupPhoto(group.idStr, session)
      return false
    }
    const cacheKey = `${session.pubkey}:${group.idStr.toLowerCase()}`
    const cached = marmotGroupPhotoCache.get(cacheKey)
    if (cached?.hash === details.image_hash_hex) {
      if (!isLatest()) return false
      setGroupPhotoTarget(image, cached.url)
      return true
    }
    const downloaded = await session.operations.downloadGroupImage(group)
    const bytes = base64ToBytes(downloaded.plaintext_base64)
    try {
      if (connection !== session || !image.isConnected || !isLatest()) return false
      if (image === $('editGroupPhotoPreview') && $('groupSettingsForm').dataset.clearPhoto === 'true') return false
      const url = URL.createObjectURL(new Blob([bytes], { type: details.image_media_type || 'image/png' }))
      replaceMarmotGroupPhotoCache(cacheKey, { hash: details.image_hash_hex, url })
      setGroupPhotoTarget(image, url)
      return true
    } finally { bytes.fill(0) }
  } catch (error) {
    console.debug('[white-noise] MarmotApp group photo unavailable:', error?.message || error)
    return false
  }
}

function invalidateMarmotGroupPhoto(groupId, session = connection) {
  if (!session?.pubkey) return
  const key = `${session.pubkey}:${String(groupId).toLowerCase()}`
  replaceMarmotGroupPhotoCache(key, null)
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
    const disposition = isMarmotAppGroup(group)
      ? normalizeMarmotAcceptDisposition(result?.accept_disposition)
      : result?.accept_disposition
    if (connection !== session) return
    await refreshGroups()
    if (connection !== session) return
    const updated = groups.find(item => item.idStr === group.idStr)
    if (updated && activeGroup?.idStr === group.idStr && !$('groupDetailsView').classList.contains('hidden')) showGroupDetails(updated)
    message(disposition === 'completion_unknown'
      ? 'The encrypted media policy may not have propagated. Check the group before retrying.'
      : disposition === 'accepted_pending'
        ? 'Encrypted media policy queued; relay delivery is pending.'
        : 'Encrypted media enabled for this group.', disposition === 'completion_unknown')
  } catch (error) { if (connection === session) message(error?.message || String(error), true) }
}

function renderPendingAttachments() {
  composerShelf.setAttachments(pendingAttachments, {
    formatSize: formatBytes,
    onRemove: index => {
      pendingAttachments.splice(index, 1)
      renderPendingAttachments()
    }
  })
}

function addAttachments(files) {
  const maxAttachmentBytes = connection?.backend === 'marmot-app' ? MAX_ATTACHMENT_BYTES : MAX_COMPATIBILITY_ATTACHMENT_BYTES
  const selection = selectAttachmentsWithinBudget(pendingAttachments, [...files], maxAttachmentBytes)
  pendingAttachments = selection.accepted
  renderPendingAttachments()
  const notice = attachmentSelectionNotice(selection)
  if (notice) message(notice, true)
  else if (isAttachmentSelectionNotice($('message').textContent)) message('')
}

function formatBytes(size) {
  return size < 1024 * 1024 ? `${Math.ceil(size / 1024)} KB` : `${(size / 1024 / 1024).toFixed(1)} MB`
}

async function updateGroupMember(group, member, action, isAdmin) {
  const session = connection
  if (!session) return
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
      const disposition = isMarmotAppGroup(group)
        ? normalizeMarmotAcceptDisposition(result?.accept_disposition)
        : result?.accept_disposition
      if (connection !== session) return
      await refreshGroups()
      if (connection !== session) return
      const refreshed = groups.find(item => item.idStr.toLowerCase() === group.idStr.toLowerCase())
      if (refreshed && activeGroup?.idStr.toLowerCase() === group.idStr.toLowerCase() && !$('groupDetailsView').classList.contains('hidden')) {
        await showGroupDetails(refreshed)
        if (connection !== session) return
      }
      message(disposition === 'completion_unknown'
        ? 'The group could not confirm this member update. Check the group before retrying.'
        : disposition === 'accepted_pending'
          ? 'Member update queued; relay delivery is pending.'
          : action === 'remove' ? 'Member removal submitted.' : 'Admin role updated.',
      disposition === 'completion_unknown')
    } catch (error) {
      if (connection === session) message(error?.message || String(error), true)
    }
  } finally {
    pendingGroupMemberUpdates.delete(updateKey)
  }
}

async function openAdminHandoff(group, session = connection) {
  if (!session || connection !== session) return
  const details = await session.operations.groupDetails(group)
  if (connection !== session) return
  if (!details.self_is_admin) {
    message('You are no longer an admin of this group. Refresh group details and try again.', true)
    return
  }
  const members = details.members || []
  const candidates = members
    .filter(member => /^[0-9a-f]{64}$/i.test(member.member_id_hex || '') &&
      member.is_self !== true &&
      String(member.member_id_hex).toLowerCase() !== session.pubkey.toLowerCase())
    .map(member => member.member_id_hex)
  const admins = members.filter(member => member.is_admin).map(member => member.member_id_hex)
  if (!candidates.length) {
    message('You are the only group member and admin. This group cannot be left through a member handoff.', true)
    return
  }
  renderMobileAdminHandoff(adminHandoffUi, {
    groupName: group.name,
    candidates,
    admins,
    formatAddress: formatPubkey
  })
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
    const result = await session.operations.transferAdminAndLeave(group, $('adminSuccessor').value)
    if (connection !== session) {
      adminHandoffState = null
      closeModal('adminHandoffDialog')
      return
    }
    adminHandoffState = null
    closeModal('adminHandoffDialog')
    if (result?.status !== 'unknown') {
      activeGroup = null
      $('conversationView').classList.add('hidden')
      mainView.classList.remove('hidden')
    }
    await refreshGroups()
    if (connection !== session) return
    message(result?.status === 'unknown'
      ? 'The successor is an admin, but the leave outcome is unknown. Refresh group details before retrying.'
      : result?.status === 'pending'
        ? 'Admin transferred. The leave request is pending.'
        : 'Admin transferred. The leave request was submitted.')
  } catch (error) {
    if (connection === session) message(error?.message || String(error), true)
  } finally {
    if (submit.isConnected) submit.disabled = false
  }
})

async function backupChats() {
  const session = connection
  if (!session) { $('recoveryStatus').textContent = 'Connect your account before backing up chats.'; return }
  const button = $('backupChatsButton')
  button.disabled = true
  $('recoveryStatus').textContent = 'Encrypting chats and saving the backup to your vault…'
  try {
    const result = await session.operations.createRecoveryBackup(session.blossomServers || ['https://blossom.ditto.pub', 'https://blossom.primal.net'])
    if (connection !== session) return
    $('recoveryStatus').textContent = `Backup saved to your NCC vault · ${new Date(result.createdAt).toLocaleString()}`
    message('Encrypted chat backup saved to your NCC vault.')
  } catch (error) {
    if (connection !== session) return
    $('recoveryStatus').textContent = error?.message || String(error)
    message($('recoveryStatus').textContent, true)
  } finally { if (button.isConnected) button.disabled = false }
}

async function restoreChats() {
  const session = connection
  if (!session) { $('recoveryStatus').textContent = 'Connect your account before restoring chats.'; return }
  const button = $('restoreChatsButton')
  button.disabled = true
  const pubkey = session.pubkey
  const operations = session.operations
  $('recoveryStatus').textContent = 'Checking your vault and downloading the encrypted backup…'
  try {
    await disconnectCurrentAccount()
    const result = await operations.restoreRecoveryBackup(pubkey)
    let currentPubkey = null
    try { currentPubkey = await ncc.nostr.getPublicKey() } catch {}
    const switched = currentPubkey && currentPubkey.toLowerCase() !== pubkey.toLowerCase()
    $('recoveryStatus').textContent = switched
      ? `Chats restored for the account that started this operation · ${new Date(result.createdAt).toLocaleString()}. The active browser account changed; switch back to view those chats.`
      : `Chats restored from backup · ${new Date(result.createdAt).toLocaleString()}`
    message(switched
      ? 'Chats restored for the previously active account. Switch back to that account to view them.'
      : 'Chats restored. Reconnecting to relays…')
  } catch (error) {
    let currentPubkey = null
    try { currentPubkey = await ncc.nostr.getPublicKey() } catch {}
    if (!currentPubkey || currentPubkey.toLowerCase() === pubkey.toLowerCase()) {
      $('recoveryStatus').textContent = error?.message || String(error)
      message($('recoveryStatus').textContent, true)
    }
  } finally {
    if (button.isConnected) button.disabled = false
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
  const operations = marmotAccountOperations
  const session = connection
  const button = $('checkInboxRelaysButton')
  const status = $('inboxRelayHealth')
  const isCurrentOperation = () => isCurrentInboxRelayOperation({
    accountRef,
    operations,
    session,
    currentAccountRef: marmotAccountRef,
    currentOperations: marmotAccountOperations,
    currentSession: connection
  })
  if (!accountRef || !operations || !session || button.disabled) return
  button.disabled = true
  status.textContent = 'Checking this account’s invitation inbox relays…'
  try {
    const {
      health,
      overview,
      overviewAvailable,
      persistedInboxRelays,
      persistedInboxRelaysAvailable
    } = await loadInboxRelayCheck({
      getHealth: () => session.operations.checkAccountRelays(),
      getOverview: () => session.operations.accountOverview(),
      getInboxRelays: () => operations.accountInboxRelays?.() ?? Promise.resolve(null)
    })
    if (!isCurrentOperation()) return
    if (overviewAvailable) {
      marmotDeviceState = overview
      pendingMarmotInvites = (overview.chats || []).filter(chat => chat.row?.pending_confirmation)
      renderInvites()
    }
    const inboxRows = (health.rows || []).filter(row => (row.roles || []).includes('Inbox'))
    const reconnectButton = $('reconnectInboxRelaysButton')
    if (reconnectButton) reconnectButton.classList.toggle('hidden', !shouldOfferInboxRelayReconnect({ rows: inboxRows }))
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
        if (!isCurrentOperation()) return
        const unansweredRelays = result.relayReport?.unansweredRelays?.map(relayName) || []
        const relayFailures = result.relayReport?.failures || []
        if (reconnectButton) reconnectButton.classList.toggle('hidden', !shouldOfferInboxRelayReconnect({ rows: inboxRows, relayReport: result.relayReport }))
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
      } catch {
        giftWrapSummary = ' Encrypted-message lookup failed; relay responses are unavailable.'
      }
    }
    if (!isCurrentOperation()) return
    const declaredInboxRelays = persistedInboxRelaysAvailable ? persistedInboxRelays : null
    const declaredRelayDrift = declaredInboxRelays && JSON.stringify([...declaredInboxRelays].sort()) !== JSON.stringify(inboxRows.map(row => row.url).filter(Boolean).sort())
      ? ` Rust account record declares ${declaredInboxRelays.map(relayName).join(', ') || 'no Inbox relays'}, which differs from the relay-health report.`
      : ''
    const optionalReadWarnings = [
      !overviewAvailable ? 'MarmotApp invitation status could not be refreshed.' : '',
      !persistedInboxRelaysAvailable ? 'MarmotApp’s persisted Inbox relay declaration could not be read.' : ''
    ].filter(Boolean)
    const invitationSummary = overviewAvailable
      ? pendingMarmotInvites.length
        ? ` ${pendingMarmotInvites.length} pending invitation${pendingMarmotInvites.length === 1 ? '' : 's'} found.`
        : ' No pending invitation is currently recorded by MarmotApp.'
      : ''
    const inboxMessage = inboxRows.length
      ? `${summary || 'Inbox relay check completed.'}${warnings.length ? ` · ${warnings.join(', ').replace(/([a-z])([A-Z])/g, '$1 $2')}` : ''}.${declaredRelayDrift}${giftWrapSummary}${optionalReadWarnings.length ? ` ${optionalReadWarnings.join(' ')}` : ''} A healthy reply or an addressed gift wrap does not confirm MarmotApp processed this invitation.`
      : 'No inbox relays are configured for this account.'
    status.textContent = `${inboxMessage}${invitationSummary}${overviewAvailable ? ' Checking again refreshes account state; it cannot recover a Welcome the runtime has not received.' : ''}`
  } catch (error) {
    if (isCurrentOperation()) status.textContent = error?.message || String(error)
  } finally {
    button.disabled = !canCheckInboxRelays({
      accountRef: marmotAccountRef,
      session: connection,
      connectionAttempt
    })
  }
})
$('reconnectInboxRelaysButton').addEventListener('click', async () => {
  const accountRef = marmotAccountRef
  const operations = marmotAccountOperations
  const session = connection
  const button = $('reconnectInboxRelaysButton')
  const status = $('inboxRelayHealth')
  const isCurrentOperation = () => isCurrentInboxRelayOperation({
    accountRef,
    operations,
    session,
    currentAccountRef: marmotAccountRef,
    currentOperations: marmotAccountOperations,
    currentSession: connection
  })
  if (!canReconnectInboxRelays({ accountRef, operations, session, connectionAttempt }) || button.disabled) return
  button.disabled = true
  status.textContent = 'Reconnecting unavailable invitation inbox relays…'
  try {
    const health = await operations.checkAccountRelays()
    if (!isCurrentOperation()) return
    const inboxRows = (health.rows || []).filter(row => (row.roles || []).includes('Inbox'))
    const hostReport = await queryInboxGiftWrapSummary(
      ncc.nostr,
      inboxRows.map(row => row.url).filter(Boolean),
      session.pubkey,
      Math.floor(Date.now() / 1000) - 30 * 24 * 60 * 60
    )
    if (!isCurrentOperation()) return
    const unavailable = selectUnavailableInboxRelays(inboxRows, hostReport.relayReport)
    if (!unavailable.length) {
      status.textContent = 'All configured invitation inbox relays are connected. Check again to refresh relay status.'
      button.classList.add('hidden')
      return
    }
    const outcomes = await Promise.allSettled(unavailable.map(row => operations.reconnectAccountRelay(row.url)))
    if (!isCurrentOperation()) return
    status.textContent = summarizeInboxRelayReconnect(outcomes, unavailable.length)
    const failedOrUnavailable = outcomes.some(outcome =>
      outcome.status === 'rejected' || (outcome.status === 'fulfilled' && outcome.value?.status !== 'Connected')
    )
    button.classList.toggle('hidden', !failedOrUnavailable)
  } catch (error) {
    if (isCurrentOperation()) status.textContent = error?.message || String(error)
  } finally {
    button.disabled = !canReconnectInboxRelays({
      accountRef: marmotAccountRef,
      operations: marmotAccountOperations,
      session: connection,
      connectionAttempt
    })
  }
})
$('republishInboxRelaysButton').addEventListener('click', async () => {
  const accountRef = marmotAccountRef
  const operations = marmotAccountOperations
  const session = connection
  const button = $('republishInboxRelaysButton')
  const status = $('inboxRelayHealth')
  const isCurrentOperation = () => isCurrentInboxRelayOperation({
    accountRef,
    operations,
    session,
    currentAccountRef: marmotAccountRef,
    currentOperations: marmotAccountOperations,
    currentSession: connection
  })
  if (!accountRef || !operations || !session || button.disabled) return
  let relays
  try { relays = await operations.accountInboxRelays() }
  catch (error) {
    if (isCurrentOperation()) status.textContent = error?.message || String(error)
    return
  }
  if (!isCurrentOperation()) return
  if (!Array.isArray(relays) || relays.length === 0) {
    status.textContent = 'No Inbox relays are configured for this account. Complete Inbox relay setup first.'
    return
  }
  const approved = await confirmSidebarAction({
    title: 'Republish inbox relay declaration?',
    message: `MarmotApp will sign and republish this account’s Inbox relay declaration to ${relays.map(value => { try { return new URL(value).hostname } catch { return value } }).join(', ')}. This can help other devices and group senders discover where to deliver invitations.`,
    confirmLabel: 'Republish declaration'
  })
  if (!approved || !isCurrentOperation()) return
  button.disabled = true
  status.textContent = 'Republishing the Inbox relay declaration through MarmotApp…'
  try {
    await publishAccountInboxRelaysOnce(accountRef, operations)
    if (!isCurrentOperation()) return
    inboxRelayDeclarationReady = true
    cancelInboxRelayDeclarationRetry()
    if ($('message').textContent === INBOX_RETRY_EXHAUSTED_MESSAGE) message('Invitation inbox is ready.')
    status.textContent = inboxRelayRepublishSuccessMessage()
  } catch (error) {
    if (isCurrentOperation()) status.textContent = error?.message || String(error)
  } finally {
    button.disabled = !marmotAccountRef || !marmotAccountOperations || !connection || connectionAttempt
  }
})
$('manageMutedChats').addEventListener('click', () => {
  renderMutedChats()
  openSettingsSubview('mutedChatsView', 'manageMutedChats', 'notificationSettingsView')
})
$('closeMutedChats').addEventListener('click', closeSettingsSubview)
$('openAccountSettings').addEventListener('click', () => openSettingsSubview('accountSettingsView', 'openAccountSettings'))
$('settingsProfileCard').addEventListener('click', () => openSettingsSubview('accountSettingsView', 'settingsProfileCard'))
$('chatHomeProfileButton').addEventListener('click', showSettings)
$('switchProfileSettings').addEventListener('click', () => {
  void ncc.runtime.openIdentitySettings().catch(error => {
    message(error?.message || String(error), true)
  })
})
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
$('openGestureSettings').addEventListener('click', () => openSettingsSubview('gestureSettingsView', 'openGestureSettings'))
$('closeGestureSettings').addEventListener('click', closeSettingsSubview)
for (const side of ['left', 'right']) {
  chatGestureSettings.selectors[side].addEventListener('change', async event => {
    chatSwipeActions = normalizeChatSwipeActions({ ...chatSwipeActions, [side]: event.currentTarget.value })
    await chrome.storage.local.set({ chatSwipeActions })
    renderGroups($('search').value)
  })
}
chatGestureSettings.reset.addEventListener('click', async () => {
  chatSwipeActions = normalizeChatSwipeActions()
  renderMobileChatGestureSettings(chatGestureSettings, chatSwipeActions)
  await chrome.storage.local.set({ chatSwipeActions })
  renderGroups($('search').value)
})
$('openRecoverySettings').addEventListener('click', () => openSettingsSubview('recoverySettingsView', 'openRecoverySettings'))
$('closeRecoverySettings').addEventListener('click', closeSettingsSubview)
$('toggleArchived').addEventListener('click', () => {
  closeFolderMenu()
  const selectedFolder = folders.find(folder => folder.id === selectedFolderId)
  const currentlyArchived = showArchived || Boolean(selectedFolder?.rule?.archivedOnly)
  showArchived = !currentlyArchived
  showGroupChats = false
  selectedFolderId = 'all'
  renderGroups($('search').value)
})
$('chatTabChats').addEventListener('click', () => {
  closeFolderMenu()
  showArchived = false
  showGroupChats = false
  selectedFolderId = 'all'
  renderGroups($('search').value)
})
$('chatTabGroups').addEventListener('click', () => {
  closeFolderMenu()
  showArchived = false
  showGroupChats = true
  selectedFolderId = 'all'
  renderGroups($('search').value)
})
$('manageFolders').addEventListener('click', () => {
  const shortcut = $('manageFolders')
  const opening = !shortcut.classList.contains('folder-menu-open')
  shortcut.classList.toggle('folder-menu-open', opening)
  shortcut.setAttribute('aria-expanded', String(opening))
  renderFolderBar()
  if (opening) $('folderBar').querySelector('[role="menuitemradio"][aria-checked="true"]')?.focus()
})
function closeFolderMenu(restoreFocus = false) {
  const shortcut = $('manageFolders')
  shortcut.classList.remove('folder-menu-open')
  shortcut.setAttribute('aria-expanded', 'false')
  $('folderBar').classList.add('hidden')
  if (restoreFocus) shortcut.focus()
}
$('folderBar').addEventListener('keydown', event => {
  handleMobileMenuKeydown(event, $('folderBar'), closeFolderMenu, { stopEscape: true })
})
document.addEventListener('click', event => {
  const shortcut = $('manageFolders')
  if (!shortcut.classList.contains('folder-menu-open') || shortcut.contains(event.target) || $('folderBar').contains(event.target)) return
  closeFolderMenu()
})
$('groupActions').addEventListener('click', () => {
  if (!activeGroup) return
  if (!$('groupMenu').classList.contains('hidden') && groupMenuTrigger === $('groupActions')) {
    closeGroupMenu()
    return
  }
  openGroupMenu(activeGroup, $('groupActions'))
})
$('groupMenu').addEventListener('keydown', event => {
  handleMobileMenuKeydown(event, $('groupMenu'), closeGroupMenu)
})
$('groupMenu').addEventListener('click', event => {
  const action = event.target.closest('[data-group-action]')?.dataset.groupAction
  if (activeGroup && action) {
    void manageGroup(activeGroup, action)
  }
})
$('createFolderButton').addEventListener('click', () => openFolderEditor())
$('toggleFolderRuleMode').addEventListener('click', () => {
  void (async () => {
    const nextAdvanced = !folderEditorUi.advanced
    const confirmed = await confirmSidebarAction({
      title: nextAdvanced ? 'Use advanced filters?' : 'Use basic filters?',
      message: nextAdvanced
        ? 'Switching replaces the current basic conditions. Add at least one condition to the new rule tree before saving.'
        : 'Switching replaces the advanced rule tree with the basic filter settings.',
      confirmLabel: nextAdvanced ? 'Use advanced' : 'Use basic',
      destructive: true
    })
    if (!confirmed || !folderEditor) return
    folderEditorUi.setAdvanced(nextAdvanced, { resetTree: nextAdvanced })
  })()
})
$('cancelFolderEdit').addEventListener('click', () => closeFolderEditor())
$('folderEditorForm').addEventListener('submit', async event => {
  event.preventDefault()
  const editing = folderEditor
  const session = editing?.session
  if (!session) return
  if (connection !== session) {
    closeFolderEditor()
    message('The active account changed. Reopen folder management before saving.', true)
    return
  }
  const name = $('folderName').value.trim().slice(0, 40)
  if (!name) return
  if (folders.some(folder => folder.id !== editing.folderId && folder.name.toLowerCase() === name.toLowerCase())) {
    message('A folder with that name already exists.', true)
    $('folderName').focus()
    return
  }
  let participantPubkeys = []
  let advancedFilter = null
  if (folderEditorUi.advanced) {
    try { advancedFilter = smartFolderTreeUi.getFilter() }
    catch (error) {
      message(error?.message || String(error), true)
      smartFolderTreeUi.focus()
      return
    }
    if (!advancedFilter) {
      message('Add a complete condition to the advanced rule tree before saving.', true)
      smartFolderTreeUi.focus()
      return
    }
  } else {
    try { participantPubkeys = parseFolderParticipantInput($('folderParticipants').value, decodeContactNpub) }
    catch (error) {
      message(error?.message || String(error), true)
      $('folderParticipants').focus()
      return
    }
  }
  const description = $('folderDescription').value.trim().slice(0, 180)
  const sort = ['recent', 'name', 'unread'].includes($('folderSort').value) ? $('folderSort').value : 'recent'
  const rule = normalizeFolderRule({
    keyword: $('folderKeyword').value.trim().slice(0, 256),
    includeAll: $('folderIncludeAll').checked,
    unreadOnly: $('folderUnreadOnly').checked,
    mentionsOnly: $('folderMentionsOnly').checked,
    draftOnly: $('folderDraftOnly').checked,
    pendingSendOnly: $('folderPendingSendOnly').checked,
    groupsOnly: $('folderGroupsOnly').checked,
    directChatsOnly: $('folderDirectChatsOnly').checked,
    pinnedOnly: $('folderPinnedOnly').checked,
    archivedOnly: $('folderArchivedOnly').checked,
    participantPubkeys,
    participantMode: $('folderParticipantMode').value,
    participantNot: $('folderParticipantNot').checked,
    smartFilter: advancedFilter,
    includeMuted: $('folderIncludeMuted').checked
  })
  const updatedFolder = {
    ...(folders.find(folder => folder.id === editing.folderId) || {}),
    id: editing.folderId || crypto.randomUUID(), name, description, sort,
    showWhenEmpty: $('folderShowWhenEmpty').checked,
    rule
  }
  const updatedFolders = editing.folderId
    ? folders.map(folder => folder.id === editing.folderId ? updatedFolder : folder)
    : [...folders, updatedFolder]
  const submit = $('saveFolderEdit')
  submit.disabled = true
  try { await saveFolders(session, updatedFolders) }
  catch (error) { submit.disabled = false; message(error?.message || String(error), true); return }
  if (connection !== session) return
  folders = updatedFolders
  folderEditor = null
  $('folderEditorForm').classList.add('hidden')
  $('folderManagerList').classList.remove('hidden')
  $('createFolderButton').classList.remove('hidden')
  $('folderManagerTitle').textContent = 'Chat folders'
  $('folderManagerSubtitle').textContent = 'Organize your chats'
  submit.disabled = false
  if (rule.participantPubkeys.length || smartFolderFilterReferences(rule.smartFilter, 'PARTICIPANTS') || rule.smartFilter) {
    await refreshGroups()
    if (connection !== session) return
  }
  renderFolderManager()
  renderGroups($('search').value)
  $('folderManagerList').querySelector(`[data-folder-edit="${CSS.escape(updatedFolder.id)}"]`)?.focus()
})
$('closeFolderManager').addEventListener('click', () => folderEditor ? closeFolderEditor() : closeMainSubview())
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
  handleMobileSharedMediaTabKeydown(event, $('sharedMediaFilters'))
})

function selectSharedMediaCategory(tab) {
  if (!tab || !sharedMediaViewState) return
  stopSharedMediaPlayback($('sharedMediaList'))
  sharedMediaViewState.category = tab.dataset.mediaFilter
  selectMobileSharedMediaTab($('sharedMediaFilters'), tab.dataset.mediaFilter)
  const cached = sharedMediaViewState.pages.get(sharedMediaViewState.category)
  if (cached) {
    renderSharedMediaItems(cached.items)
    renderMobileSharedMediaPagination($('loadMoreSharedMedia'), { hasMore: cached.hasMore })
  } else void loadSharedMediaPage(true)
}
$('cancelGroupSettings').addEventListener('click', closeGroupSettings)
$('keepEditorChanges').addEventListener('click', () => finishEditorDiscard(false))
$('discardEditorChanges').addEventListener('click', () => finishEditorDiscard(true))
$('closeReactionDetails').addEventListener('click', closeReactionDetails)
bindMobileGroupPhotoEditor({
  form: $('groupSettingsForm'),
  preview: $('editGroupPhotoPreview'),
  input: $('editGroupPhoto'),
  clearButton: $('clearGroupPhoto'),
  resolveGroup: groupId => groups.find(item => item.idStr === groupId),
  loadPhoto: loadGroupPhoto
})
$('groupSettingsForm').addEventListener('submit', async event => {
  event.preventDefault()
  const form = event.currentTarget
  const group = groups.find(item => item.idStr === form.dataset.groupId)
  const session = connection
  if (!group || !session) return
  const isCurrentEdit = () => connection === session && form.dataset.groupId === group.idStr && !$('groupSettingsView').classList.contains('hidden')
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
    if (!isCurrentEdit()) return
    const result = await session.operations.saveGroupSettings(group, {
      name: $('editGroupName').value.trim(),
      description: $('editGroupDescription').value.trim(),
      retentionSeconds: retention,
      relays: relayListChanged ? requestedRelays : null,
      photo: photoData,
      clearPhoto,
      blossomReady: session.blossomReady,
      blossomServers: session.blossomServers
    })
    const disposition = isMarmotAppGroup(group)
      ? normalizeMarmotAcceptDisposition(result?.acceptDisposition)
      : result?.acceptDisposition
    if (connection !== session) return
    if (photo || clearPhoto) {
      if (isMarmotAppGroup(group)) invalidateMarmotGroupPhoto(group.idStr)
      else photoFailures.clear()
    }
    if (!isCurrentEdit()) {
      message(disposition === 'completion_unknown'
        ? 'The group update may not have propagated. Check the group before retrying.'
        : disposition === 'accepted_pending'
          ? 'Group update queued; relay delivery is pending.'
          : 'Group details updated for members.', disposition === 'completion_unknown')
      return
    }
    closeConversationSubview()
    await refreshGroups()
    if (connection !== session) return
    const refreshed = groups.find(item => item.idStr.toLowerCase() === group.idStr.toLowerCase())
    if (refreshed) {
      if (activeGroup?.idStr.toLowerCase() === group.idStr.toLowerCase()) {
        activeGroup = refreshed
        $('conversationTitle').textContent = refreshed.name
        await showMessages()
        if (connection !== session || activeGroup !== refreshed) return
        showGroupDetails(refreshed)
      } else {
        message(disposition === 'completion_unknown'
          ? 'The group update may not have propagated. Check the group before retrying.'
          : disposition === 'accepted_pending'
            ? 'Group update queued; relay delivery is pending.'
            : 'Group details updated for members.', disposition === 'completion_unknown')
        return
      }
    } else return
    message(disposition === 'completion_unknown'
      ? 'The group update may not have propagated. Check the group before retrying.'
      : disposition === 'accepted_pending'
        ? 'Group update queued; relay delivery is pending.'
        : 'Group details updated for members.', disposition === 'completion_unknown')
  } catch (error) {
    if (connection === session) message(error?.message || String(error), true)
  } finally {
    if (submit.isConnected) submit.disabled = false
  }
})
bindMobileMenuOutsideDismissal(document, [
  { insideSelector: '#groupMenu, #groupActions, .row-menu', close: closeGroupMenu },
  { insideSelector: '#newChatMenu, #newChat', close: closeNewChatMenu },
  { insideSelector: '#composerMenu, #plusButton', close: closeComposerMenu }
])
document.addEventListener('keydown', event => {
  const modal = [...document.querySelectorAll('.modal-backdrop:not(.hidden)')].at(-1)
  if (modal && handleMobileModalKeydown(event, modal, {
    documentRef: document,
    onEscape: activeModal => {
      if (activeModal.id === 'sidebarActionConfirmDialog') {
        finishSidebarActionConfirmation(false)
        return
      }
      if (activeModal.id === 'adminHandoffDialog') adminHandoffState = null
      if (activeModal.id === 'pollVotesDialog') { closePollVotes(); return }
      if (activeModal.id === 'editorDiscardDialog') finishEditorDiscard(false)
      else closeModal(activeModal.id)
    }
  })) return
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
  restoreSettingsOrigin()
})
$('connectButton').addEventListener('click', () => void connect())
$('connectButtonSettings').addEventListener('click', () => { void connect() })
$('refreshDeviceLink').addEventListener('click', async event => {
  const button = event.currentTarget
  const session = connection
  const accountRef = marmotAccountRef
  if (!session?.accountRef || session.accountRef !== accountRef) return
  button.disabled = true
  try { await refreshDeviceLinkState() }
  catch (error) {
    if (connection === session && marmotAccountRef === accountRef) message(error?.message || String(error), true)
  }
  finally { if (button.isConnected) button.disabled = false }
})
$('startDeviceLink').addEventListener('click', async event => {
  const button = event.currentTarget
  const session = connection
  const accountRef = marmotAccountRef
  if (!session?.accountRef || !accountRef || session.accountRef !== accountRef) return
  button.disabled = true
  try {
    await session.operations.startDeviceLink()
    if (connection !== session || marmotAccountRef !== accountRef) return
    await refreshDeviceLinkState()
    if (connection !== session || marmotAccountRef !== accountRef) return
    message('Device link request started. Confirm the matching code on both devices before linking.')
  } catch (error) {
    if (connection === session && marmotAccountRef === accountRef) message(error?.message || String(error), true)
  } finally { if (button.isConnected) button.disabled = false }
})
$('deviceLinkState').addEventListener('click', async event => {
  const button = event.target.closest('[data-device-action]')
  const session = connection
  const accountRef = marmotAccountRef
  if (!button || !session?.accountRef || !accountRef || session.accountRef !== accountRef) return
  button.disabled = true
  try {
    const action = button.dataset.deviceAction
    const promptId = button.dataset.promptId
    await session.operations.deviceLinkAction(action, {
      promptId,
      label: $('deviceLinkLabel').value.trim() || 'NCC Browser',
      addAllChats: $('deviceLinkAddAll').checked,
      bringHistory: $('deviceLinkBringHistory').checked
    })
    if (connection !== session || marmotAccountRef !== accountRef) return
    await refreshDeviceLinkState()
    if (connection !== session || marmotAccountRef !== accountRef) return
    await refreshGroups()
  } catch (error) {
    if (connection === session && marmotAccountRef === accountRef) message(error?.message || String(error), true)
  } finally { if (button.isConnected) button.disabled = false }
})
$('linkedDeviceList').addEventListener('click', async event => {
  const button = event.target.closest('[data-device-action]')
  const session = connection
  const accountRef = marmotAccountRef
  if (!button || !session?.accountRef || session.accountRef !== accountRef) return
  const card = button.closest('.device-link-card')
  const slotIdHex = button.dataset.slotId
  button.disabled = true
  try {
    if (button.dataset.deviceAction === 'rename') {
      await session.operations.updateLinkedDevice('rename', slotIdHex, card.querySelector('[data-device-label]').value.trim())
      if (connection !== session || marmotAccountRef !== accountRef) return
      message('Device name updated.')
    } else if (button.dataset.deviceAction === 'settings') {
      const settings = Object.fromEntries([...card.querySelectorAll('[data-device-setting]')]
        .map(input => [input.dataset.deviceSetting, input.checked]))
      await session.operations.updateLinkedDevice('settings', slotIdHex, settings)
      if (connection !== session || marmotAccountRef !== accountRef) return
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
      if (connection !== session || marmotAccountRef !== accountRef) return
      await session.operations.updateLinkedDevice('remove', slotIdHex)
      if (connection !== session || marmotAccountRef !== accountRef) return
      message('Device removal requested. MarmotApp will show when it is still pending.')
    }
    if (connection !== session || marmotAccountRef !== accountRef) return
    marmotDeviceState = await session.operations.accountOverview()
    if (connection !== session || marmotAccountRef !== accountRef) return
    renderMarmotDeviceStatus()
    await refreshDeviceLinkState()
  } catch (error) {
    if (connection === session && marmotAccountRef === accountRef) message(error?.message || String(error), true)
  } finally { if (button.isConnected) button.disabled = false }
})
$('cancelMarmotSetup').addEventListener('click', async event => {
  const button = event.currentTarget
  const accountRef = marmotAccountRef
  const accountOperations = marmotAccountOperations
  if (!accountRef || !accountOperations || !marmotOnboardingPending || connectionAttempt) return
  button.disabled = true
  try {
    await accountOperations.cancelOnboarding()
    if (marmotAccountRef !== accountRef || marmotAccountOperations !== accountOperations) return
    marmotOnboardingPending = false
    marmotAccountError = null
    marmotAccountRef = null
    marmotAccountOperations = null
    marmotOnboardingSnapshot = null
    onboardingProfileContext = null
    profiles.clear()
    renderMarmotDeviceStatus()
    message('MarmotApp account setup cancelled.')
  } catch (error) {
    if (marmotAccountRef !== accountRef || marmotAccountOperations !== accountOperations) return
    marmotAccountError = error?.message || String(error)
    renderMarmotDeviceStatus()
    message(marmotAccountError, true)
  } finally {
    if (button.isConnected) button.disabled = connectionAttempt
  }
})
$('marmotOnboardingActions').addEventListener('click', async event => {
  const editButton = event.target.closest('[data-onboarding-edit]')
  if (editButton) {
    if (!marmotAccountRef || !marmotAccountOperations || connectionAttempt) return
    const action = editButton.dataset.onboardingEdit
    const step = editButton.dataset.onboardingStep
    // EditRelays requires a concrete selection. Calling the Rust action while
    // opening the form sends no selection and MarmotApp correctly rejects it.
    // Show the editor first; submission then creates the reviewed proposal.
    const accountRef = marmotAccountRef
    const accountOperations = marmotAccountOperations
    const revision = marmotOnboardingSnapshot?.revision
    editButton.disabled = true
    try {
      const discoveredProfile = action === 'EditProfile' && step === 'Profile'
        ? await profileFor(accountRef)
        : null
      if (marmotAccountRef !== accountRef || marmotAccountOperations !== accountOperations || marmotOnboardingSnapshot?.revision !== revision) {
        message('Account setup changed while loading profile metadata. Review the latest setup step and try again.', true)
        return
      }
      openMarmotOnboardingEditor(action, step, discoveredProfile)
    } finally {
      if (editButton.isConnected) editButton.disabled = false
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
  const isCurrentOnboarding = () =>
    marmotAccountRef === accountRef && marmotAccountOperations === accountOperations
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
    if (retryingProfileDiscovery) {
      const result = await retryProfileDiscovery({
        lookupCache: profiles,
        pubkey: accountRef,
        isCurrent: isCurrentOnboarding,
        retry: () => accountOperations.onboardingAction(
          action, step, revision, marmotOnboardingSnapshot.recovery_epoch
        )
      })
      if (result.stale || !isCurrentOnboarding()) return
      marmotOnboardingSnapshot = result.onboarding
      if (result.profile) renderAccountProfile(result.profile)
    } else {
      const snapshot = await accountOperations.onboardingAction(
        action, step, revision, marmotOnboardingSnapshot.recovery_epoch
      )
      if (!isCurrentOnboarding()) return
      marmotOnboardingSnapshot = snapshot
    }
    marmotOnboardingPending = !marmotOnboardingSnapshot.ready
    if (marmotOnboardingPending) {
      message(action.startsWith('Use') || action.startsWith('Remove') ? 'Relay repair preview updated. Review it before approving.' : 'Account setup updated. Review the remaining steps in Settings.', true)
    } else {
      const accountState = await accountOperations.accountOverview()
      if (!isCurrentOnboarding()) return
      marmotDeviceState = accountState
      message('MarmotApp account setup is complete. Connect the account to load chats.')
    }
  } catch (error) {
    if (!isCurrentOnboarding()) return
    marmotAccountError = error?.message || String(error)
    try {
      const snapshot = await accountOperations.onboardingSnapshot()
      if (!isCurrentOnboarding()) return
      marmotOnboardingSnapshot = snapshot
    } catch {}
    if (!isCurrentOnboarding()) return
    marmotOnboardingPending = Boolean(marmotOnboardingSnapshot && !marmotOnboardingSnapshot.ready)
    message(marmotAccountError, true)
  } finally {
    connectionAttempt = false
    button.disabled = false
    renderMarmotDeviceStatus()
  }
})
$('refreshAccountMetadataButton').addEventListener('click', async event => {
  if (!marmotAccountRef || !marmotAccountOperations || connectionAttempt) return
  const accountRef = marmotAccountRef
  const accountOperations = marmotAccountOperations
  const isCurrent = () => marmotAccountRef === accountRef && marmotAccountOperations === accountOperations
  const button = event.currentTarget
  button.disabled = true
  connectionAttempt = true
  marmotOnboardingPending = true
  marmotAccountError = null
  renderMarmotDeviceStatus()
  try {
    marmotOnboardingSnapshot = await refreshOptionalAccountMetadata({
      accountOperations,
      accountRef,
      snapshot: marmotOnboardingSnapshot,
      isCurrent,
      onSnapshot: snapshot => {
        if (isCurrent()) marmotOnboardingSnapshot = snapshot
      }
    })
    if (!isCurrent()) return
    marmotOnboardingPending = !marmotOnboardingSnapshot.ready
    message('Account details refreshed.')
  } catch (error) {
    if (!isCurrent()) return
    marmotAccountError = error?.message || String(error)
    try {
      const snapshot = await accountOperations.onboardingSnapshot()
      if (!isCurrent()) return
      marmotOnboardingSnapshot = snapshot
    } catch {}
    marmotOnboardingPending = Boolean(marmotOnboardingSnapshot && !marmotOnboardingSnapshot.ready)
    message(marmotAccountError, true)
  } finally {
    connectionAttempt = false
    if (button.isConnected) button.disabled = false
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
  const accountRef = marmotAccountRef
  const revision = marmotOnboardingSnapshot.revision
  const recoveryEpoch = marmotOnboardingSnapshot.recovery_epoch
  const isCurrentOnboarding = () => marmotAccountRef === accountRef && marmotAccountOperations === accountOperations
  const edit = collectMobileOnboardingEdit(editor, action)
  connectionAttempt = true
  marmotAccountError = null
  const confirmed = action !== 'EditDiscoveryRelays' || await confirmSidebarAction({
    title: 'Change discovery sources?',
    message: 'Changing discovery sources reruns account setup now. MarmotApp may publish setup records for other steps that become ready. Review any repair proposal before approving it.',
    confirmLabel: 'Change sources'
  })
  if (!confirmed || !isCurrentOnboarding() || marmotOnboardingSnapshot?.revision !== revision) {
    connectionAttempt = false
    renderMarmotDeviceStatus()
    if (confirmed) message('Account setup changed while the confirmation was open. Review the latest setup step and try again.', true)
    return
  }
  renderMarmotDeviceStatus()
  try {
    const result = await runFencedOnboardingAction({
      accountRef,
      accountOperations,
      revision,
      recoveryEpoch,
      action,
      step,
      edit,
      getAccountRef: () => marmotAccountRef,
      getAccountOperations: () => marmotAccountOperations
    })
    if (result.stale || !isCurrentOnboarding()) return
    marmotOnboardingSnapshot = result.snapshot
    marmotOnboardingPending = !marmotOnboardingSnapshot.ready
    dismissOnboardingEditor(editor)
    message('Proposal prepared. Review every field below before approving it.')
  } catch (error) {
    if (!isCurrentOnboarding()) return
    marmotAccountError = error?.message || String(error)
    try {
      const snapshot = await accountOperations.onboardingSnapshot()
      if (!isCurrentOnboarding()) return
      marmotOnboardingSnapshot = snapshot
    } catch {}
    if (!isCurrentOnboarding()) return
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
  openMobileMenu($('newChatMenu'), $('newChat'))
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
  handleMobileMenuKeydown(event, $('newChatMenu'), closeNewChatMenu, { stopEscape: true })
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
  const enabled = contactAction === 'invite' && isMarmotAppGroup(activeGroup)
  let pubkeys
  try {
    pubkeys = parseInviteAddresses($('contactAddress').value, decodeContactNpub, connection?.pubkey)
  } catch { pubkeys = [] }
  renderMobileInitialAdminChoices(target, pubkeys, {
    selected: inviteInitialAdminPubkeys,
    formatAddress: formatPubkey,
    enabled,
    onToggle: (pubkey, enabled) => {
      if (enabled) inviteInitialAdminPubkeys.add(pubkey)
      else inviteInitialAdminPubkeys.delete(pubkey)
    }
  })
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
  renderMobileContactPickerStep({
    page: $('contactsPicker'),
    title: $('contactsPickerTitle'),
    back: $('closeContactsPicker'),
    tools: $('contactsPicker').querySelectorAll('.contacts-picker-tools'),
    list: $('contactsList'),
    directForm: $('directAddressForm'),
    selectedReview: $('selectedInviteReview'),
    reviewAction: $('useSelectedInviteContacts'),
  }, {
    purpose: contactPickerPurpose,
    reviewing,
    selectedCount: selectedInviteContacts.size,
    onRenderReview: renderSelectedInviteReview,
  })
}
function renderSelectedInviteReview() {
  const target = $('selectedInviteReview')
  const contacts = [...contactEntries, ...relayProfileEntries]
  const canChooseAdmins = isMarmotAppGroup(activeGroup)
  const members = [...selectedInviteContacts.values()].map(pubkey => {
    const key = pubkey.toLowerCase()
    const contact = contacts.find(item => String(item.pubkey || '').toLowerCase() === key)
    const profile = knownProfile(pubkey)
    const name = contact?.displayName?.trim() || contact?.name?.trim() || profile?.name || shortPubkey(pubkey)
    return { pubkey, name, profile, address: formatPubkey(pubkey), isAdmin: inviteInitialAdminPubkeys.has(key) }
  })
  renderMobileSelectedInviteReview(target, members, {
    canChooseAdmins,
    onAvatar: setAvatar,
    onToggleAdmin: (pubkey, enabled) => {
      const key = pubkey.toLowerCase()
      if (enabled) inviteInitialAdminPubkeys.add(key)
      else inviteInitialAdminPubkeys.delete(key)
    },
    onRemove: pubkey => {
      const key = pubkey.toLowerCase()
      selectedInviteContacts.delete(key)
      inviteInitialAdminPubkeys.delete(key)
      renderContactPickerStep()
    }
  })
}
let contactEntries = []
let relayProfileEntries = []
async function loadContacts(refresh) {
  const list = $('contactsList')
  renderMobileContactLoading(list, refresh)
  try {
    let state = refresh ? await ncc.contacts.refresh() : await ncc.contacts.state()
    if (!state?.list) state = await ncc.contacts.refresh()
    contactEntries = Array.isArray(state?.list?.contacts) ? state.list.contacts : []
    renderContactChoices($('contactSearch').value)
  } catch (error) {
    renderMobileContactFailure(list, error)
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
  const eligibleKeys = contactPickerPurpose === 'invite'
    ? new Set(filterInvitePubkeys(contactEntries.map(contact => contact.pubkey), [...inviteGroupMemberIds, ...invitePendingRecipientIds], connection?.pubkey).eligible)
    : null
  renderMobileContactChoices(list, {
    contacts: contactEntries,
    relayProfiles: relayProfileEntries,
    query,
    purpose: contactPickerPurpose,
    eligibleKeys,
    selectedKeys: new Set(selectedInviteContacts.keys()),
    nameFor: contact => contact.displayName?.trim() || contact.name?.trim() || contact.nip05?.trim() || shortPubkey(contact.pubkey),
    formatAddress: shortPubkey,
    onAvatar: setAvatar,
    observe: button => contactAvatarObserver.observe(button),
    onSelect: (contact, name, choice) => {
      if (contactPickerPurpose === 'invite') {
        const key = contact.pubkey.toLowerCase()
        if (selectedInviteContacts.has(key)) selectedInviteContacts.delete(key)
        else selectedInviteContacts.set(key, contact.pubkey)
        renderContactPickerStep()
        renderContactChoices($('contactSearch').value)
      } else {
        void startDirectChat(contact.pubkey, name, choice)
      }
    },
  })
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
  const session = connection
  if (!session) { message('Connect your browser account first.', true); return }
  let pubkey
  try { pubkey = decodeContactNpub(address) }
  catch (error) { message(error?.message || String(error), true); return }
  if (!name || name === 'New chat') name = `Chat · ${shortPubkey(pubkey)}`
  if (button) button.disabled = true
  $('contactsList').setAttribute('aria-busy', 'true')
  try {
    message(`Starting an encrypted chat with ${name}.`)
    const groupId = (await session.operations.startDirectConversation(pubkey, name, session.relays)).group_id_hex
    if (connection !== session) return
    closeContactsPicker()
    await refreshGroups()
    if (connection !== session) return
    const entry = groups.find(item => item.idStr.toLowerCase() === String(groupId).toLowerCase())
    if (entry) {
      await openGroup(entry)
      if (connection !== session || activeGroup !== entry) return
    }
    if (connection === session) message(`Chat started with ${name}.`)
  } catch (error) {
    if (connection === session) message(error?.message || String(error), true)
  }
  finally {
    if ($('contactsList').isConnected) $('contactsList').removeAttribute('aria-busy')
    if (button?.isConnected) button.disabled = false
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
  const session = connection
  if (!session) { message('Connect your browser account first.', true); return }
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
    if (connection !== session) return
    const created = await session.operations.createGroup(
      name,
      $('groupDescription').value,
      Number($('groupRetention').value),
      initialImage,
      {
        relays: session.relays,
        blossomReady: session.blossomReady,
        blossomServers: session.blossomServers
      }
    )
    if (connection !== session) return
    const groupId = created.group_id_hex
    photoWarning = created.photo_warning || ''
    if (!groupId) throw new Error('MarmotApp did not create the group. Check member readiness and try again.')
    closeMainSubview()
    $('groupDescription').value = ''
    $('groupRetention').value = '0'
    $('groupInitialImage').value = ''
    await refreshGroups()
    if (connection !== session) return
    const entry = groups.find(item => item.idStr.toLowerCase() === String(groupId).toLowerCase())
    if (entry) {
      await openGroup(entry)
      if (connection !== session || activeGroup !== entry) return
    }
    message(photoWarning ? `Group created, but its photo could not be set: ${photoWarning}. You can retry in group settings.` : 'Group created.', Boolean(photoWarning))
  } catch (error) {
    if (connection === session) message(error?.message || String(error), true)
  } finally { if ($('createGroupButton').isConnected) $('createGroupButton').disabled = false }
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
  if (menu.classList.contains('hidden')) openMobileMenu(menu, $('plusButton'))
  else closeComposerMenu()
  const open = !menu.classList.contains('hidden')
  const mediaActions = [$('addMediaButton'), $('addFileButton')]
  const mediaHint = $('mediaUnavailableHint')
  mediaHint.textContent = 'This group’s settings allow text only.'
  mediaHint.classList.add('hidden')
  if (!open) return
  if (!activeGroup || !isMarmotAppGroup(activeGroup)) {
    mediaActions.forEach(button => button.classList.remove('hidden'))
    return
  }
  mediaActions.forEach(button => button.classList.add('hidden'))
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
  handleMobileMenuKeydown(event, $('composerMenu'), closeComposerMenu, { stopEscape: true })
})
$('selectMessagesButton').addEventListener('click', enterMessageSelection)
$('exitMessageSelection').addEventListener('click', () => exitMessageSelection())
$('copySelectedMessages').addEventListener('click', () => void copySelectedMessages())
$('deleteSelectedMessages').addEventListener('click', () => void deleteSelectedMessages())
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
$('createPollButton').addEventListener('click', () => {
  closeComposerMenu()
  $('pollForm').reset()
  pollCreateUi.resetOptions()
  pollCreateUi.addOption('Option 1')
  pollCreateUi.addOption('Option 2')
  openConversationSubview('pollCreateView', 'plusButton')
  $('pollQuestion').focus()
})
$('cancelPoll').addEventListener('click', closeConversationSubview)
$('pollForm').addEventListener('submit', async event => {
  event.preventDefault()
  if (!connection || !activeGroup) { message('Open a group and connect your browser account first.', true); return }
  const session = connection
  const group = activeGroup
  const button = $('pollForm').querySelector('button[type="submit"]')
  const options = [...$('pollOptions').querySelectorAll('input')].map(input => input.value)
  button.disabled = true
  try {
    await session.operations.createPoll(group, $('pollQuestion').value, options, $('pollType').value)
    if (connection !== session || activeGroup !== group) return
    closeConversationSubview()
    await showMessages()
    if (connection === session && activeGroup === group) message('Poll posted.')
  } catch (error) {
    if (connection === session && activeGroup === group) message(error?.message || String(error), true)
  } finally { if (button.isConnected) button.disabled = false }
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
  } catch (error) {
    if (connection === submissionSession && activeGroup === submissionGroup) message(error?.message || String(error), true)
  } finally { if (button.isConnected) button.disabled = false }
})

function renderInviteOutcomeResults(rows) {
  renderMobileInviteOutcomeResults($('inviteOutcomeResults'), rows)
}
$('sendButton').addEventListener('click', () => {
  const text = $('composer').value.trim()
  if ((!text && !pendingAttachments.length) || !activeGroup || !connection) return
  // Everything the message needs is taken now, because the open chat can change
  // before sending finishes.
  const chat = activeGroup
  outbox.submit(chat.idStr, { text, reply: replyTarget, attachments: [...pendingAttachments], group: chat, session: connection })
  void refreshGroups()
  $('composer').value = ''
  composerField.resize()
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
  return session.operations.sendMessage(
    group,
    text,
    reply,
    attachments,
    id => { entry.rumorId = id },
    async id => { await setUnconfirmed(session, id, true) }
  )
}

function messageSent(entry, result) {
  if (entry.group?.marmotApp && ['accepted_pending', 'completion_unknown'].includes(result?.acceptDisposition)) {
    rememberPendingSend(optimisticPendingSends, entry.chatId, result.rumorId)
  }
  if (result?.queuedDelivery && result.id) void setUnconfirmed(entry.session, result.id, true)
  const copy = messageDeliveryCopy(entry, result)
  message(copy.text, copy.error)
  if (connection === entry.session) void refreshGroups()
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
  if (connection === entry.session) void refreshGroups()
  if (activeGroup?.idStr === entry.chatId) void showMessages()
}
$('composer').addEventListener('keydown', event => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); $('sendButton').click() } })
$('saveButton').addEventListener('click', async () => {
  if (connectionAttempt) return
  const session = connection
  const relays = $('relayInput').value.split(/\r?\n/).map(value => value.trim()).filter(Boolean)
  if (!relays.length || !relays.every(value => /^wss:\/\//i.test(value))) { message('Relay addresses must start with wss://.', true); return }
  const normalizedRelays = [...new Set(relays.map(normalizeRelayUrl))]
  const keyPackageEncoding = $('keyPackageEncoding').value === 'mdk08-raw' ? 'mdk08-raw' : 'framed'
  const fallbackRelays = withWhiteNoiseFallbacks(normalizedRelays)
  let relayOutcome = null
  if (session) {
    connectionAttempt = true
    renderMarmotDeviceStatus()
  }
  try {
    if (session) {
      if (session.accountRef && !sameRelays(session.relays, normalizedRelays)) marmotUpdateGeneration += 1
      relayOutcome = await session.operations.applyRelaySettings({
        previousRelays: session.relays,
        relays: normalizedRelays,
        fallbackRelays,
        live: session.live,
        inviteListener: session.inviteListener
      })
    }
    await chrome.storage.local.set({ relays: normalizedRelays, relaysConfigured: true, keyPackageEncoding })
  } catch (error) {
    if (session?.accountRef && connection === session) void watchMarmotAppUpdates(session)
    if (!session || connection === session) message(error?.message || String(error), true)
    return
  } finally {
    if (session) {
      connectionAttempt = false
      renderMarmotDeviceStatus()
    }
  }
  window.__NCC_WHITE_NOISE_KEY_PACKAGE_ENCODING__ = keyPackageEncoding
  selectedRelays = normalizedRelays
  if (session) {
    await checkActiveSigner()
    if (connection !== session) {
      message(connection
        ? 'Relay list saved and the active account reconnected with the new relays.'
        : 'Relay list saved. Reconnect your browser account to apply the new relays.')
      return
    }
  }
  if (session && relayOutcome) {
    liveConnection = relayOutcome.live
    const updatedSession = {
      ...session,
      relays: selectedRelays,
      fallbackRelays,
      live: relayOutcome.live,
      inviteListener: relayOutcome.inviteListener
    }
    connection = updatedSession
    if (relayOutcome.refreshGroupWatcher) {
      groupWatchStop?.()
      watchClient(connection)
    }
    await refreshGroups()
    if (connection !== updatedSession) return
    await refreshInvites()
    if (connection !== updatedSession) return
    if (relayOutcome.refreshAccountWatcher) void watchMarmotAppUpdates(updatedSession)
    if (relayOutcome.refreshDeviceLinkState) await refreshDeviceLinkState()
    if (connection !== updatedSession) return
    message(relayOutcome.summary, relayOutcome.error)
  } else message('Relay list saved. It will be used when you connect your browser account.')
})
$('relayInput').setAttribute('placeholder', 'Primary relays, one per line. White Noise EU/US are selected by default.')
$('search').addEventListener('input', debounce(() => renderGroups($('search').value)))
const chatHomeHeader = $('chatHomeHeaderMount')
const mobileChatSearch = chatHomeHeader.querySelector('.search')
const mobileChatSearchButton = $('chatHomeSearchButton')
createMobileChatSearch({
  heading: chatHomeHeader,
  container: mobileChatSearch,
  trigger: mobileChatSearchButton,
  input: $('search'),
  onQuery: query => renderGroups(query)
})
async function initialize() {
  if (initializationAttempt || connection || connectionAttempt) return
  initializationAttempt = true
  try {
    const { connectedSignerPubkey, onboardingSignerPubkey } = await chrome.storage.local.get([
      'connectedSignerPubkey', 'onboardingSignerPubkey'
    ])
    const savedPubkey = onboardingSignerPubkey || connectedSignerPubkey
    if (!savedPubkey) {
      await load()
      return
    }

    setStatus('Checking browser account…')
    const activePubkey = await ncc.nostr.getPublicKey()
    if (String(activePubkey).toLowerCase() !== String(savedPubkey).toLowerCase()) {
      await chrome.action.setBadgeText({ text: '' })
      await load()
      message('The signed-in browser account changed. Connect account to load its chats.', true)
      return
    }
    await connect()
  } catch (error) {
    await load()
    message(`Could not verify the signed-in browser account: ${error?.message || String(error)}`, true)
    return
  } finally {
    initializationAttempt = false
  }
}

void initialize()
