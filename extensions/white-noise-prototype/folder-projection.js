import { normalizeSmartFolderFilter, smartFolderFilterMatches, smartFolderFilterSummary } from './smart-folder-filter.js'

/** Keep empty folders out of the quick filter unless their owner chose to show them. */
export function visibleChatFolders(folders, chats) {
  return folders.filter(folder => folder.showWhenEmpty || chats.some(chat => chatMatchesFolder(folder, chat)))
}

const DEFAULT_FOLDER_TEMPLATES = [
  {
    id: 'system:unread',
    systemKind: 'unread',
    name: 'Unread',
    description: 'Chats with unread messages',
    sort: 'recent',
    showWhenEmpty: false,
    rule: { unreadOnly: true, includeMuted: true }
  },
  {
    id: 'system:groups',
    systemKind: 'groups',
    name: 'Groups',
    description: 'Group conversations',
    sort: 'recent',
    showWhenEmpty: false,
    rule: { groupsOnly: true, includeMuted: true }
  }
]

export function normalizeFolderRule(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const smartFilter = raw.smartFilter == null ? null : normalizeSmartFolderFilter(raw.smartFilter)
  if (raw.smartFilter != null && !smartFilter) return null
  const rule = {
    keyword: typeof raw.keyword === 'string' ? raw.keyword.trim().slice(0, 256) : '',
    includeAll: raw.includeAll === true,
    unreadOnly: raw.unreadOnly === true,
    groupsOnly: raw.groupsOnly === true,
    directChatsOnly: raw.directChatsOnly === true,
    pinnedOnly: raw.pinnedOnly === true,
    archivedOnly: raw.archivedOnly === true,
    includeMuted: raw.includeMuted === true,
    mentionsOnly: raw.mentionsOnly === true,
    draftOnly: raw.draftOnly === true,
    pendingSendOnly: raw.pendingSendOnly === true,
    participantPubkeys: Array.isArray(raw.participantPubkeys)
      ? raw.participantPubkeys.filter(value => typeof value === 'string' && /^[0-9a-f]{64}$/i.test(value)).slice(0, 64).map(value => value.toLowerCase())
      : [],
    participantMode: ['ANY_OF', 'ALL_OF', 'EXCLUDES'].includes(raw.participantMode) ? raw.participantMode : 'ANY_OF',
    participantNot: raw.participantNot === true,
    smartFilter
  }
  return rule.smartFilter || rule.keyword || rule.includeAll || rule.unreadOnly || rule.groupsOnly || rule.directChatsOnly || rule.pinnedOnly || rule.archivedOnly || rule.mentionsOnly || rule.draftOnly || rule.pendingSendOnly || rule.participantPubkeys.length
    ? rule
    : null
}

export function missingDefaultFolders(folders) {
  const existingKinds = new Set(folders.map(folder => folder.systemKind).filter(Boolean))
  return DEFAULT_FOLDER_TEMPLATES.filter(folder => !existingKinds.has(folder.systemKind)).map(folder => ({ ...folder, rule: { ...folder.rule } }))
}

export function restoreDefaultFolders(folders, { makeId = () => crypto.randomUUID() } = {}) {
  const restored = [...folders]
  for (const template of missingDefaultFolders(folders)) {
    if (restored.some(folder => folder.id === template.id)) template.id = `system:${template.systemKind}:${makeId()}`
    restored.push(template)
  }
  return restored
}

export function folderRuleSummary(folder) {
  const rule = normalizeFolderRule(folder?.rule) || { participantPubkeys: [] }
  if (rule.smartFilter) return smartFolderFilterSummary(rule.smartFilter)
  const labels = []
  if (rule.includeAll) labels.push('all chats')
  if (rule.keyword?.trim()) labels.push(`title contains “${rule.keyword.trim()}”`)
  if (rule.unreadOnly) labels.push('unread')
  if (rule.groupsOnly) labels.push('groups')
  if (rule.directChatsOnly) labels.push('direct chats')
  if (rule.pinnedOnly) labels.push('pinned')
  if (rule.archivedOnly) labels.push('archived')
  if (rule.mentionsOnly) labels.push('unread mentions')
  if (rule.draftOnly) labels.push('drafts')
  if (rule.pendingSendOnly) labels.push('pending sends')
  if (rule.participantPubkeys.length) {
    const count = `${rule.participantPubkeys.length} ${rule.participantPubkeys.length === 1 ? 'participant' : 'participants'}`
    const people = rule.participantMode === 'ALL_OF' ? `all ${count}`
      : rule.participantMode === 'EXCLUDES' ? `exclude ${count}` : count
    labels.push(rule.participantNot ? `not ${people}` : people)
  }
  if (labels.length && !rule.includeMuted) labels.push('muted excluded')
  return labels.join(', ')
}

/** Match Android's manual-or-rule membership using fields projected by the current sidebar. */
export function chatMatchesFolderRule(folder, chat) {
  const rule = normalizeFolderRule(folder?.rule)
  if (!rule || typeof rule !== 'object') return false
  if (rule.smartFilter) {
    const native = chat.smartFolderMatches?.[folder.id]
    if (typeof native === 'boolean') return native
    return smartFolderFilterMatches(rule.smartFilter, chat)
  }
  const keyword = String(rule.keyword || '').trim().toLowerCase()
  const hasCategory = Boolean(rule.unreadOnly || rule.groupsOnly || rule.directChatsOnly || rule.pinnedOnly || rule.archivedOnly || rule.mentionsOnly || rule.draftOnly || rule.pendingSendOnly)
  const participantMatch = participantRuleMatches(rule, chat.memberPubkeys)
  const automaticBase = Boolean(rule.includeAll || keyword || hasCategory || rule.participantPubkeys.length)
  if (!automaticBase) return false
  if (Boolean(chat.archived) !== Boolean(rule.archivedOnly)) return false
  if (!rule.includeMuted && chat.muted) return false
  if (keyword) {
    const title = String(chat.name || '').toLowerCase()
    const description = String(chat.description || chat.instance?.snapshot?.groupData?.description || '').toLowerCase()
    if (!(title.includes(keyword) || description.includes(keyword))) return false
  }
  if (rule.participantPubkeys.length && !participantMatch) return false
  if (rule.unreadOnly && !chat.unread) return false
  if (rule.mentionsOnly && !chat.unreadMentions) return false
  if (rule.draftOnly && !chat.hasDraft) return false
  if (rule.pendingSendOnly && !chat.pendingSend) return false
  const direct = chat.conversationKind === 'Direct' || chat.conversationKind === 'direct'
  const group = chat.conversationKind === 'Group' || chat.conversationKind === 'group'
  if (rule.groupsOnly && !group) return false
  if (rule.directChatsOnly && !direct) return false
  if (rule.pinnedOnly && !chat.pinned) return false
  if (rule.archivedOnly && !chat.archived) return false
  return true
}

/** Match only against a loaded roster; missing rosters stay false, including negated rules. */
export function participantRuleMatches(rule, memberPubkeys) {
  if (!rule?.participantPubkeys?.length || !Array.isArray(memberPubkeys)) return false
  const roster = new Set(memberPubkeys.filter(value => typeof value === 'string').map(value => value.toLowerCase()))
  const mode = ['ANY_OF', 'ALL_OF', 'EXCLUDES'].includes(rule.participantMode) ? rule.participantMode : 'ANY_OF'
  const found = rule.participantPubkeys.map(value => roster.has(value.toLowerCase()))
  const matches = mode === 'ALL_OF' ? found.every(Boolean)
    : mode === 'EXCLUDES' ? found.every(value => !value)
      : found.some(Boolean)
  return rule.participantNot === true ? !matches : matches
}

/** A manually assigned chat stays included; automatic matches follow the folder's current rule. */
export function chatMatchesFolder(folder, chat) {
  return chat.folderId === folder.id || chatMatchesFolderRule(folder, chat)
}

/** Clear a deleted folder from the already-loaded sidebar chat projection. */
export function removeDeletedFolderAssignment(chats, folderId) {
  return chats.map(chat => chat.folderId === folderId ? { ...chat, folderId: null } : chat)
}

/** Apply the mobile folder's sort while retaining the chat-list's stable order as its tie-breaker. */
export function sortChatsForFolder(chats, folder) {
  return [...chats].sort((left, right) => {
    if (folder?.sort === 'name') return (left.name || '').localeCompare(right.name || '')
    if (folder?.sort === 'unread' && left.unread !== right.unread) return Number(right.unread) - Number(left.unread)
    const pinned = Number(right.pinned) - Number(left.pinned)
    if (pinned) return pinned
    if (left.manualOrder && right.manualOrder && left.order !== right.order) return left.order - right.order
    const activity = Number(left.last?.created_at || 0) - Number(right.last?.created_at || 0)
    return activity || left.order - right.order
  })
}
