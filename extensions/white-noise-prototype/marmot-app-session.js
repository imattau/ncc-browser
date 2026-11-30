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

export function createMarmotUiOperations(session, { marmot, compatibility, decodeBase64 = value => value }) {
  if (!session) throw new TypeError('A connected Marmot session is required.')
  const forGroup = (group, rust, fallback) => {
    if (group?.marmotApp) {
      if (!session.accountRef || !marmot) throw new Error('The MarmotApp account runtime is unavailable.')
      return rust()
    }
    if (!session.client || !compatibility) throw new Error('The compatibility group runtime is unavailable.')
    return fallback()
  }
  const downloadAttachment = async (group, rumor, attachmentIndex) => {
    if (!group?.marmotApp) throw new Error('Attachment previews require an account-backed group.')
    if (!session.accountRef || !marmot) throw new Error('The MarmotApp account runtime is unavailable.')
    if (!Number.isSafeInteger(rumor?.source_epoch)) throw new Error('The message source epoch is unavailable for this attachment.')
    const tag = (rumor.tags || []).filter(row => row[0] === 'imeta')[attachmentIndex]
    if (!tag) throw new Error('The attachment tag is unavailable in this message.')
    const downloaded = await marmot.downloadMedia(session.accountRef, group.idStr, tag, rumor.source_epoch)
    return decodeBase64(downloaded.plaintext_base64)
  }
  return Object.freeze({
    groupDetails(group) {
      if (!group?.marmotApp) throw new Error('Group details require an account-backed group.')
      if (!session.accountRef || !marmot) throw new Error('The MarmotApp account runtime is unavailable.')
      return marmot.groupDetails(session.accountRef, group.idStr)
    },
    chatAction(groupId, action, value, lastMessageId) {
      if (!session.accountRef || !marmot) throw new Error('The MarmotApp account runtime is unavailable.')
      return marmot.chatAction(session.accountRef, groupId, action, value, lastMessageId)
    },
    timelinePage(group, page) {
      if (!group?.marmotApp) return null
      if (!session.accountRef || !marmot) throw new Error('The MarmotApp account runtime is unavailable.')
      return marmot.timelineMessages(session.accountRef, group.idStr, page)
    },
    pollVotes(group, pollId, cursor, limit) {
      if (!group?.marmotApp) throw new Error('Paginated poll votes require an account-backed group.')
      if (!session.accountRef || !marmot) throw new Error('The MarmotApp account runtime is unavailable.')
      return marmot.pollVotes(session.accountRef, group.idStr, pollId, cursor, limit)
    },
    downloadAttachments(group, rumor, outcomes) {
      return forGroup(group,
        () => Promise.all(outcomes.map(async outcome => ({
          status: 'ready',
          attachment: outcome.attachment,
          data: await downloadAttachment(group, rumor, outcome.attachmentIndex)
        }))),
        () => compatibility.downloadMedia(session.client, group.id, rumor, session.mediaTransport))
    },
    downloadAttachment,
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
