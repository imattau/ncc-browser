export function summarizeMarmotReactions(summary, currentPubkey) {
  const pubkey = String(currentPubkey || '').toLowerCase()
  return Object.entries(summary?.by_emoji || {})
    .map(([emoji, reactors]) => ({
      emoji,
      count: Array.isArray(reactors) ? reactors.length : 0,
      reacted: Boolean(pubkey) && Array.isArray(reactors) &&
        reactors.some(id => String(id).toLowerCase() === pubkey)
    }))
    .filter(reaction => reaction.count > 0)
    .sort((left, right) => left.emoji.localeCompare(right.emoji))
}
