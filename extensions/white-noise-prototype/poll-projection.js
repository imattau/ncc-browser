import { projectMarmotPoll } from './marmot-reactions.js'

function pollOptions(poll) {
  return (poll.tags || []).filter(tag => tag[0] === 'option' && tag.length >= 3)
    .map(tag => ({ id: String(tag[1]), label: String(tag[2]), votes: 0 }))
}

function compatibilityVotes(poll, history, options) {
  const ids = new Set(options.map(option => option.id))
  const endsAt = Number((poll.tags || []).find(tag => tag[0] === 'endsAt')?.[1])
  const latestByMember = new Map()
  const votes = history.filter(rumor => rumor.kind === 1018 && (rumor.tags || []).some(tag => tag[0] === 'e' && tag[1] === poll.id))
    .filter(rumor => !Number.isFinite(endsAt) || endsAt <= 0 || rumor.created_at <= endsAt)
    .sort((left, right) => left.created_at - right.created_at || left.id.localeCompare(right.id))
  for (const vote of votes) {
    const responses = (vote.tags || []).filter(tag => tag[0] === 'response' && ids.has(String(tag[1])))
      .map(tag => String(tag[1]))
    if (responses.length) latestByMember.set(vote.pubkey, { vote, responses: [...new Set(responses)] })
  }
  return latestByMember
}

export function projectPollView(poll, history, currentPubkey, now = Math.floor(Date.now() / 1000)) {
  const rust = projectMarmotPoll(poll?.marmotPoll)
  const options = rust?.options || pollOptions(poll || {})
  const type = rust?.type || ((poll?.tags || []).find(tag => tag[0] === 'polltype')?.[1] === 'multiplechoice'
    ? 'multiplechoice' : 'singlechoice')
  const latestVotes = rust ? null : compatibilityVotes(poll || {}, history || [], options)
  const myVote = rust?.myVote || latestVotes.get(currentPubkey)?.responses || []
  const totals = new Map(options.map(option => [option.id, Number(option.votes) || 0]))
  if (latestVotes) {
    for (const { responses } of latestVotes.values()) {
      for (const id of responses) totals.set(id, (totals.get(id) || 0) + 1)
    }
  }
  const endsAt = Number((poll?.tags || []).find(tag => tag[0] === 'endsAt')?.[1])
  const ended = rust ? !rust.open : Boolean(endsAt > 0 && endsAt <= now)
  const participants = rust?.participants ?? latestVotes.size
  return {
    options,
    type,
    myVote,
    totals,
    participants,
    ended,
    paginatedVotes: Boolean(rust),
    latestVotes,
    signature: JSON.stringify([options, type, myVote, [...totals], participants, ended])
  }
}

export function nextPollClosingTime(history, now = Math.floor(Date.now() / 1000)) {
  let next = Infinity
  for (const rumor of history || []) {
    if (rumor.kind !== 1068) continue
    const value = Number((rumor.tags || []).find(tag => tag[0] === 'endsAt')?.[1])
    if (Number.isSafeInteger(value) && value > now && value < next) next = value
  }
  return next
}
