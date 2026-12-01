const REACTION_LABELS = new Map([
  ['❤️', 'heart'], ['👍', 'thumbs up'], ['😂', 'laugh'],
  ['😮', 'surprised'], ['😢', 'sad'], ['🎉', 'celebrate']
])

export const QUICK_REACTIONS = [...REACTION_LABELS.keys()]

export function reactionContent(content) {
  if (content === '' || content === '+') return '👍'
  if (content === '-') return '👎'
  return content
}

export function summarizeReactions(history, targetId, currentPubkey) {
  const byEmoji = new Map()
  const deleted = deletedEventIds(history)
  for (const rumor of history) {
    if (rumor.kind !== 7 || deleted.get(rumor.pubkey)?.has(rumor.id) || !rumor.tags?.some(tag => tag[0] === 'e' && tag[1] === targetId)) continue
    const emoji = reactionContent(rumor.content)
    if (!emoji) continue
    let summary = byEmoji.get(emoji)
    if (!summary) {
      summary = { emoji, authors: new Set(), reacted: false }
      byEmoji.set(emoji, summary)
    }
    summary.authors.add(rumor.pubkey)
    if (rumor.pubkey === currentPubkey) summary.reacted = true
  }
  return [...byEmoji.values()]
    .map(({ emoji, authors, reacted }) => {
      const reactors = [...authors].sort()
      return { emoji, count: reactors.length, reacted, reactors }
    })
    .sort((left, right) => left.emoji.localeCompare(right.emoji))
}

export function ownReactionEventIds(history, targetId, emoji, currentPubkey) {
  const deleted = deletedEventIds(history).get(currentPubkey) || new Set()
  return history
    .filter(rumor => rumor.kind === 7 && rumor.pubkey === currentPubkey && !deleted.has(rumor.id))
    .filter(rumor => rumor.tags?.some(tag => tag[0] === 'e' && tag[1] === targetId))
    .filter(rumor => reactionContent(rumor.content) === emoji)
    .map(rumor => rumor.id)
}

function deletedEventIds(history) {
  const deleted = new Map()
  for (const rumor of history) {
    if (rumor.kind !== 5) continue
    let authorDeletes = deleted.get(rumor.pubkey)
    if (!authorDeletes) {
      authorDeletes = new Set()
      deleted.set(rumor.pubkey, authorDeletes)
    }
    for (const tag of rumor.tags || []) {
      if (tag[0] === 'e' && /^[0-9a-f]{64}$/i.test(tag[1] || '')) authorDeletes.add(tag[1])
    }
  }
  return deleted
}

export function reactionLabel(emoji) {
  return REACTION_LABELS.get(emoji) || emoji
}

export function createReactionRumor({ pubkey, target, emoji, createdAt = Math.floor(Date.now() / 1000) }) {
  if (!/^[0-9a-f]{64}$/i.test(target?.id || '') || !/^[0-9a-f]{64}$/i.test(target?.pubkey || '')) {
    throw new Error('This message cannot be reacted to because its reference is invalid.')
  }
  if (typeof emoji !== 'string' || !emoji.trim() || emoji.length > 64) throw new Error('Choose a reaction.')
  return {
    id: '',
    pubkey,
    created_at: createdAt,
    kind: 7,
    content: emoji,
    tags: [['e', target.id, '', target.pubkey], ['p', target.pubkey], ['k', String(target.kind)]]
  }
}

export function createReactionDeletionRumor({ pubkey, reactionIds, createdAt = Math.floor(Date.now() / 1000) }) {
  const ids = [...new Set(reactionIds)]
  if (!ids.length || ids.some(id => !/^[0-9a-f]{64}$/i.test(id))) throw new Error('Choose a valid reaction to remove.')
  return {
    id: '',
    pubkey,
    created_at: createdAt,
    kind: 5,
    content: '',
    tags: [...ids.map(id => ['e', id]), ['k', '7']]
  }
}
