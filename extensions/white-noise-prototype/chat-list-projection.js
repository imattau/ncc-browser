function localChatState(uiState = {}) {
  return {
    archived: Boolean(uiState.archived),
    pinned: Boolean(uiState.pinned),
    muted: Boolean(uiState.muted),
    unread: Boolean(uiState.unread),
    folderId: typeof uiState.folderId === 'string' ? uiState.folderId : null,
    order: Number.isFinite(uiState.order) ? uiState.order : 0
  }
}

export function projectCompatibilityChat(group, history, uiState, fallbackOrder = 0, retentionSeconds = 0) {
  const state = localChatState(uiState)
  const lastMessage = history.find(rumor => rumor.kind === 9 || rumor.kind === 1068)
  const preview = lastMessage?.kind === 1068
    ? `Poll: ${lastMessage.content}`
    : lastMessage?.content.startsWith('nostr:') ? 'Shared a contact' : marmotChatPreview(lastMessage?.content)
  return {
    id: group.snapshot.id,
    idStr: group.idStr,
    name: group.snapshot.groupData?.name || 'Encrypted group',
    description: group.snapshot.groupData?.description || '',
    conversationKind: group.conversationKind || group.snapshot.groupData?.conversationKind,
    memberCount: group.snapshot.members?.length,
    memberCountStable: Array.isArray(group.snapshot.members),
    epoch: String(group.snapshot.epoch ?? '—'),
    status: group.status || 'active',
    accepted: (group.status || 'active') === 'active',
    instance: group,
    retentionSeconds: Number.isSafeInteger(Number(retentionSeconds)) ? Number(retentionSeconds) : 0,
    last: lastMessage ? { ...lastMessage, content: preview } : null,
    ...state,
    manualOrder: Number.isFinite(uiState?.order),
    order: Number.isFinite(uiState?.order) ? uiState.order : fallbackOrder
  }
}

export function marmotPresentationTitle(value) {
  if (typeof value === 'string') return value
  if (value && typeof value.Literal === 'string') return value.Literal
  if (value && typeof value.literal === 'string') return value.literal
  if (value && typeof value.UnnamedGroup === 'object') return 'Group'
  return ''
}

/** Prefer the display text from a recognized Rust group-system event over its wire JSON. */
export function marmotChatPreview(value) {
  if (typeof value !== 'string') return ''
  try {
    const event = JSON.parse(value)
    if (event?.v !== 1 || typeof event.system_type !== 'string') return value
    const knownTypes = new Set([
      'member_added', 'member_removed', 'member_left', 'admin_added', 'admin_removed',
      'group_renamed', 'group_avatar_changed', 'disappearing_timer_changed', 'group_disbanded'
    ])
    if (!knownTypes.has(event.system_type)) return value
    if (typeof event.text === 'string' && event.text.trim()) return event.text.trim().slice(0, 120)
    return ({
      member_added: 'Member added',
      member_removed: 'Member removed',
      member_left: 'Member left',
      admin_added: 'Admin added',
      admin_removed: 'Admin removed',
      group_renamed: 'Group renamed',
      group_avatar_changed: 'Group photo changed',
      disappearing_timer_changed: 'Message timer changed',
      group_disbanded: 'Group disbanded'
    })[event.system_type]
  } catch {
    return value
  }
}

export function projectMarmotAppChat(chat, uiState, fallbackOrder = 0) {
  const row = chat?.row
  if (!row?.group_id_hex) return null
  const state = localChatState(uiState)
  const last = row.last_message
  const preview = chat.preview || {}
  return {
    id: row.group_id_hex,
    idStr: row.group_id_hex,
    name: marmotPresentationTitle(chat.presentation?.title) || row.title || row.group_name || 'Encrypted group',
    description: chat.presentation?.description || row.description || '',
    conversationKind: row.conversation_kind,
    peerPubkey: chat.presentation?.peer_id || undefined,
    memberCount: Number.isSafeInteger(row.member_count) ? row.member_count : undefined,
    memberCountStable: Number.isSafeInteger(row.member_count),
    status: row.disbanding ? 'leaving' : row.pending_confirmation ? 'pending confirmation' : 'active',
    accepted: !row.pending_invite && !row.pending_confirmation && !row.pending_leave && !row.left && !row.disbanding,
    instance: null,
    marmotApp: true,
    last: last ? {
      id: last.message_id_hex,
      content: last.deleted ? 'Message deleted' : marmotChatPreview(last.plaintext),
      created_at: last.timeline_at,
      deliveryState: String(last.delivery_state || '').toLowerCase()
    } : null,
    ...state,
    unread: Boolean(row.has_unread),
    archived: Boolean(row.archived),
    pinned: Boolean(row.pinned),
    muted: Boolean(row.muted),
    unreadMentions: Boolean(row.unread_mention || row.unread_mention_count > 0),
    hasDraft: preview.kind === 'draft' || chat.derived?.has_draft === true,
    runtimePendingSend: chat.derived?.pending_send === true || last?.delivery_state === 'Pending' || last?.delivery_state === 'pending',
    pendingSend: chat.derived?.pending_send === true || last?.delivery_state === 'Pending' || last?.delivery_state === 'pending',
    manualOrder: Number.isFinite(uiState?.order),
    order: Number.isFinite(uiState?.order) ? uiState.order : fallbackOrder
  }
}

/** Latest Rust-projected message IDs whose local publication is still pending. */
export function pendingMarmotMessageIds(chats) {
  return new Set([...marmotLatestMessageDeliveryByGroup(chats).values()].flatMap(message =>
    message.deliveryState === 'pending' ? [message.messageId.toLowerCase()] : []
  ))
}

/** Current last-message identity and publication state for each Rust chat. */
export function marmotLatestMessageDeliveryByGroup(chats) {
  const result = new Map()
  for (const chat of Array.isArray(chats) ? chats : []) {
    const groupId = chat?.row?.group_id_hex
    const message = chat?.row?.last_message
    if (typeof groupId !== 'string' || !groupId || typeof message?.message_id_hex !== 'string' || !message.message_id_hex) continue
    result.set(groupId.toLowerCase(), {
      messageId: message.message_id_hex.toLowerCase(),
      deliveryState: String(message.delivery_state || '').toLowerCase()
    })
  }
  return result
}

export function pendingSendForChat(chat, inFlightCount = 0) {
  const runtimePending = typeof chat?.runtimePendingSend === 'boolean'
    ? chat.runtimePendingSend
    : Boolean(chat?.pendingSend)
  return runtimePending || (Number.isSafeInteger(inFlightCount) && inFlightCount > 0)
}

/** Keep a just-accepted Rust send visible until its authoritative chat row arrives. */
export function rememberPendingSend(projections, chatId, messageId) {
  const key = String(chatId || '').toLowerCase()
  if (!key) return
  const pending = projections.get(key) || new Set()
  if (messageId) pending.add(String(messageId).toLowerCase())
  projections.set(key, pending)
}

/** Hand optimistic state back to Rust once its pending state or sent row is projected. */
export function hasOptimisticPendingSend(projections, chat) {
  const key = String(chat?.idStr || '').toLowerCase()
  if (!key) return false
  const pending = projections.get(key)
  if (!pending) return false
  if (chat.runtimePendingSend || (chat.last?.id && pending.has(String(chat.last.id).toLowerCase()))) {
    projections.delete(key)
    return false
  }
  return true
}
