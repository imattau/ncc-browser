const FIELDS = new Set(['UNREAD', 'MENTIONS', 'PARTICIPANTS', 'DRAFT', 'PENDING_SEND', 'MUTED', 'ARCHIVED', 'ACCEPTED', 'TYPE', 'TITLE', 'PINNED'])
const MODES = new Set(['PRESENT', 'NONE', 'ANY_OF', 'ALL_OF', 'EXCLUDES', 'DIRECT', 'GROUP', 'CONTAINS'])
const MAX_DEPTH = 4
const MAX_NODES = 64
const MAX_VALUES = 64
const MAX_TEXT = 256
const MAX_BYTES = 65_536

/** Validate and copy Android SmartFolderCodec v1's bounded tree. Invalid trees are rejected as a whole. */
export function normalizeSmartFolderFilter(raw) {
  try {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw) || raw.version !== 1) return null
    const root = normalizeNode(raw.root, 0, { count: 0 })
    if (!root || root.kind !== 'group' || !complete(root)) return null
    if (new TextEncoder().encode(JSON.stringify({ version: 1, root })).byteLength > MAX_BYTES) return null
    return { version: 1, root }
  } catch { return null }
}

function normalizeNode(node, depth, state) {
  if (!node || typeof node !== 'object' || Array.isArray(node) || depth > MAX_DEPTH || ++state.count > MAX_NODES || typeof node.not !== 'boolean') return null
  if (node.kind === 'group') {
    if (typeof node.all !== 'boolean' || !Array.isArray(node.children) || node.children.length > MAX_NODES) return null
    const children = node.children.map(child => normalizeNode(child, depth + 1, state))
    if (children.some(child => !child)) return null
    return { kind: 'group', all: node.all, not: node.not, children }
  }
  if (node.kind !== 'condition' || !FIELDS.has(node.field) || !MODES.has(node.mode) || !Array.isArray(node.values) || node.values.length > MAX_VALUES) return null
  if (node.values.some(value => typeof value !== 'string')) return null
  const values = [...new Set(node.values)]
  if (values.length !== node.values.length) return null
  if (!validCondition(node.field, node.mode, values)) return null
  return { kind: 'condition', field: node.field, mode: node.mode, values, not: node.not }
}

function validCondition(field, mode, values) {
  if (field === 'PARTICIPANTS') return ['ANY_OF', 'ALL_OF', 'EXCLUDES'].includes(mode) && values.length > 0 && values.every(value => /^[0-9a-f]{64}$/.test(value))
  if (field === 'TITLE') return mode === 'CONTAINS' && values.length === 1 && Boolean(values[0].trim()) && values[0].length <= MAX_TEXT
  if (field === 'TYPE') return ['DIRECT', 'GROUP'].includes(mode) && values.length === 0
  return ['PRESENT', 'NONE'].includes(mode) && values.length === 0
}

function complete(node) {
  return node.kind !== 'group' || (node.children.length > 0 && node.children.every(complete))
}

/** Evaluate only evidence present in the chat projection; unresolved participant rosters stay unknown/false. */
export function smartFolderFilterMatches(filter, chat) {
  const normalized = normalizeSmartFolderFilter(filter)
  if (!normalized || !chat) return false
  return evaluate(normalized.root, chat)
}

export function smartFolderFilterReferences(filter, field) {
  const normalized = normalizeSmartFolderFilter(filter)
  if (!normalized || !FIELDS.has(field)) return false
  const references = node => node.kind === 'group'
    ? node.children.some(references)
    : node.field === field
  return references(normalized.root)
}

/** Rust's native chat-list query does not include Android title or participant semantics. */
export function smartFolderFilterCanUseRustQuery(filter) {
  const normalized = normalizeSmartFolderFilter(filter)
  if (!normalized) return false
  const supported = node => node.kind === 'group'
    ? node.children.every(supported)
    : node.field !== 'TITLE' && node.field !== 'PARTICIPANTS'
  return supported(normalized.root)
}

export function smartFolderFilterSummary(filter) {
  const normalized = normalizeSmartFolderFilter(filter)
  if (!normalized) return ''
  const describe = node => {
    if (node.kind === 'group') {
      const children = node.children.map(describe)
      const joined = `${node.all ? 'all' : 'any'} of (${children.join(node.all ? ' + ' : ' or ')})`
      return node.not ? `not (${joined})` : joined
    }
    let value
    switch (node.field) {
      case 'UNREAD': value = 'unread'; break
      case 'MENTIONS': value = 'unread mentions'; break
      case 'PARTICIPANTS': value = `${node.mode === 'ALL_OF' ? 'all' : node.mode === 'EXCLUDES' ? 'exclude' : 'any'} of ${node.values.length} selected people`; break
      case 'DRAFT': value = 'has a draft'; break
      case 'PENDING_SEND': value = 'has a pending send'; break
      case 'MUTED': value = 'muted'; break
      case 'ARCHIVED': value = 'archived'; break
      case 'ACCEPTED': value = 'accepted'; break
      case 'TYPE': value = node.mode === 'DIRECT' ? 'direct chat' : 'group chat'; break
      case 'TITLE': value = `title contains “${node.values[0]}”`; break
      case 'PINNED': value = 'pinned'; break
      default: value = 'condition'; break
    }
    if (node.mode === 'NONE') value = `not ${value}`
    return node.not ? `not ${value}` : value
  }
  return describe(normalized.root)
}

function evaluate(node, chat) {
  if (node.kind === 'group') {
    if (!node.children.length) return false
    const childValues = node.children.map(child => evaluate(child, chat))
    const result = node.all ? childValues.every(Boolean) : childValues.some(Boolean)
    return node.not ? !result : result
  }
  if (node.field === 'PARTICIPANTS' && !Array.isArray(chat.memberPubkeys)) return false
  let result
  switch (node.field) {
    case 'UNREAD': result = Boolean(chat.unread); break
    case 'MENTIONS': result = Boolean(chat.unreadMentions); break
    case 'DRAFT': result = Boolean(chat.hasDraft); break
    case 'PENDING_SEND': result = Boolean(chat.pendingSend); break
    case 'MUTED': result = Boolean(chat.muted); break
    case 'ARCHIVED': result = Boolean(chat.archived); break
    case 'PINNED': result = Boolean(chat.pinned); break
    case 'TYPE': {
      const kind = String(chat.conversationKind || '').toLowerCase()
      result = node.mode === 'DIRECT' ? kind === 'direct' : kind === 'group'
      break
    }
    case 'TITLE': result = String(chat.name || '').toLocaleLowerCase().includes(node.values[0].toLocaleLowerCase()); break
    case 'ACCEPTED': result = chat.accepted === true; break
    case 'PARTICIPANTS': {
      const roster = new Set(chat.memberPubkeys.map(key => String(key).toLowerCase()))
      const found = node.values.map(key => roster.has(key))
      result = node.mode === 'ALL_OF' ? found.every(Boolean) : node.mode === 'EXCLUDES' ? found.every(value => !value) : found.some(Boolean)
      break
    }
    default: return false
  }
  if (node.mode === 'NONE') result = !result
  return node.not ? !result : result
}
