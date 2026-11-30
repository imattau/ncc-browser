export function createMarmotAppSession(publicKey, accountRef, marmotIdentity = accountRef) {
  if (typeof accountRef !== 'string' || !accountRef.trim()) return null
  return {
    backend: 'marmot-app',
    pubkey: publicKey,
    accountRef,
    marmotIdentity: marmotIdentity || accountRef,
    client: null,
    live: null,
    blossomReady: Promise.resolve([])
  }
}

export function createMarmotUiOperations(session, { marmot, compatibility }) {
  if (!session) throw new TypeError('A connected Marmot session is required.')
  const forGroup = (group, rust, fallback) => {
    if (group?.marmotApp) {
      if (!session.accountRef || !marmot) throw new Error('The MarmotApp account runtime is unavailable.')
      return rust()
    }
    if (!session.client || !compatibility) throw new Error('The compatibility group runtime is unavailable.')
    return fallback()
  }
  return Object.freeze({
    async toggleReaction(group, target, emoji, removing) {
      return forGroup(group,
        async () => {
          const operation = removing ? marmot.unreactFromMessage : marmot.reactToMessage
          await operation(session.accountRef, group.idStr, target.id, emoji)
          return removing ? 'removed' : 'added'
        },
        async () => (await compatibility.react(session.client, group.id, target, emoji)).action)
    },
    createPoll(group, question, options, pollType) {
      return forGroup(group,
        () => marmot.createPoll(session.accountRef, group.idStr, question.trim(), options.map(option => option.trim()), pollType),
        () => compatibility.createPoll(session.client, group.id, question, options, pollType))
    },
    castPollVote(group, pollId, optionIds) {
      return forGroup(group,
        () => marmot.castPollVote(session.accountRef, group.idStr, pollId, optionIds),
        () => compatibility.votePoll(session.client, group.id, pollId, optionIds))
    }
  })
}
