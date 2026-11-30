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

export function projectMarmotPoll(poll) {
  if (!poll || !Array.isArray(poll.options)) return null
  return {
    options: poll.options.map(option => ({ id: String(option.id), label: String(option.label), votes: Number(option.votes) || 0 })),
    type: String(poll.poll_type || '').includes('multiple') ? 'multiplechoice' : 'singlechoice',
    participants: Number(poll.participants) || 0,
    myVote: Array.isArray(poll.local_selection) ? poll.local_selection.map(String) : [],
    open: Boolean(poll.open)
  }
}
