import { coalesce, createOutbox, createKeyedList, QUICK_REACTIONS, reactionLabel, projectMarmotPoll, summarizeMarmotReactions, getMediaAttachments, getMediaAttachmentOutcomes, formatPubkey, decodeContactNpub, encodeContactNpub } from './panel-runtime.bundle.js'
import { filesFromClipboard } from './clipboard-files.js'
import { resolveAccountDiscoveryRelays } from './account-discovery-relays.js'
import { createProfileLookupCache, retryProfileDiscovery } from './profile-cache.js'
import { applyMarmotAppRelayChange, createMarmotAppSession, createMarmotUiOperations } from './marmot-app-session.js'
import { localDayKey, messagesShareSenderRun, transcriptSenderDecoration, usesDirectTranscriptChrome } from './timeline-presentation.js'
import { parseInviteAddresses } from './invite-input.js'
import { inviteDeliveryStateLabel, summarizeMemberInvites } from './invite-outcome.js'
import { groupRelayListFromInput, sameRelaySet } from './group-relay-input.js'
const defaults = { relays: ['wss://relay.eu.whitenoise.chat', 'wss://relay.us.whitenoise.chat'], desktopNotifications: false, keyPackageEncoding: 'framed' }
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
function base64ToBytes(value) {
  const binary = atob(value)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index)
  return bytes
}
const modalReturnFocus = new WeakMap()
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

const mainView = $('mainView')
const settingsView = $('settingsView')
let connection = null
let connectionAttempt = false
let marmotAccountRef = null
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
const observedGroupInstances = new WeakSet()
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
  if (!connection || !group?.marmotApp || !connection.operations.inviteDeliveries) return
  const [deliveries, pending] = await Promise.all([
    connection.operations.inviteDeliveries(group),
    connection.operations.pendingWelcomeDeliveries()
  ])
  const groupDeliveries = (Array.isArray(deliveries) ? deliveries : []).filter(item => item.group_id_hex === group.idStr)
  const retryable = (Array.isArray(pending) ? pending : []).filter(item => item.group_id_hex === group.idStr)
  if (!groupDeliveries.length && !retryable.length) return
  const heading = document.createElement('strong')
  heading.textContent = 'Invitation delivery'
  target.append(heading)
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
    button.textContent = 'Retry Welcome'
    row.append(document.createTextNode(' '), button)
    target.append(row)
  }
  target.classList.remove('hidden')
}

document.addEventListener('click', async event => {
  const button = event.target.closest('button[data-retry-welcome-id]')
  if (!button || !connection || !activeGroup) return
  button.disabled = true
  try {
    await connection.operations.redeliverWelcome(button.dataset.retryWelcomeId)
    await refreshInviteDeliveryStatus(activeGroup)
    message('Welcome retry submitted. Relay acceptance still does not confirm recipient receipt or joining.')
  } catch (error) {
    message(error?.message || String(error), true)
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
  const returnFocusId = activePage?.dataset.returnFocusId || 'groupActions'
  for (const page of document.querySelectorAll('#conversationView > .conversation-subview')) page.classList.add('hidden')
  $('conversationView').classList.remove('conversation-subview-open')
  for (const page of document.querySelectorAll('#conversationView > .conversation-subview')) delete page.dataset.returnFocusId
  $(returnFocusId).focus()
}

function closeGroupSettings() {
  const returnView = $('groupSettingsView').dataset.returnView
  delete $('groupSettingsView').dataset.returnView
  if (returnView && $(returnView)) {
    openConversationSubview(returnView)
    return
  }
  closeConversationSubview()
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

function folderStorageKey() {
  return connection ? `marmot:folders:${connection.pubkey}` : null
}

async function saveFolders() {
  const key = folderStorageKey()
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
    rename.addEventListener('click', async () => {
      const next = prompt('Rename folder', folder.name)?.trim().slice(0, 40)
      if (!next || next === folder.name) return
      if (folders.some(item => item.id !== folder.id && item.name.toLowerCase() === next.toLowerCase())) { message('A folder with that name already exists.', true); return }
      folder.name = next
      await saveFolders()
      renderFolderManager()
      renderGroups($('search').value)
    })
    const remove = document.createElement('button')
    remove.type = 'button'
    remove.className = 'secondary'
    remove.textContent = 'Delete'
    remove.addEventListener('click', async () => {
      if (!confirm(`Delete “${folder.name}”? Chats will stay in All.`)) return
      folders = folders.filter(item => item.id !== folder.id)
      await Promise.all(groups.filter(group => group.folderId === folder.id).map(group => setChatUiState(group.idStr, { folderId: null })))
      if (selectedFolderId === folder.id) selectedFolderId = 'all'
      await saveFolders()
      await refreshGroups()
      renderFolderManager()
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
  button.classList.toggle('hidden', !activeGroup || !isAwayFromLatest || Boolean($('messageSearch').value.trim()))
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

function watchClient(client) {
  groupWatchStop?.()
  if (!client) return
  groupWatchStop = window.MarmotCompanion.watchGroups(client, update => {
    if (connection?.client !== client) return
    void refreshGroups().then(updateComposerAvailability)
    if (update?.type === 'invite-received') void refreshInvites()
  }, error => console.warn('[white-noise] group watcher failed', error))
  if (client.backend !== 'marmot-wasm') {
    client.invites.on('decrypted', () => void refreshInvites())
    client.invites.on('read', () => void refreshInvites())
  }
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
    try { marmotDeviceState = await ncc.marmot.accountOverview(marmotAccountRef) }
    catch (error) { console.warn('[white-noise] MarmotApp chat list refresh failed', error?.message || error) }
  }
  const loaded = connection.client
    ? await window.MarmotCompanion.listGroups(connection.client)
    : []
  const loadedGroups = await Promise.all(loaded.map(async group => {
    const history = retainedHistory(group, await window.MarmotCompanion.history(group))
    if (!observedGroupInstances.has(group)) {
      observedGroupInstances.add(group)
      group.on('changed', () => void refreshGroups())
      const historyChanged = () => {
        void refreshGroups()
        if (activeGroup?.idStr === group.idStr) void showMessages()
      }
      group.history.on('removed', historyChanged)
      group.history.on('cleared', historyChanged)
      group.history.on('rumor', rumor => {
        if (activeGroup?.idStr !== group.idStr && (rumor?.kind === 9 || rumor?.kind === 1068) && rumorIsRetained(group, rumor)) {
          void setChatUiState(group.idStr, { unread: true })
          if (rumor.pubkey !== connection?.pubkey) void notifyIncomingMessage(rumor, group)
        }
        historyChanged()
      })
    }
    const key = `marmot:chat-ui:${connection.pubkey}:${group.idStr}`
    const uiState = (await chrome.storage.local.get(key))[key] || {}
    const lastChatMessage = history.find(rumor => rumor.kind === 9 || rumor.kind === 1068)
    const preview = lastChatMessage?.kind === 1068 ? `Poll: ${lastChatMessage.content}` : lastChatMessage?.content.startsWith('nostr:') ? 'Shared a contact' : lastChatMessage?.content
    return { id: group.snapshot.id, idStr: group.idStr, name: group.snapshot.groupData?.name || 'Encrypted group', memberCount: group.snapshot.members?.length, memberCountStable: Array.isArray(group.snapshot.members), epoch: String(group.snapshot.epoch ?? '—'), status: group.status || 'active', instance: group, last: lastChatMessage ? { ...lastChatMessage, content: preview } : null, archived: Boolean(uiState.archived), pinned: Boolean(uiState.pinned), muted: Boolean(uiState.muted), unread: Boolean(uiState.unread), folderId: typeof uiState.folderId === 'string' ? uiState.folderId : null, order: Number.isFinite(uiState.order) ? uiState.order : loaded.indexOf(group) }
  }))
  const legacyIds = new Set(loadedGroups.map(group => group.idStr.toLowerCase()))
  const runtimeChats = marmotDeviceState?.available ? marmotDeviceState.chats || [] : []
  const runtimeGroups = await Promise.all(runtimeChats.flatMap((chat, index) => {
    const row = chat.row
    if (!row?.group_id_hex || legacyIds.has(String(row.group_id_hex).toLowerCase())) return []
    return [async () => {
      const key = `marmot:chat-ui:${current.pubkey}:${row.group_id_hex}`
      const saved = (await chrome.storage.local.get(key))[key] || {}
      const last = row.last_message
      return {
        id: row.group_id_hex,
        idStr: row.group_id_hex,
        name: marmotPresentationTitle(chat.presentation?.title) || row.title || row.group_name || 'Encrypted group',
        conversationKind: row.conversation_kind,
        memberCount: Number.isSafeInteger(row.member_count) ? row.member_count : undefined,
        memberCountStable: Number.isSafeInteger(row.member_count),
        status: row.disbanding ? 'leaving' : row.pending_confirmation ? 'pending confirmation' : 'active',
        instance: null,
        marmotApp: true,
        last: last ? { id: last.message_id_hex, content: last.deleted ? 'Message deleted' : last.plaintext, created_at: last.timeline_at } : null,
        archived: Boolean(row.archived),
        pinned: Boolean(row.pinned),
        muted: Boolean(row.muted),
        unread: Boolean(row.has_unread),
        folderId: typeof saved.folderId === 'string' ? saved.folderId : null,
        order: Number.isFinite(saved.order) ? saved.order : index
      }
    }]
  }).map(load => load()))
  // The account may have been switched or disconnected while this was loading.
  if (connection !== current) return
  groups = [...runtimeGroups, ...loadedGroups]
  renderGroups($('search').value)
}

function marmotPresentationTitle(value) {
  if (typeof value === 'string') return value
  if (value && typeof value.Literal === 'string') return value.Literal
  if (value && typeof value.literal === 'string') return value.literal
  if (value && typeof value.UnnamedGroup === 'object') return 'Group'
  return ''
}

function notifyIncomingMessage(rumor, group) {
  if (!desktopNotifications || !rumor?.id || notifiedEventIds.has(rumor.id)) return
  if (activeGroup?.idStr === group.idStr) return
  notifiedEventIds.add(rumor.id)
  if (notifiedEventIds.size > 500) notifiedEventIds.delete(notifiedEventIds.values().next().value)
  const key = `marmot:chat-ui:${connection.pubkey}:${group.idStr}`
  void chrome.storage.local.get(key).then(saved => {
    if (saved[key]?.muted) return
    return chrome.notifications.create({ title: 'White Noise', message: 'New encrypted message' })
  }).catch(error => console.debug('[white-noise] notification unavailable:', error?.message || error))
}

async function loadInvites() {
  const current = connection
  if (!current) return
  try {
    const invites = current.client
      ? await window.MarmotCompanion.getInvites(current.client)
      : []
    if (connection !== current) return
    pendingInvites = invites
    if (marmotAccountRef) {
      try {
        marmotDeviceState = await ncc.marmot.accountOverview(marmotAccountRef)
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
    if (review.kind === 'marmot-app') {
      await review.connection.operations.chatAction(review.item.row.group_id_hex, 'accept_invite')
      await refreshGroups()
      await refreshInvites()
      message('Joined the encrypted group.')
    } else if (!await acceptInvite(review.item)) return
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
    if (review.kind === 'marmot-app') {
      await review.connection.operations.chatAction(review.item.row.group_id_hex, 'decline_invite')
      await refreshGroups()
      await refreshInvites()
      message('Invitation dismissed.')
    } else if (!await dismissInvite(review.item)) return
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
      await window.MarmotCompanion.dismissInvite(current.client, item.rumor)
      if (connection !== current || marmotAccountRef !== accountRef) return
    }
    for (const item of marmotAppInvites) {
      await current.operations.chatAction(item.row.group_id_hex, 'decline_invite')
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

async function acceptInvite(item) {
  try {
    message('Joining the encrypted group…')
    await window.MarmotCompanion.joinInvite(connection.client, item.rumor)
    pendingInvites = pendingInvites.filter(invite => invite.rumor.id !== item.rumor.id)
    renderInvites()
    await refreshGroups()
    message('Joined the encrypted group.')
    return true
  } catch (error) { message(error?.message || String(error), true); return false }
}

async function dismissInvite(item) {
  try {
    await window.MarmotCompanion.dismissInvite(connection.client, item.rumor)
    pendingInvites = pendingInvites.filter(invite => invite.rumor.id !== item.rumor.id)
    renderInvites()
    message('Invitation dismissed.')
    return true
  } catch (error) { message(error?.message || String(error), true); return false }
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
    setStatus('Configuring MarmotApp relays…')
    await ncc.marmot.configureRelays(relays)
    setStatus('Setting up MarmotApp account…')
    marmotAccountRef = await ensureMarmotAppAccount(publicKey, relays)
    marmotDeviceState = await ncc.marmot.accountOverview(marmotAccountRef)
    try { marmotDeviceLinkState = await ncc.marmot.deviceLinkSnapshot(marmotAccountRef) }
    catch (error) { console.warn('[white-noise] MarmotApp device-link snapshot failed', error?.message || error) }
    renderMarmotDeviceStatus()
    renderDeviceLinkState()
    let runtime = createMarmotAppSession(
      publicKey,
      marmotAccountRef,
      marmotDeviceState?.marmot_identity_hex || marmotAccountRef
    )
    if (!runtime) {
      runtime = await window.MarmotCompanion.connectWasm(relays, null, stage => setStatus(stage))
    }
    connection = {
      ...runtime,
      relays,
      fallbackRelays,
      operations: createMarmotUiOperations(runtime, {
        marmot: ncc.marmot,
        compatibility: window.MarmotCompanion,
        decodeBase64: base64ToBytes
      })
    }
    document.body.dataset.backend = runtime.backend
    updateComposerAvailability()
    liveConnection = runtime.live
    watchClient(runtime.client)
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
      const result = await ncc.marmot.waitForUpdate()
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

async function ensureMarmotAppAccount(publicKey, relays) {
  const accounts = await ncc.marmot.listAccounts()
  const account = accounts.find(item => String(item.account_id_hex || '').toLowerCase() === publicKey.toLowerCase())
  let accountRef
  let snapshot
  let discoveryRelays
  if (account) {
    accountRef = account.account_id_hex
    if (account.unlinked) throw new Error('This device was removed from the Marmot account. Start a fresh device link from an already linked device.')
    setStatus('Restoring MarmotApp account…')
    await ncc.marmot.attachExternalSigner(publicKey)
    snapshot = await ncc.marmot.onboardingSnapshot(accountRef)
  } else {
    setStatus('Starting MarmotApp onboarding…')
    discoveryRelays = await resolveAccountDiscoveryRelays(ncc.nostr, publicKey, relays)
    snapshot = await ncc.marmot.beginExternalSignerOnboarding(publicKey, {
      default_relays: relays,
      inbox_relays: relays,
      discovery_relays: discoveryRelays
    })
    accountRef = snapshot.account_id_hex
  }
  marmotAccountRef = accountRef
  marmotOnboardingSnapshot = snapshot
  marmotOnboardingPending = Boolean(snapshot && !snapshot.ready)
  renderMarmotDeviceStatus()
  if (snapshot && !snapshot.ready) {
    setStatus('Resuming MarmotApp onboarding…')
    snapshot = await ncc.marmot.runOnboarding(accountRef)
    if (!snapshot.ready && !snapshot.proposal) {
      discoveryRelays ||= await resolveAccountDiscoveryRelays(ncc.nostr, publicKey, relays)
      const discoveryActionStep = (snapshot.steps || [])
        .find(step => step.actions?.includes('EditDiscoveryRelays'))?.step
      if (discoveryActionStep) {
        snapshot = await ncc.marmot.onboardingAction(
          accountRef,
          'EditDiscoveryRelays',
          discoveryActionStep,
          snapshot.revision,
          snapshot.recovery_epoch,
          { discovery_relays: discoveryRelays }
        )
      }
    }
    marmotOnboardingSnapshot = snapshot
    marmotOnboardingPending = Boolean(snapshot && !snapshot.ready)
    renderMarmotDeviceStatus()
  }
  if (snapshot && !snapshot.ready) {
    const pending = (snapshot.steps || [])
      .filter(step => !['Passed', 'Skipped'].includes(step.status))
      .map(step => `${step.step}: ${step.status}`)
    const detail = pending.length ? pending.join(' · ') : 'More setup is required.'
    throw new Error(`MarmotApp account setup needs attention. ${detail}. Open Settings to review the available actions.`)
  }
  marmotOnboardingPending = false
  marmotAccountError = null
  return accountRef
}

function renderMarmotDeviceStatus() {
  const target = $('marmotDeviceStatus')
  if (!target) return
  $('checkInboxRelaysButton').disabled = !marmotAccountRef || connectionAttempt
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
  const [linkState, accountState] = await Promise.all([
    ncc.marmot.deviceLinkSnapshot(accountRef),
    ncc.marmot.accountOverview(accountRef)
  ])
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
  marmotAccountRef = null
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
    if (marmotAccountRef) {
      message('Making your account available for invitations through MarmotApp…')
      const result = await ncc.marmot.publishKeyPackage(marmotAccountRef)
      message(result.key_package_bytes > 0
        ? 'Your MarmotApp key package is ready for invitations.'
        : 'MarmotApp did not return a key package. Try again after account setup completes.', result.key_package_bytes <= 0)
      return
    }
    message('Setting up group invitations. Approve the request in your browser when prompted.')
    const entry = await window.MarmotCompanion.createKeyPackage(connection.client, connection.relays)
    const responses = Object.entries(entry.publication?.responses || {})
    const accepted = responses.filter(([, result]) => result.ok).map(([relay]) => new URL(relay).hostname)
    const pending = responses.filter(([, result]) => result.pending).map(([relay]) => new URL(relay).hostname)
    const failed = responses.filter(([, result]) => !result.ok && !result.pending).map(([relay, result]) => `${new URL(relay).hostname}${result.message ? ` (${result.message})` : ''}`)
    const inboxAccepted = Object.values(entry.inboxPublication || {}).filter(result => result.ok).length
    if (!accepted.length) {
      message(`Could not make invitations available. No relay accepted them.${failed.length ? ` ${failed.join('; ')}` : ' No relay response was received.'}`, true)
    } else {
      const awaiting = pending.length ? ` Still waiting for ${pending.join('; ')}.` : ''
      message(`You can now be invited to a group. Your invitation is available on ${accepted.length} relay(s), and incoming invites are set to ${inboxAccepted} relay(s). Share your profile address with a contact.${awaiting}${failed.length ? ` Some relays are unavailable: ${failed.join('; ')}` : ''}`, false, failed.length > 0 || pending.length > 0)
    }
  } catch (error) { message(error?.message || String(error), true) }
  finally { button.disabled = false }
}

async function renderMessages(group) {
  const session = connection
  if (!session) return
  const fromMarmotApp = isMarmotAppGroup(group)
  const runtimePage = await session.operations.timelinePage(group, { limit: 200 })
  const timelineKey = fromMarmotApp ? `${marmotAccountRef}:${group.idStr.toLowerCase()}` : null
  const timelineState = timelineKey ? (marmotTimelineState.get(timelineKey) || { older: [], hasMoreBefore: false, loading: false }) : null
  if (timelineState && runtimePage) {
    timelineState.latest = runtimePage.messages
    if (!timelineState.older.length) timelineState.hasMoreBefore = runtimePage.has_more_before
    marmotTimelineState.set(timelineKey, timelineState)
  }
  const seenTimelineIds = new Set()
  const runtimeRows = runtimePage
    ? [...(timelineState?.older || []), ...runtimePage.messages].filter(row => {
      if (seenTimelineIds.has(row.message_id_hex)) return false
      seenTimelineIds.add(row.message_id_hex)
      return true
    })
    : null
  const allHistory = runtimeRows
    ? runtimeRows.map(row => ({
      id: row.message_id_hex,
      pubkey: row.sender,
      kind: row.kind,
      content: row.plaintext,
      tags: row.tags || [],
      created_at: row.timeline_at,
      source_epoch: row.source_epoch,
      retention_expires_at: row.retention_expires_at,
      deleted: row.deleted,
      invalidated: Boolean(row.invalidation_status),
      marmotReactions: row.reactions || null,
      marmotPoll: row.poll || null
    }))
    : await window.MarmotCompanion.history(group.instance)
  // The chat or account may have changed while the history was loading.
  if (connection !== session || activeGroup?.idStr !== group.idStr) return
  const now = Math.floor(Date.now() / 1000)
  const history = fromMarmotApp
    ? allHistory.filter(rumor => !Number.isSafeInteger(rumor.retention_expires_at) || rumor.retention_expires_at > now)
    : retainedHistory(group.instance, allHistory)
  if (retentionRefreshTimeout) clearTimeout(retentionRefreshTimeout)
  retentionRefreshTimeout = null
  const retention = fromMarmotApp ? 0 : Number(group.instance.snapshot.groupData?.messageRetention ?? 0n)
  if ((fromMarmotApp || (Number.isSafeInteger(retention) && retention > 0))) {
    const nextExpiry = allHistory
      .map(rumor => fromMarmotApp
        ? (Number.isSafeInteger(rumor.retention_expires_at) ? rumor.retention_expires_at : Infinity)
        : (Number.isSafeInteger(rumor.created_at) ? rumor.created_at + retention : Infinity))
      .filter(expiration => expiration > now)
      .sort((left, right) => left - right)[0]
    if (Number.isFinite(nextExpiry)) {
      retentionRefreshTimeout = setTimeout(() => {
        if (activeGroup?.idStr === group.idStr) void showMessages()
      }, Math.min(2147483647, Math.max(100, (nextExpiry - now) * 1000 + 50)))
    }
  }
  const visibleHistory = history.filter(rumor => rumor.kind === 9 || rumor.kind === 1068)
  const list = $('messageList')
  const chat = `${session.pubkey}:${group.idStr}`
  if (renderedChat !== chat) {
    renderedChat = chat
    messageRows.clear()
    followLatest = true
  }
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

async function loadOlderMarmotTimeline(group) {
  if (!isMarmotAppGroup(group) || !marmotAccountRef) return
  const session = connection
  const accountRef = marmotAccountRef
  const key = `${accountRef}:${group.idStr.toLowerCase()}`
  const state = marmotTimelineState.get(key)
  if (!state?.hasMoreBefore || state.loading) return
  const oldest = state.older[0] || state.latest?.[0]
  if (!oldest) return
  state.loading = true
  const list = $('messageList')
  const oldHeight = list.scrollHeight
  const oldTop = list.scrollTop
  try {
    const page = await session.operations.timelinePage(group, {
      limit: 200,
      before: oldest.timeline_at,
      before_message_id: oldest.message_id_hex
    })
    if (connection !== session || marmotAccountRef !== accountRef || activeGroup?.idStr !== group.idStr) {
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
  if (!isMarmotAppGroup(group) || !marmotAccountRef) return
  const accountRef = marmotAccountRef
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
  if (!state || state.loading || !isMarmotAppGroup(state.group)) return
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
    const page = await state.operations.timelinePage(state.group, {
      limit: 50,
      before: pageState.cursor?.timeline_at,
      before_message_id: pageState.cursor?.message_id_hex,
      attachment_type: category.toLowerCase()
    })
    if (sharedMediaViewState !== state || connection?.pubkey == null || marmotAccountRef !== state.accountRef) return
    const seen = new Set(pageState.items.map(item => `${item.rumor.id}:${item.index}`))
    for (const row of page.messages) {
      const rumor = { id: row.message_id_hex, pubkey: row.sender, kind: row.kind, content: row.plaintext, tags: row.tags || [], created_at: row.timeline_at, source_epoch: row.source_epoch, deleted: row.deleted, invalidated: Boolean(row.invalidation_status) }
      if (rumor.deleted || rumor.invalidated) continue
      if (category === 'Any') {
        for (const tag of rumor.tags) if (tag[0] === 'r' && /^https?:\/\//i.test(tag[1] || '')) {
          const key = `${rumor.id}:link:${tag[1]}`
          if (!seen.has(key)) pageState.items.push({ rumor, index: key, label: tag[1], category: 'Links' })
          seen.add(key)
        }
        continue
      }
      for (const outcome of getMediaAttachmentOutcomes(rumor.tags || [])) {
        if (outcome.kind !== 'accepted') continue
        const attachment = outcome.attachment
        const mime = String(attachment.mediaType || '').toLowerCase()
        const key = `${rumor.id}:${outcome.attachmentIndex}`
        if (!seen.has(key)) pageState.items.push({ rumor, index: outcome.attachmentIndex, attachment, label: attachment.filename || 'Attachment', mime })
        seen.add(key)
      }
    }
    pageState.cursor = page.messages[0] ? { timeline_at: page.messages[0].timeline_at, message_id_hex: page.messages[0].message_id_hex } : pageState.cursor
    pageState.hasMore = page.has_more_before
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
      for (const item of section.items) {
        const button = createSharedMediaButton(item)
        const key = `${connection.pubkey}:${sharedMediaViewState.groupId}:${item.rumor.id}:${item.index}:${item.attachment?.url || ''}`
        const cached = item.attachment && cachedMedia(key)
        if (cached && item.mime.startsWith('image/')) {
          const image = document.createElement('img')
          image.src = cached.url
          image.alt = item.label
          image.loading = 'lazy'
          button.prepend(image)
        } else {
          const placeholder = document.createElement('span')
          placeholder.className = 'shared-media-placeholder'
          placeholder.textContent = item.mime?.startsWith('video/') ? '▶' : '▧'
          button.prepend(placeholder)
        }
        grid.append(button)
      }
      list.append(grid)
    }
  } else {
    for (const section of sharedMediaMonthSections(items)) {
      const heading = document.createElement('h3')
      heading.textContent = section.label
      list.append(heading)
      for (const item of section.items) list.append(createSharedMediaButton(item))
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

function createSharedMediaButton(item) {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'shared-media-item'
  button.title = 'Show in conversation'
  const title = document.createElement('strong')
  title.textContent = item.label
  const detail = document.createElement('small')
  detail.textContent = `${new Date(item.rumor.created_at * 1000).toLocaleString()} · ${formatPubkey(item.rumor.pubkey)}`
  button.append(title, detail)
  button.addEventListener('click', async () => {
    const state = sharedMediaViewState
    if (item.attachment && !item.previewLoaded && (item.mime.startsWith('image/') || item.mime.startsWith('video/'))) {
      button.disabled = true
      title.textContent = 'Downloading and decrypting…'
      try {
        const data = await state.operations.downloadAttachment(state.group, item.rumor, item.index)
        const key = `${connection.pubkey}:${state.groupId}:${item.rumor.id}:${item.index}:${item.attachment.url}`
        const url = rememberMediaUrl(key, item.attachment, data)
        data.fill(0)
        if (url && button.isConnected) {
          const preview = item.mime.startsWith('video/') ? document.createElement('video') : document.createElement('img')
          preview.src = url
          if (preview instanceof HTMLVideoElement) { preview.controls = true; preview.preload = 'metadata' }
          else { preview.alt = item.label; preview.loading = 'lazy' }
          preview.className = 'shared-media-preview'
          button.querySelector('.shared-media-placeholder')?.remove()
          button.prepend(preview)
          button.classList.add('shared-media-preview-loaded')
          item.previewLoaded = true
          title.textContent = `${item.label} · Open message`
        }
      } catch (error) {
        if (button.isConnected) title.textContent = 'Retry preview'
        message(error?.message || String(error), true)
      } finally {
        if (button.isConnected) button.disabled = false
      }
      return
    }
    closeConversationSubview()
    $('messageSearch').value = ''
    await showMessages()
    let target = [...$('messageList').children].find(node => node.dataset.key === item.rumor.id)
    const timelineKey = `${state.accountRef}:${state.groupId.toLowerCase()}`
    while (!target) {
      const timeline = marmotTimelineState.get(timelineKey)
      if (!timeline?.hasMoreBefore || timeline.loading) break
      const oldest = timeline.older[0] || timeline.latest?.[0]
      if (!oldest || oldest.timeline_at < item.rumor.created_at) break
      await loadOlderMarmotTimeline(state.group)
      target = [...$('messageList').children].find(node => node.dataset.key === item.rumor.id)
    }
    if (target) {
      target.scrollIntoView({ block: 'center', behavior: 'smooth' })
      target.classList.add('shared-media-highlight')
      setTimeout(() => target.classList.remove('shared-media-highlight'), 1400)
    } else message('That message is outside the loaded history. Load older messages and try again.', true)
  })
  return button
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
  if (rumor.kind === 1068) {
    const projection = isMarmotAppGroup(group) ? projectMarmotPoll(rumor.marmotPoll) : null
    const results = projection || [...pollVotes(rumor, history, pollOptions(rumor))].map(([pubkey, entry]) => [pubkey, entry.responses])
    const ended = projection ? !projection.open : Boolean((rumor.tags || []).find(tag => tag[0] === 'endsAt' && Number(tag[1]) <= Math.floor(Date.now() / 1000)))
    parts.push({ name: 'poll', signature: JSON.stringify([results, ended]), render: wrapper => renderPoll(wrapper, rumor, history, group) })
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
    className: `message-bubble ${rumor.pubkey === connection.pubkey ? 'own-message' : 'received-message'}${startsRun ? '' : ' message-grouped'}`,
    parts
  }
}

function reactionSummaryFor(target, history, group) {
  if (!isMarmotAppGroup(group)) return window.MarmotCompanion.summarizeReactions(history, target.id, connection.pubkey)
  return summarizeMarmotReactions(target.marmotReactions, connection.pubkey)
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
      chip.title = reaction.reacted ? `Remove your ${reactionLabel(reaction.emoji)} reaction` : `React with ${reactionLabel(reaction.emoji)}`
      chip.setAttribute('aria-label', `${reactionLabel(reaction.emoji)}, ${reaction.count}${reaction.reacted ? ', including you' : ''}`)
      chip.addEventListener('click', () => sendReaction(target, reaction.emoji, group, chip))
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
  return Boolean(marmotAccountRef && marmotDeviceState?.available &&
    (marmotDeviceState.group_ids || []).some(id => String(id).toLowerCase() === String(group?.idStr || '').toLowerCase()))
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

function pollOptions(poll) {
  return (poll.tags || []).filter(tag => tag[0] === 'option' && tag.length >= 3).map(tag => ({ id: String(tag[1]), label: String(tag[2]) }))
}

function pollVotes(poll, history, options) {
  const ids = new Set(options.map(option => option.id))
  const endsAt = Number((poll.tags || []).find(tag => tag[0] === 'endsAt')?.[1])
  const latestByMember = new Map()
  const votes = history.filter(rumor => rumor.kind === 1018 && (rumor.tags || []).some(tag => tag[0] === 'e' && tag[1] === poll.id))
    .filter(rumor => !Number.isFinite(endsAt) || endsAt <= 0 || rumor.created_at <= endsAt)
    .sort((left, right) => left.created_at - right.created_at || left.id.localeCompare(right.id))
  for (const vote of votes) {
    const responses = (vote.tags || []).filter(tag => tag[0] === 'response' && ids.has(String(tag[1]))).map(tag => String(tag[1]))
    if (responses.length) latestByMember.set(vote.pubkey, { vote, responses: [...new Set(responses)] })
  }
  return latestByMember
}

function renderPoll(row, poll, history, group) {
  const projection = isMarmotAppGroup(group) ? projectMarmotPoll(poll.marmotPoll) : null
  const options = projection?.options || pollOptions(poll)
  const type = projection?.type || ((poll.tags || []).find(tag => tag[0] === 'polltype')?.[1] === 'multiplechoice' ? 'multiplechoice' : 'singlechoice')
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
  const latestVotes = projection ? null : pollVotes(poll, history, options)
  const myVote = projection?.myVote || latestVotes.get(connection.pubkey)?.responses || []
  const totals = new Map(options.map(option => [option.id, projection ? option.votes : 0]))
  if (latestVotes) for (const { responses } of latestVotes.values()) for (const id of responses) totals.set(id, (totals.get(id) || 0) + 1)
  const choices = document.createElement('div')
  choices.className = 'poll-choices'
  for (const option of options) {
    const choice = document.createElement('button')
    choice.type = 'button'
    choice.className = `poll-choice${myVote.includes(option.id) ? ' selected' : ''}`
    choice.textContent = `${myVote.includes(option.id) ? '✓ ' : ''}${option.label} · ${totals.get(option.id) || 0}`
    choice.disabled = projection ? !projection.open : Boolean((poll.tags || []).find(tag => tag[0] === 'endsAt' && Number(tag[1]) <= Math.floor(Date.now() / 1000)))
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
  const participantCount = projection ? projection.participants : latestVotes.size
  summary.textContent = `${participantCount} ${participantCount === 1 ? 'participant' : 'participants'} · ${type === 'singlechoice' ? 'Single choice' : 'Multiple choice'} · Votes are visible to group members`
  const viewVotes = document.createElement('details')
  viewVotes.className = 'poll-voters'
  const viewTitle = document.createElement('summary')
  viewTitle.textContent = 'View votes'
  viewVotes.append(viewTitle)
  if (projection) {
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
  if (list.scrollTop < 60 && activeGroup && isMarmotAppGroup(activeGroup)) void loadOlderMarmotTimeline(activeGroup)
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
  if (!isMarmotAppGroup(group)) await setChatUiState(group.idStr, { unread: false })
  else if (group.memberCountStable !== true && group.conversationKind !== 'Direct') {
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
  if (isMarmotAppGroup(group)) {
    await markMarmotChatRead(group)
    await refreshGroups()
  }
}

async function markMarmotChatRead(group) {
  const row = (marmotDeviceState?.chats || []).find(chat => chat.row?.group_id_hex?.toLowerCase() === group.idStr.toLowerCase())?.row
  await connection.operations.chatAction(group.idStr, 'mark_read', false, row?.last_message?.message_id_hex)
}

async function manageGroup(group, action) {
  closeGroupMenu()
  if (action === 'shared-media') {
    await showSharedMedia(group)
    return
  }
  if (isMarmotAppGroup(group)) {
    try {
      if (action === 'details') {
        if ($('conversationView').classList.contains('hidden')) await openGroup(group)
        await showMarmotAppGroupDetails(group)
        return
      } else if (action === 'rename') {
        await openMarmotAppGroupSettings(group)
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
        if (shouldMarkUnread) await connection.operations.chatAction(group.idStr, 'mark_unread', true)
        else await markMarmotChatRead(group)
      } else if (action === 'leave') {
        if (!confirm(`Leave “${group.name}”? MarmotApp will submit the request to the group. If you are an admin, the request may be blocked when you are the last active admin.`)) return
        const result = await connection.operations.leaveGroup(group)
        if (activeGroup?.idStr === group.idStr) {
          activeGroup = null
          $('conversationView').classList.add('hidden')
          mainView.classList.remove('hidden')
        }
        drafts.delete(group.idStr)
        if (composerChatId === group.idStr) composerChatId = null
        await refreshGroups()
        message(result?.accept_disposition === 'accepted_pending'
          ? 'Leave request queued in MarmotApp; relay delivery is pending.'
          : result?.accept_disposition === 'completion_unknown'
            ? 'MarmotApp could not confirm the leave request. Check the chat before retrying.'
            : 'Leave request submitted through MarmotApp.')
        return
      } else if (action === 'delete') {
        if (!confirm(`Delete local chat data for “${group.name}”? This removes this device’s chat history but keeps the account’s MLS membership.`)) return
        const result = await connection.operations.chatAction(group.idStr, 'delete_local')
        if (activeGroup?.idStr === group.idStr) {
          activeGroup = null
          $('conversationView').classList.add('hidden')
          mainView.classList.remove('hidden')
        }
        drafts.delete(group.idStr)
        if (composerChatId === group.idStr) composerChatId = null
        await refreshGroups()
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
      const name = prompt('New group name', group.name)?.trim()
      if (!name) return
      await connection.operations.renameGroup(group, name)
      await refreshGroups()
      message('Group renamed.')
    } else if (action === 'archive' || action === 'restore') {
      const shouldArchive = action === 'archive' && !group.archived
      await setChatUiState(group.idStr, { archived: shouldArchive })
      await refreshGroups()
      message(shouldArchive ? 'Chat archived.' : 'Chat restored.')
    } else if (action === 'clear') {
      if (!confirm(`Clear local message history for "${group.name}"? This cannot be undone.`)) return
      await group.instance.history.purgeMessages()
      await refreshGroups()
      if (activeGroup?.idStr === group.idStr) await showMessages()
      message('Local message history cleared.')
    } else if (action === 'delete') {
      if (!confirm(`Delete "${group.name}" from this device? This only removes local chat data.`)) return
      await connection.client.groups.destroy(group.id)
      drafts.delete(group.idStr)
      if (composerChatId === group.idStr) composerChatId = null
      activeGroup = null
      $('conversationView').classList.add('hidden')
      mainView.classList.remove('hidden')
      await refreshGroups()
      message('Local chat data deleted from this device.')
    } else if (action === 'leave') {
      const ownPubkey = connection.pubkey
      const admins = group.instance.snapshot.groupData?.adminPubkeys || []
      const isAdmin = admins.includes(ownPubkey)
      if (isAdmin && connection.client.backend !== 'marmot-wasm') {
        openAdminHandoff(group)
        return
      }
      const confirmation = connection.client.backend === 'marmot-wasm'
        ? isAdmin
          ? `Request to leave “${group.name}”? The group engine will step down your admin role and block the request if you are the last active admin.`
          : `Leave “${group.name}”? The group engine will publish your removal request.`
        : `Leave “${group.name}”? Its chat data will be removed from this device after the request is delivered.`
      if (!confirm(confirmation)) return
      const leaveResult = await connection.operations.leaveGroup(group)
      drafts.delete(group.idStr)
      if (composerChatId === group.idStr) composerChatId = null
      if (activeGroup?.idStr === group.idStr) {
        activeGroup = null
        $('conversationView').classList.add('hidden')
        mainView.classList.remove('hidden')
      }
      await refreshGroups()
      message(connection.client.backend === 'marmot-wasm'
        ? leaveResult.variant === 'Queued'
          ? 'Leave request queued behind the group update.'
          : leaveResult.variant === 'LeaveRequested'
            ? 'Leave request recorded. The group engine will complete it when the group converges.'
            : 'Leave request sent.'
        : 'Leave request acknowledged. Local group data removed.')
    }
  } catch (error) {
    message(error?.message || String(error), true)
  }
}

function updateGroupMenu(group) {
  const sharedMedia = $('groupMenu').querySelector('[data-group-action="shared-media"]')
  if (sharedMedia) sharedMedia.classList.toggle('hidden', !isMarmotAppGroup(group))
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

async function setChatUiState(groupId, patch) {
  if (!connection) return
  const key = `marmot:chat-ui:${connection.pubkey}:${groupId}`
  const current = (await chrome.storage.local.get(key))[key] || {}
  await chrome.storage.local.set({ [key]: { ...current, ...patch } })
}

function showGroupDetails(group) {
  if (isMarmotAppGroup(group)) {
    void showMarmotAppGroupDetails(group).catch(error => message(error?.message || String(error), true))
    return
  }
  const snapshot = group.instance.snapshot
  const admins = new Set(snapshot.groupData?.adminPubkeys || [])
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
  addDetail('Group', group.name)
  addDetail('Description', snapshot.groupData?.description || 'No description')
  addDetail('Members', String(snapshot.members.length))
  addDetail('Relays', (snapshot.groupData?.relays || []).join(', ') || 'No group relays')
  addDetail('Disappearing messages', retentionLabel(snapshot.groupData?.messageRetention))
  const mediaPolicy = snapshot.groupData?.encryptedMedia
  addDetail('Encrypted media', mediaPolicy
    ? `Enabled · ${(mediaPolicy.allowedLocatorKinds || []).join(', ') || 'configured group policy'}`
    : 'Not enabled for this group')
  if (admins.has(connection.pubkey)) {
    const edit = document.createElement('button')
    edit.type = 'button'
    edit.className = 'secondary full'
    edit.textContent = 'Edit group details'
    edit.addEventListener('click', () => openGroupSettings(group))
    content.append(edit)
  }
  if (!mediaPolicy && admins.has(connection.pubkey)) {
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
  for (const pubkey of snapshot.members) {
    const row = document.createElement('div')
    row.className = 'member-row'
    const avatar = document.createElement('span')
    avatar.className = 'chat-avatar member-avatar'
    const profile = knownProfile(pubkey)
    setAvatar(avatar, profile, profile?.name?.slice(0, 1).toUpperCase() || '•')
    const identity = document.createElement('span')
    identity.className = 'member-identity'
    const label = document.createElement('strong')
    label.textContent = pubkey === connection.pubkey ? `${profile?.name || 'You'} (you)` : profile?.name || formatPubkey(pubkey)
    const key = document.createElement('code')
    key.textContent = pubkey
    identity.append(label, key)
    const updateIdentity = resolved => {
      if (!row.isConnected || !resolved) return
      label.textContent = pubkey === connection.pubkey ? `${resolved.name || 'You'} (you)` : resolved.name || formatPubkey(pubkey)
      setAvatar(avatar, resolved, (resolved.name || '•').slice(0, 1).toUpperCase())
    }
    void profileFor(pubkey).then(updateIdentity)
    const role = document.createElement('span')
    role.textContent = admins.has(pubkey) ? 'Admin' : 'Member'
    row.append(avatar, identity, role)
    if (pubkey !== connection.pubkey && admins.has(connection.pubkey)) {
      const remove = document.createElement('button')
      remove.className = 'text-button member-remove'
      remove.type = 'button'
      remove.textContent = 'Remove'
      remove.setAttribute('aria-label', `Remove member ${pubkey}`)
      remove.addEventListener('click', () => void removeGroupMember(group, pubkey))
      row.append(remove)
    }
    content.append(row)
  }
  openConversationSubview('groupDetailsView')
}

async function showMarmotAppGroupDetails(group) {
  const details = await connection.operations.groupDetails(group)
  if (!isMarmotAppGroup(group)) return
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
  addDetail('Relays', details.relays.join(', ') || 'No group relays')
  addDetail('Disappearing messages', retentionLabel(details.retention_seconds))
  addDetail('Encrypted media', details.media_enabled
    ? `Enabled · ${details.media_locator_kinds.join(', ') || 'configured group policy'}`
    : 'Not enabled for this group')
  if (details.self_is_admin) {
    const edit = document.createElement('button')
    edit.type = 'button'
    edit.className = 'secondary full'
    edit.textContent = 'Edit group details'
    edit.addEventListener('click', () => openGroupSettings(group))
    content.append(edit)
  }
  const memberHeading = document.createElement('h3')
  memberHeading.textContent = 'Members'
  content.append(memberHeading)
  for (const member of details.members) {
    const row = document.createElement('div')
    row.className = 'member-row'
    const avatar = document.createElement('span')
    avatar.className = 'chat-avatar member-avatar'
    const name = member.display_name || formatPubkey(member.member_id_hex)
    setAvatar(avatar, null, name.slice(0, 1).toUpperCase() || '•')
    const profile = document.createElement('span')
    profile.className = 'member-identity'
    const label = document.createElement('strong')
    label.textContent = member.is_self ? `${name} (you)` : name
    const key = document.createElement('code')
    key.textContent = member.member_id_hex
    profile.append(label, key)
    const role = document.createElement('span')
    role.textContent = `${member.is_admin ? 'Admin' : 'Member'}${member.device_count > 1 ? ` · ${member.device_count} devices` : ''}`
    row.append(avatar, profile, role)
    if (details.self_is_admin && !member.is_self) {
      const admin = document.createElement('button')
      admin.type = 'button'
      admin.className = 'text-button'
      admin.textContent = member.is_admin ? 'Remove admin' : 'Make admin'
      admin.setAttribute('aria-label', `${member.is_admin ? 'Remove admin access from' : 'Make'} ${name}${member.is_admin ? '' : ' an admin'}`)
      admin.addEventListener('click', () => void setMarmotAppMemberAdmin(group, member, !member.is_admin))
      row.append(admin)
      const remove = document.createElement('button')
      remove.className = 'text-button member-remove'
      remove.type = 'button'
      remove.textContent = 'Remove'
      remove.setAttribute('aria-label', `Remove member ${member.display_name || member.member_id_hex}`)
      remove.addEventListener('click', () => void removeMarmotAppGroupMember(group, member))
      row.append(remove)
    }
    content.append(row)
  }
  const deliveryStatus = document.createElement('section')
  deliveryStatus.className = 'invite-delivery-status hidden'
  deliveryStatus.setAttribute('aria-live', 'polite')
  deliveryStatus.setAttribute('aria-label', 'Invitation delivery status')
  content.append(deliveryStatus)
  try { await refreshInviteDeliveryStatus(group, deliveryStatus) } catch (error) {
    console.warn('[white-noise] invitation delivery status could not be loaded', error?.message || error)
  }
  openConversationSubview('groupDetailsView')
}

async function setMarmotAppMemberAdmin(group, member, isAdmin) {
  const name = member.display_name || formatPubkey(member.member_id_hex)
  const question = isAdmin
    ? `Give ${name} admin access to “${group.name}”?`
    : `Remove ${name}'s admin access from “${group.name}”?`
  if (!confirm(question)) return
  try {
    const result = await connection.operations.setMemberAdmin(group, member.member_id_hex, isAdmin)
    await refreshGroups()
    const current = groups.find(item => item.idStr.toLowerCase() === group.idStr.toLowerCase()) || group
    await showMarmotAppGroupDetails(current)
    message(result?.accept_disposition === 'completion_unknown'
      ? 'MarmotApp could not confirm the admin update. Check the group before retrying.'
      : result?.accept_disposition === 'accepted_pending'
        ? 'Admin update queued in MarmotApp; relay delivery is pending.'
        : isAdmin ? 'Admin access update submitted.' : 'Admin access removal submitted.',
    result?.accept_disposition === 'completion_unknown')
  } catch (error) { message(error?.message || String(error), true) }
}

async function removeMarmotAppGroupMember(group, member) {
  const name = member.display_name || formatPubkey(member.member_id_hex)
  if (!confirm(`Remove ${name} from “${group.name}”?`)) return
  try {
    const result = await connection.operations.removeMember(group, member.member_id_hex)
    await refreshGroups()
    const current = groups.find(item => item.idStr.toLowerCase() === group.idStr.toLowerCase()) || group
    await showMarmotAppGroupDetails(current)
    message(result?.accept_disposition === 'completion_unknown'
      ? 'MarmotApp could not confirm member removal. Check the group before retrying.'
      : result?.accept_disposition === 'accepted_pending'
        ? 'Member removal queued in MarmotApp; relay delivery is pending.'
        : 'Member removal submitted.', result?.accept_disposition === 'completion_unknown')
  } catch (error) { message(error?.message || String(error), true) }
}

function retentionLabel(value) {
  const seconds = Number(value ?? 0)
  const labels = new Map([[0, 'Off'], [3600, '1 hour'], [86400, '1 day'], [604800, '1 week'], [2419200, '4 weeks']])
  return labels.get(seconds) || `${seconds} seconds`
}

function openGroupSettings(group) {
  $('groupSettingsView').dataset.returnView = $('groupDetailsView').classList.contains('hidden') ? '' : 'groupDetailsView'
  if (isMarmotAppGroup(group)) {
    void openMarmotAppGroupSettings(group).catch(error => message(error?.message || String(error), true))
    return
  }
  $('groupSettingsForm').dataset.backend = 'legacy'
  const currentRelays = group.instance.snapshot.groupData?.relays || []
  const isAdmin = (group.instance.snapshot.groupData?.adminPubkeys || []).includes(connection.pubkey)
  $('groupSettingsForm').dataset.originalRelays = JSON.stringify(currentRelays)
  $('editGroupRelays').value = currentRelays.join('\n')
  $('groupRelayEditor').classList.toggle('hidden', !isAdmin)
  document.querySelector('[data-wasm-feature="group-image"]').classList.remove('hidden')
  $('editGroupRetention').parentElement.classList.remove('hidden')
  $('editGroupName').value = group.instance.snapshot.groupData?.name || group.name
  $('editGroupDescription').value = group.instance.snapshot.groupData?.description || ''
  $('editGroupPhoto').value = ''
  $('editGroupPhotoPreview').classList.add('hidden')
  $('clearGroupPhoto').disabled = false
  void loadGroupPhoto(group, $('editGroupPhotoPreview'))
  const retention = String(group.instance.snapshot.groupData?.messageRetention ?? 0n)
  const select = $('editGroupRetention')
  if (![...select.options].some(option => option.value === retention)) {
    const option = document.createElement('option')
    option.value = retention
    option.textContent = retentionLabel(BigInt(retention))
    select.append(option)
  }
  select.value = retention
  $('groupSettingsForm').dataset.groupId = group.idStr
  openConversationSubview('groupSettingsView')
}

async function openMarmotAppGroupSettings(group) {
  const details = await connection.operations.groupDetails(group)
  if (!details.self_is_admin) throw new Error('Only a group admin can edit group details.')
  $('groupSettingsForm').dataset.backend = 'marmot-app'
  $('groupSettingsForm').dataset.originalRelays = JSON.stringify(details.relays || [])
  $('editGroupRelays').value = (details.relays || []).join('\n')
  $('groupRelayEditor').classList.remove('hidden')
  document.querySelector('[data-wasm-feature="group-image"]').classList.remove('hidden')
  $('editGroupRetention').parentElement.classList.remove('hidden')
  $('editGroupName').value = details.name || group.name
  $('editGroupDescription').value = details.description || ''
  const retention = String(details.retention_seconds ?? 0)
  if (![...$('editGroupRetention').options].some(option => option.value === retention)) {
    const option = document.createElement('option')
    option.value = retention
    option.textContent = retentionLabel(Number(retention))
    $('editGroupRetention').append(option)
  }
  $('editGroupRetention').value = retention
  $('editGroupPhoto').value = ''
  $('editGroupPhotoPreview').classList.add('hidden')
  $('clearGroupPhoto').disabled = !details.image_present
  if (details.image_present) await loadMarmotAppGroupPhoto(group, $('editGroupPhotoPreview'), details)
  $('groupSettingsForm').dataset.groupId = group.idStr
  openConversationSubview('groupSettingsView')
}

async function loadGroupPhoto(group, image) {
  if (!connection || !image) return false
  const attempt = `${group.idStr}:${group.epoch}`
  if (Date.now() - (photoFailures.get(attempt) ?? -PHOTO_RETRY) < PHOTO_RETRY) return false
  try {
    await connection.blossomReady
    const result = await window.MarmotCompanion.readGroupImage(connection.client, group.id, connection.blossomServers)
    if (result.kind !== 'available' && result.reason !== 'no-image') photoFailures.set(attempt, Date.now())
    if (result.kind !== 'available' || !image.isConnected) return false
    const url = URL.createObjectURL(new Blob([result.bytes], { type: result.mediaType }))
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
  await connection.blossomReady
  const servers = connection.blossomServers || []
  if (!confirm(`Enable encrypted media for “${group.name}”? Files are encrypted before upload to ${servers.join(', ')}. Server operators can see upload metadata and network requests, but not file contents.`)) return
  try {
    await window.MarmotCompanion.enableGroupMedia(connection.client, group.id, servers)
    await refreshGroups()
    const updated = groups.find(item => item.idStr === group.idStr)
    if (updated) showGroupDetails(updated)
    message('Encrypted media enabled for this group.')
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
  let remaining = [...files]
  const rejected = []
  while (remaining.length && pendingAttachments.length < 10) {
    const file = remaining.shift()
    const total = pendingAttachments.reduce((sum, item) => sum + item.size, 0)
    if (file.size > 0 && file.size <= 25 * 1024 * 1024 && total + file.size <= 100 * 1024 * 1024) pendingAttachments.push(file)
    else rejected.push(file)
  }
  rejected.push(...remaining)
  renderPendingAttachments()
  if (rejected.length) message('Choose up to 10 files, 25 MB each and 100 MB total.', true)
}

function formatBytes(size) {
  return size < 1024 * 1024 ? `${Math.ceil(size / 1024)} KB` : `${(size / 1024 / 1024).toFixed(1)} MB`
}

async function removeGroupMember(group, pubkey) {
  if (!confirm(`Remove ${formatPubkey(pubkey)} from “${group.name}”? They will lose access to future group messages.`)) return
  try {
    await connection.operations.removeMember(group, pubkey)
    const current = await connection.client.groups.get(group.id)
    const updated = { ...group, instance: current, name: current.snapshot.groupData?.name || group.name }
    groups = groups.map(item => item.idStr === group.idStr ? updated : item)
    await refreshGroups()
    const refreshed = groups.find(item => item.idStr === group.idStr)
    if (refreshed) showGroupDetails(refreshed)
    message('Member removed from the group.')
  } catch (error) {
    message(error?.message || String(error), true)
  }
}

function openAdminHandoff(group) {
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
  $('adminHandoffForm').dataset.groupId = group.idStr
}

$('cancelAdminHandoff').addEventListener('click', () => closeModal('adminHandoffDialog'))
$('adminHandoffForm').addEventListener('submit', async event => {
  event.preventDefault()
  const form = event.currentTarget
  const group = groups.find(item => item.idStr === form.dataset.groupId)
  if (!group) return
  const submit = form.querySelector('button[type="submit"]')
  submit.disabled = true
  try {
    await connection.operations.transferAdminAndLeave(group, $('adminSuccessor').value)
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
    const result = await window.MarmotCompanion.createRecoveryBackup(connection.pubkey, connection.blossomServers || ['https://blossom.ditto.pub', 'https://blossom.primal.net'])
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
  $('recoveryStatus').textContent = 'Checking your vault and downloading the encrypted backup…'
  await disconnectCurrentAccount()
  try {
    const result = await window.MarmotCompanion.restoreRecoveryBackup(pubkey)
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
$('checkInboxRelaysButton').addEventListener('click', async () => {
  const accountRef = marmotAccountRef
  const button = $('checkInboxRelaysButton')
  const status = $('inboxRelayHealth')
  if (!accountRef || !connection || button.disabled) return
  button.disabled = true
  status.textContent = 'Checking this account’s invitation inbox relays…'
  try {
    const health = await ncc.marmot.checkAccountRelays(accountRef)
    if (marmotAccountRef !== accountRef) return
    const inboxRows = (health.rows || []).filter(row => (row.roles || []).includes('Inbox'))
    const relayName = value => {
      try { return new URL(value).hostname || String(value) }
      catch { return String(value || 'Unknown relay') }
    }
    const summary = inboxRows.map(row => `${relayName(row.url)}: ${String(row.state || 'Unknown').replace(/([a-z])([A-Z])/g, '$1 $2')}`).join('; ')
    const warnings = (health.warnings || []).map(warning => warning.kind).filter(Boolean)
    status.textContent = inboxRows.length
      ? `${summary || 'Inbox relay check completed.'}${warnings.length ? ` · ${warnings.join(', ').replace(/([a-z])([A-Z])/g, '$1 $2')}` : ''}. A healthy reply confirms the relay answered, not that it stored this invitation.`
      : 'No inbox relays are configured for this account.'
  } catch (error) {
    if (marmotAccountRef === accountRef) status.textContent = error?.message || String(error)
  } finally {
    button.disabled = !marmotAccountRef || connectionAttempt
  }
})
$('manageMutedChats').addEventListener('click', () => {
  renderMutedChats()
  openSettingsSubview('mutedChatsView', 'manageMutedChats', 'notificationSettingsView')
})
$('closeMutedChats').addEventListener('click', closeSettingsSubview)
$('manageDevicesButton').addEventListener('click', () => openSettingsSubview('linkedDevicesView', 'manageDevicesButton'))
$('closeLinkedDevices').addEventListener('click', closeSettingsSubview)
$('manageNotificationsButton').addEventListener('click', () => openSettingsSubview('notificationSettingsView', 'manageNotificationsButton'))
$('closeNotificationSettings').addEventListener('click', closeSettingsSubview)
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
  const menu = $('groupMenu')
  const items = [...menu.querySelectorAll('[role="menuitem"]')]
    .filter(item => !item.classList.contains('hidden') && !item.disabled)
  const index = items.indexOf(document.activeElement)
  if (event.key === 'Escape') {
    event.preventDefault()
    closeGroupMenu(true)
    return
  }
  if (event.key === 'Tab') {
    closeGroupMenu()
    return
  }
  let next = null
  if (event.key === 'ArrowDown') next = index < 0 ? 0 : (index + 1) % items.length
  else if (event.key === 'ArrowUp') next = index < 0 ? items.length - 1 : (index - 1 + items.length) % items.length
  else if (event.key === 'Home') next = 0
  else if (event.key === 'End') next = items.length - 1
  if (next === null || !items.length) return
  event.preventDefault()
  items[next].focus()
})
$('groupMenu').addEventListener('click', event => {
  const action = event.target.closest('[data-group-action]')?.dataset.groupAction
  if (activeGroup && action) {
    void manageGroup(activeGroup, action)
  }
})
$('createFolderForm').addEventListener('submit', async event => {
  event.preventDefault()
  const name = $('newFolderName').value.trim().slice(0, 40)
  if (!name) return
  if (folders.some(folder => folder.name.toLowerCase() === name.toLowerCase())) { message('A folder with that name already exists.', true); return }
  folders.push({ id: crypto.randomUUID(), name })
  await saveFolders()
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
$('clearGroupPhoto').addEventListener('click', async () => {
  const group = groups.find(item => item.idStr === $('groupSettingsForm').dataset.groupId)
  if (!group || !connection) return
  const button = $('clearGroupPhoto')
  button.disabled = true
  try {
    if (isMarmotAppGroup(group)) {
      await connection.operations.updateGroupImage(group, '', '')
      invalidateMarmotGroupPhoto(group.idStr)
    } else {
      await window.MarmotCompanion.clearGroupImage(connection.client, group.id)
    }
    $('editGroupPhotoPreview').classList.add('hidden')
    await refreshGroups()
    message('Group photo removed.')
  } catch (error) { message(error?.message || String(error), true) }
  finally { button.disabled = false }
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
    if (isMarmotAppGroup(group)) {
      const summaries = []
      if (relayListChanged) summaries.push(await connection.operations.updateGroupRelays(group, requestedRelays))
      const photo = $('editGroupPhoto').files?.[0]
      if (photo) {
        if (!['image/jpeg', 'image/png', 'image/webp'].includes(photo.type) || photo.size > 5 * 1024 * 1024) throw new Error('Choose a JPEG, PNG or WebP image smaller than 5 MB.')
        const bytes = new Uint8Array(await photo.arrayBuffer())
        try {
          summaries.push(await connection.operations.updateGroupImage(group, bytesToBase64(bytes), photo.type))
        } finally { bytes.fill(0) }
        invalidateMarmotGroupPhoto(group.idStr)
      }
      summaries.push(await connection.operations.updateGroupProfile(
        group,
        $('editGroupName').value.trim(),
        $('editGroupDescription').value.trim()
      ))
      const retention = Number($('editGroupRetention').value)
      if (!Number.isSafeInteger(retention) || retention < 0) throw new Error('Choose a valid disappearing-message duration.')
      summaries.push(await connection.operations.updateMessageRetention(group, retention))
      const disposition = summaries.some(summary => summary?.accept_disposition === 'completion_unknown')
        ? 'completion_unknown'
        : summaries.some(summary => summary?.accept_disposition === 'accepted_pending')
          ? 'accepted_pending'
          : 'complete'
      closeConversationSubview()
      await refreshGroups()
      const refreshed = groups.find(item => item.idStr.toLowerCase() === group.idStr.toLowerCase()) || group
      if (activeGroup?.idStr.toLowerCase() === group.idStr.toLowerCase()) activeGroup = refreshed
      $('conversationTitle').textContent = refreshed.name
      showGroupDetails(refreshed)
      message(disposition === 'completion_unknown'
        ? 'MarmotApp could not confirm the group update. Check the group before retrying.'
        : disposition === 'accepted_pending'
          ? 'Group update queued in MarmotApp; relay delivery is pending.'
          : 'Group update submitted through MarmotApp.', disposition === 'completion_unknown')
      return
    }
    const photo = $('editGroupPhoto').files?.[0]
    if (photo) {
      await connection.blossomReady
      photoFailures.clear()
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(photo.type) || photo.size > 5 * 1024 * 1024) throw new Error('Choose a JPEG, PNG or WebP image smaller than 5 MB.')
      await window.MarmotCompanion.replaceGroupImage(connection.client, group.id, new Uint8Array(await photo.arrayBuffer()), photo.type, connection.blossomServers)
    }
    await window.MarmotCompanion.updateGroupMetadata(connection.client, group.id, {
      name: $('editGroupName').value,
      description: $('editGroupDescription').value,
      messageRetention: Number($('editGroupRetention').value)
    })
    if (relayListChanged) await connection.operations.updateGroupRelays(group, requestedRelays)
    closeConversationSubview()
    await refreshGroups()
    const refreshed = groups.find(item => item.idStr === group.idStr)
    if (refreshed) {
      if (activeGroup?.idStr === group.idStr) {
        activeGroup = refreshed
        $('conversationTitle').textContent = refreshed.name
        await showMessages()
      }
      showGroupDetails(refreshed)
    }
    message('Group details updated for members.')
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
    closeModal(modal.id)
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
  if (event.key === 'Escape' && $('conversationView').classList.contains('conversation-subview-open')) {
    event.preventDefault()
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
  if (event.key !== 'Escape') return
  closeGroupMenu(true)
  closeNewChatMenu(!$('newChatMenu').classList.contains('hidden') && $('newChatMenu').contains(document.activeElement))
  if (!$('createGroupButton').disabled) $('createGroupForm').classList.add('hidden')
  closeComposerMenu(!$('composerMenu').classList.contains('hidden') && $('composerMenu').contains(document.activeElement))
  if (!$('contactsPicker').classList.contains('hidden')) closeContactsPicker()
})
$('closeButton').addEventListener('click', () => void ncc.runtime.closePanel())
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
$('connectButtonSettings').addEventListener('click', () => { showMain(); void connect() })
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
    await ncc.marmot.startDeviceLink(marmotAccountRef)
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
    if (action === 'confirm') await ncc.marmot.confirmDeviceLinkMatch(marmotAccountRef)
    else if (action === 'cancel') await ncc.marmot.cancelDeviceLink(marmotAccountRef)
    else if (action === 'link') await ncc.marmot.linkDevice(
      marmotAccountRef,
      promptId,
      $('deviceLinkLabel').value.trim() || 'NCC Browser',
      $('deviceLinkAddAll').checked,
      $('deviceLinkBringHistory').checked
    )
    else if (action === 'decline') await ncc.marmot.declineDeviceLink(marmotAccountRef, promptId)
    await refreshDeviceLinkState()
    await refreshGroups()
  } catch (error) { message(error?.message || String(error), true) }
  finally { button.disabled = false }
})
$('linkedDeviceList').addEventListener('click', async event => {
  const button = event.target.closest('[data-device-action]')
  if (!button || !marmotAccountRef) return
  const card = button.closest('.device-link-card')
  const slotIdHex = button.dataset.slotId
  button.disabled = true
  try {
    if (button.dataset.deviceAction === 'rename') {
      await ncc.marmot.renameLinkedDevice(marmotAccountRef, slotIdHex, card.querySelector('[data-device-label]').value.trim())
      message('Device name updated.')
    } else if (button.dataset.deviceAction === 'settings') {
      const settings = Object.fromEntries([...card.querySelectorAll('[data-device-setting]')]
        .map(input => [input.dataset.deviceSetting, input.checked]))
      await ncc.marmot.updateLinkedDeviceSettings(marmotAccountRef, slotIdHex, settings)
      message('Device settings updated.')
    } else if (button.dataset.deviceAction === 'remove') {
      const device = (marmotDeviceState?.devices || []).find(item => item.slot_id_hex === slotIdHex)
      const name = device?.label || device?.client || device?.platform || 'this device'
      if (!window.confirm(`Remove ${name} from this account? MarmotApp will request removal from the device group and chats. The change may remain pending until the device group processes it.`)) return
      await ncc.marmot.removeLinkedDevice(marmotAccountRef, slotIdHex)
      message('Device removal requested. MarmotApp will show when it is still pending.')
    }
    marmotDeviceState = await ncc.marmot.accountOverview(marmotAccountRef)
    renderMarmotDeviceStatus()
    await refreshDeviceLinkState()
  } catch (error) { message(error?.message || String(error), true) }
  finally { button.disabled = false }
})
$('cancelMarmotSetup').addEventListener('click', async event => {
  const button = event.currentTarget
  if (!marmotAccountRef || !marmotOnboardingPending) return
  button.disabled = true
  try {
    await ncc.marmot.cancelOnboarding(marmotAccountRef)
    marmotOnboardingPending = false
    marmotAccountError = null
    marmotAccountRef = null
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
    const action = editButton.dataset.onboardingEdit
    const step = editButton.dataset.onboardingStep
    if (action !== 'EditRelays' || marmotOnboardingSnapshot?.proposal?.step === step) {
      openMarmotOnboardingEditor(action, step)
      return
    }
    connectionAttempt = true
    renderMarmotDeviceStatus()
    try {
      marmotOnboardingSnapshot = await ncc.marmot.onboardingAction(
        marmotAccountRef, action, step, marmotOnboardingSnapshot.revision, marmotOnboardingSnapshot.recovery_epoch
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
  if (!button || !marmotAccountRef || !marmotOnboardingPending || connectionAttempt) return
  const action = button.dataset.onboardingAction
  const step = button.dataset.onboardingStep
  const revision = Number(button.dataset.onboardingRevision)
  const retryingProfileDiscovery = action === 'Retry' && step === 'Profile'
  if (action === 'ContinueAnyway' && !window.confirm('Continue with a single-device setup? This acknowledges that another device has not been confirmed yet. You can link another device later from Settings.')) return
  if (action === 'ContinueWithout' && !window.confirm('Skip this optional account setup step?')) return
  if (action === 'ApproveRepair') {
    const proposal = marmotOnboardingSnapshot.proposal
    if (proposal?.inconclusive && !window.confirm(
      'Relay discovery was inconclusive because a lookup source failed or no declared relay answered. A newer record may exist on a source that did not answer. Approve this change at your own risk?'
    )) return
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
        retry: () => ncc.marmot.onboardingAction(
          marmotAccountRef, action, step, revision, marmotOnboardingSnapshot.recovery_epoch
        )
      })
      marmotOnboardingSnapshot = result.onboarding
      if (result.profile) renderAccountProfile(result.profile)
    } else {
      marmotOnboardingSnapshot = await ncc.marmot.onboardingAction(
        marmotAccountRef, action, step, revision, marmotOnboardingSnapshot.recovery_epoch
      )
    }
    marmotOnboardingPending = !marmotOnboardingSnapshot.ready
    if (marmotOnboardingPending) {
      message(action.startsWith('Use') || action.startsWith('Remove') ? 'Relay repair preview updated. Review it before approving.' : 'Account setup updated. Review the remaining steps in Settings.', true)
    } else {
      marmotDeviceState = await ncc.marmot.accountOverview(marmotAccountRef)
      message('MarmotApp account setup is complete. Connect the account to load chats.')
    }
  } catch (error) {
    marmotAccountError = error?.message || String(error)
    try { marmotOnboardingSnapshot = await ncc.marmot.onboardingSnapshot(marmotAccountRef) } catch {}
    marmotOnboardingPending = Boolean(marmotOnboardingSnapshot && !marmotOnboardingSnapshot.ready)
    message(marmotAccountError, true)
  } finally {
    connectionAttempt = false
    button.disabled = false
    renderMarmotDeviceStatus()
  }
})
$('cancelMarmotOnboardingEdit').addEventListener('click', () => $('marmotOnboardingEditor').classList.add('hidden'))
$('marmotOnboardingEditor').addEventListener('submit', async event => {
  event.preventDefault()
  if (!marmotAccountRef || !marmotOnboardingSnapshot || connectionAttempt) return
  const editor = event.currentTarget
  const action = editor.dataset.action
  const step = editor.dataset.step
  const edit = action === 'EditProfile'
    ? Object.fromEntries([...editor.querySelectorAll('[data-profile-field]')].map(input => [input.dataset.profileField, input.value.trim() || null]))
    : action === 'EditFollows'
      ? { follows: editor.querySelector('[data-follow-list]').value.split(/\r?\n/).map(value => value.trim()).filter(Boolean) }
      : action === 'EditDiscoveryRelays'
        ? { discovery_relays: editor.querySelector('[data-discovery-relays]').value.split(/\r?\n/).map(value => value.trim()).filter(Boolean) }
      : Object.fromEntries([...editor.querySelectorAll('[data-relay-role]')].map(input => [input.dataset.relayRole, input.value.split(/\r?\n/).map(value => value.trim()).filter(Boolean)]))
  connectionAttempt = true
  marmotAccountError = null
  if (action === 'EditDiscoveryRelays' && !window.confirm('Changing discovery sources reruns account setup now. MarmotApp may publish setup records for other steps that become ready. Review any repair proposal before approving it.')) {
    connectionAttempt = false
    renderMarmotDeviceStatus()
    return
  }
  renderMarmotDeviceStatus()
  try {
    marmotOnboardingSnapshot = await ncc.marmot.onboardingAction(
      marmotAccountRef, action, step, marmotOnboardingSnapshot.revision, marmotOnboardingSnapshot.recovery_epoch, edit
    )
    marmotOnboardingPending = !marmotOnboardingSnapshot.ready
    editor.classList.add('hidden')
    message('Proposal prepared. Review every field below before approving it.')
  } catch (error) {
    marmotAccountError = error?.message || String(error)
    try { marmotOnboardingSnapshot = await ncc.marmot.onboardingSnapshot(marmotAccountRef) } catch {}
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
    const open = $('createGroupForm').classList.toggle('hidden') === false
    if (open) $('groupName').focus()
  }
  else if (action === 'chat') void openContactsPicker()
  else if (action === 'keypackage') void publishKeyPackage()
})
$('newChatMenu').addEventListener('keydown', event => {
  const menu = $('newChatMenu')
  const items = [...menu.querySelectorAll('[role="menuitem"]')]
    .filter(item => !item.classList.contains('hidden') && !item.disabled)
  const index = items.indexOf(document.activeElement)
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    closeNewChatMenu(true)
    return
  }
  if (event.key === 'Tab') {
    closeNewChatMenu()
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
})
let contactPickerPurpose = 'chat'
let contactAvatarObserver = null
async function openContactsPicker(purpose = 'chat') {
  contactPickerPurpose = purpose
  $('contactsPickerTitle').textContent = purpose === 'invite' ? 'Choose a member to invite' : 'New chat'
  $('createGroupForm').classList.add('hidden')
  if (purpose === 'invite') {
    // The contact picker lives in mainView. Reveal it while temporarily hiding the
    // conversation, then restore the active chat when the picker is closed.
    $('conversationView').classList.add('hidden')
    mainView.classList.remove('hidden')
  }
  $('contactsPicker').classList.remove('hidden')
  $('contactSearch').focus()
  await loadContacts(false)
}
function closeContactsPicker() {
  $('contactsPicker').classList.add('hidden')
  if (contactPickerPurpose === 'invite' && activeGroup) {
    mainView.classList.add('hidden')
    $('conversationView').classList.remove('hidden')
  }
}
let contactEntries = []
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
  const matches = contactEntries.filter(contact => [contact.displayName, contact.name, contact.nip05, contact.pubkey].some(value => String(value || '').toLocaleLowerCase().includes(term)))
  if (!matches.length) {
    const empty = document.createElement('div')
    empty.className = 'contacts-empty'
    empty.textContent = contactEntries.length ? 'No matching contacts.' : 'No contacts found. Follow someone or enter their npub below.'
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
    contactAvatarObserver.observe(button)
    button.addEventListener('click', () => {
      if (contactPickerPurpose === 'invite') {
        contactAction = 'invite'
        $('contactAddress').value = contact.pubkey
        $('contactAddress').placeholder = `Selected: ${name}`
        closeContactsPicker()
        $('inviteForm').classList.remove('hidden')
        message(`${name} selected. Choose Invite to continue.`)
      } else {
        void startDirectChat(contact.pubkey, name, button)
      }
    })
    list.append(button)
  }
}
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
    $('contactsPicker').classList.add('hidden')
    await openGroup(existing)
    return
  }
  if (button) button.disabled = true
  $('contactsList').setAttribute('aria-busy', 'true')
  try {
    message(`Starting an encrypted chat with ${name}.`)
    const groupId = marmotAccountRef
      ? (await connection.operations.startDirectConversation(pubkey)).group_id_hex
      : (await window.MarmotCompanion.createDirectChat(connection.client, connection.relays, pubkey, name)).snapshot.id
    $('contactsPicker').classList.add('hidden')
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
$('closeContactsPicker').addEventListener('click', closeContactsPicker)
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
  $('createGroupForm').classList.add('hidden')
  $('groupName').value = 'Note to self'
  $('groupDescription').value = ''
  $('groupRetention').value = '0'
  $('groupInitialImage').value = ''
  message('')
})
$('createGroupButton').addEventListener('click', async () => {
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
    let groupId
    if (marmotAccountRef) {
      let initialImage = null
      if (initialPhoto) {
        const bytes = new Uint8Array(await initialPhoto.arrayBuffer())
        try { initialImage = { plaintext_base64: bytesToBase64(bytes), media_type: initialPhoto.type } }
        finally { bytes.fill(0) }
      }
      groupId = (await connection.operations.createGroup(name, $('groupDescription').value, Number($('groupRetention').value), initialImage)).group_id_hex
    } else {
      const created = await window.MarmotCompanion.createGroup(connection.client, connection.relays, name, $('groupDescription').value, Number($('groupRetention').value), { seedNote: false })
      groupId = created.snapshot.id
      if (initialPhoto) {
        try {
          await connection.blossomReady
          const bytes = new Uint8Array(await initialPhoto.arrayBuffer())
          try {
            await window.MarmotCompanion.replaceGroupImage(connection.client, groupId, bytes, initialPhoto.type, connection.blossomServers)
          } finally { bytes.fill(0) }
        } catch (error) {
          photoWarning = error?.message || String(error)
        }
      }
    }
    if (!groupId) throw new Error('MarmotApp did not create the group. Check member readiness and try again.')
    $('createGroupForm').classList.add('hidden')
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
  const menu = $('composerMenu')
  const items = [...menu.querySelectorAll('[role="menuitem"]')]
    .filter(item => !item.classList.contains('hidden') && !item.disabled)
  const index = items.indexOf(document.activeElement)
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    closeComposerMenu(true)
    return
  }
  if (event.key === 'Tab') {
    closeComposerMenu()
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
})
$('inviteContactButton').addEventListener('click', () => {
  closeComposerMenu()
  contactAction = 'invite'
  $('contactAddressLabel').textContent = 'Member profile addresses, one per line'
  $('inviteForm').querySelector('button[type="submit"]').textContent = 'Invite'
  $('chooseInviteContact').classList.remove('hidden')
  $('inviteForm').classList.remove('hidden')
  $('contactAddress').focus()
})
$('shareContactButton').addEventListener('click', () => {
  closeComposerMenu()
  contactAction = 'share'
  $('contactAddressLabel').textContent = 'Profile addresses to share, one per line'
  $('inviteForm').querySelector('button[type="submit"]').textContent = 'Share contact'
  $('chooseInviteContact').classList.add('hidden')
  $('inviteForm').classList.remove('hidden')
  $('contactAddress').focus()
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
$('cancelInvite').addEventListener('click', () => $('inviteForm').classList.add('hidden'))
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
  button.disabled = true
  try {
    let outcome
    const pubkeys = parseInviteAddresses($('contactAddress').value,
      address => decodeContactNpub(address), connection.pubkey)
    if (isMarmotAppGroup(activeGroup)) {
      if (contactAction === 'share') {
        for (const pubkey of pubkeys) {
          const npub = encodeContactNpub(pubkey)
          await connection.operations.sendText(activeGroup, `nostr:${npub}`, [['p', pubkey]])
        }
        $('inviteForm').classList.add('hidden')
        $('contactAddress').value = ''
        await showMessages()
        message(`${pubkeys.length} contact${pubkeys.length === 1 ? '' : 's'} shared.`)
        return
      }
      message('Checking their White Noise devices and invitation route…')
      outcome = await connection.operations.inviteMembers(activeGroup, pubkeys)
      $('inviteForm').classList.add('hidden')
      $('contactAddress').value = ''
      const summary = summarizeMemberInvites(outcome, pubkey => formatPubkey(pubkey))
      message(summary.text, summary.error, summary.warning)
      await refreshGroups()
      try { await refreshInviteDeliveryStatus(activeGroup) } catch (error) {
        console.warn('[white-noise] invitation delivery status could not be loaded', error?.message || error)
      }
      return
    }
    if (contactAction === 'share') {
      message(`Sharing ${pubkeys.length} contact card${pubkeys.length === 1 ? '' : 's'}…`)
      for (const pubkey of pubkeys) {
        await window.MarmotCompanion.shareContact(connection.client, activeGroup.id, encodeContactNpub(pubkey))
      }
    } else message(`Finding invitations for ${pubkeys.length} contact${pubkeys.length === 1 ? '' : 's'}…`)
    $('inviteForm').classList.add('hidden')
    $('contactAddress').value = ''
    $('contactAddress').placeholder = 'Paste one or more profile addresses'
    if (contactAction === 'share') {
      await showMessages()
      message(`${pubkeys.length} contact${pubkeys.length === 1 ? '' : 's'} shared.`)
      return
    }
    const outcomes = []
    for (const pubkey of pubkeys) {
      try {
        const invite = await window.MarmotCompanion.inviteContact(connection.client, activeGroup.id, pubkey, connection.relays)
        outcomes.push(...(invite?.kind === 'attempted' ? invite.outcomes : []))
      } catch (error) {
        outcomes.push({ kind: 'failed', error: error?.message || String(error) })
      }
    }
    const accepted = outcomes.filter(item => item.kind === 'succeeded').length
    const failed = outcomes.filter(item => item.kind !== 'succeeded').map(item => item.error).filter(Boolean)
    if (accepted) message(`Inbox relays accepted ${accepted} of ${pubkeys.length} invitation${pubkeys.length === 1 ? '' : 's'}.${failed.length ? ` Could not confirm: ${failed.join('; ')}` : ''}`, false, failed.length > 0)
    else message(failed.join('; ') || 'Invite delivery could not be confirmed.', true)
    await refreshGroups()
  } catch (error) { message(error?.message || String(error), true) }
  finally { button.disabled = false }
})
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
  if (isMarmotAppGroup(group)) {
    if (attachments.length) {
      if (attachments.length > 10 || attachments.reduce((total, file) => total + file.size, 0) > 25 * 1024 * 1024) {
        throw new Error('Choose up to 10 attachments with no more than 25 MB total.')
      }
      const encodedAttachments = []
      for (const file of attachments) {
        if (file.size > 25 * 1024 * 1024) throw new Error('An attachment is larger than 25 MB.')
        const bytes = new Uint8Array(await file.arrayBuffer())
        encodedAttachments.push({
          file_name: file.name,
          media_type: file.type || 'application/octet-stream',
          plaintext_base64: bytesToBase64(bytes)
        })
        bytes.fill(0)
      }
      const tags = reply?.id && reply?.pubkey ? [['q', reply.id, '', reply.pubkey]] : []
      const result = await session.operations.uploadMedia(group, encodedAttachments, text || null, tags)
      entry.rumorId = result.sent?.message_ids?.[0] || null
      return {
        saved: Boolean(entry.rumorId),
        acceptDisposition: result.sent?.accept_disposition,
        published: result.sent?.published || 0
      }
    }
    const result = await session.operations.sendText(group, text, [], reply?.id)
    entry.rumorId = result.message_ids?.[0] || null
    return { saved: Boolean(entry.rumorId) }
  }
  const onPrepared = id => { entry.rumorId = id }
  const rumor = attachments.length
    ? await window.MarmotCompanion.sendMedia(session.client, group.id, attachments.map(file => ({ blob: file, metadata: { filename: file.name, type: file.type || 'application/octet-stream' } })), text, session.mediaTransport, reply, onPrepared)
    : await window.MarmotCompanion.send(session.client, group.id, text, reply, onPrepared)
  if (!attachments.length) {
    // It has been sent by now, so a failed local save must not offer to send it again.
    try { await group.instance.history.saveRumor(rumor) }
    catch (error) {
      console.warn('[white-noise] could not save a sent message', error)
      return { saved: false }
    }
  }
  return { saved: true }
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
      if (isMarmotAppGroup(entry.group)) {
        const page = await entry.session.operations.timelinePage(entry.group, { limit: 200 })
        saved = page.messages.some(row => row.message_id_hex === entry.rumorId)
      } else {
        saved = (await window.MarmotCompanion.history(entry.group.instance)).some(rumor => rumor.id === entry.rumorId)
        if (saved) await setUnconfirmed(entry.session, entry.rumorId, true)
      }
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
  const nextDesktopNotifications = $('desktopNotifications').checked
  if (connection?.backend === 'marmot-app' && !sameRelays(connection.relays, normalizedRelays)) {
    marmotUpdateGeneration += 1
    try {
      await applyMarmotAppRelayChange({
        configureRelays: relays => ncc.marmot.configureRelays(relays),
        attachExternalSigner: pubkey => ncc.marmot.attachExternalSigner(pubkey),
        previousRelays: connection.relays,
        nextRelays: normalizedRelays,
        publicKey: connection.pubkey,
        accountRef: connection.accountRef
      })
    }
    catch (error) {
      void watchMarmotAppUpdates(connection)
      message(error?.message || String(error), true)
      return
    }
  }
  await chrome.storage.local.set({ relays: normalizedRelays, relaysConfigured: true, desktopNotifications: nextDesktopNotifications, keyPackageEncoding })
  window.__NCC_WHITE_NOISE_KEY_PACKAGE_ENCODING__ = keyPackageEncoding
  desktopNotifications = nextDesktopNotifications
  selectedRelays = normalizedRelays
  if (connection) {
    if (connection.backend === 'marmot-app') {
      connection = { ...connection, relays: selectedRelays, fallbackRelays: withWhiteNoiseFallbacks(selectedRelays) }
      void watchMarmotAppUpdates(connection)
      if (activeGroup) await refreshGroups()
      await refreshInvites()
      await refreshDeviceLinkState()
      message('Settings saved and the MarmotApp runtime reconnected to the selected relays.')
      return
    }
    if (connection.backend === 'marmot-wasm') {
      connection.client.relays = selectedRelays
      connection = { ...connection, relays: selectedRelays, fallbackRelays: withWhiteNoiseFallbacks(selectedRelays) }
      groupWatchStop?.()
      watchClient(connection.client)
      await refreshGroups()
      await refreshInvites()
      message('Relay list saved and wasm chat subscriptions refreshed.')
      return
    }
    liveConnection?.unsubscribe()
    connection.inviteListener?.unsubscribe()
    const fallbackRelays = withWhiteNoiseFallbacks(selectedRelays)
    connection = { ...connection, fallbackRelays }
    liveConnection = connection.client.groups.connectAll({ fallbackRelays })
    const inviteListener = await connection.client.invites.listen(selectedRelays)
    connection = { ...connection, relays: selectedRelays, fallbackRelays, inviteListener }
    const changedRelayGroups = []
    const failedRelayGroups = []
    const accountPubkey = await connection.client.signer.getPublicKey()
    const relayPlan = window.MarmotCompanion.planGroupRelayUpdates(
      await connection.client.groups.loadAll(), accountPubkey, selectedRelays
    )
    for (const { group, name } of relayPlan.update) {
      try {
        const result = await window.MarmotCompanion.updateGroupRelays(connection.client, group.id, selectedRelays)
        if (Object.values(result || {}).some(relay => relay.ok)) changedRelayGroups.push(name)
        else failedRelayGroups.push(`${name} (no relay acknowledged)`)
      } catch (error) {
        failedRelayGroups.push(`${name} (${error?.message || String(error)})`)
      }
    }
    liveConnection?.unsubscribe()
    liveConnection = connection.client.groups.connectAll({ fallbackRelays: connection.fallbackRelays })
    await refreshGroups()
    await refreshInvites()
    const summary = [`Relay list saved and active group subscriptions refreshed. ${changedRelayGroups.length} group(s) updated.`]
    if (relayPlan.adminRequired.length) {
      summary.push(`${relayPlan.adminRequired.length} group(s) kept their shared relay list because only a group admin can change it.`)
    }
    if (failedRelayGroups.length) summary.push(`Failed: ${failedRelayGroups.join('; ')}`)
    message(summary.join(' '), failedRelayGroups.length > 0)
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
