import { createMobileDaySeparatorItem, createMobilePendingMessageItem } from './mobile-timeline-ui.js'
import { localDayKey, messagesShareSenderRun, transcriptSenderDecoration, usesDirectTranscriptChrome } from './timeline-presentation.js'

/** Project the mobile conversation timeline; the sidebar supplies account-backed row renderers and actions. */
export function projectMobileTimeline({
  allHistory,
  history,
  group,
  selfPubkey,
  query = '',
  getMediaAttachments = () => [],
  sendingIds = new Set(),
  pending = [],
  isExpiredHistory = false,
  createMessageItem,
  onMovePendingToComposer,
  onDiscardPending,
  documentRef = globalThis.document
}) {
  const visibleHistory = history.filter(rumor => rumor.kind === 9 || rumor.kind === 1068)
  const matches = visibleHistory.filter(rumor => !query || rumor.content.toLowerCase().includes(query) ||
    (rumor.tags || []).some(tag => tag[0] === 'option' && String(tag[2] || '').toLowerCase().includes(query)) ||
    getMediaAttachments(rumor.tags || []).some(item => item.filename.toLowerCase().includes(query)))
  const orderedMatches = [...matches].sort((left, right) =>
    Number(left.created_at ?? 0) - Number(right.created_at ?? 0) || String(left.id || '').localeCompare(String(right.id || ''))
  ).filter(rumor => query || !sendingIds.has(rumor.id))
  const items = []
  let previousDay = null
  for (let index = 0; index < orderedMatches.length; index += 1) {
    const rumor = orderedMatches[index]
    const previous = orderedMatches[index - 1]
    const day = new Date(rumor.created_at * 1000)
    const dayKey = localDayKey(day)
    if (dayKey !== previousDay) items.push(createMobileDaySeparatorItem(day, documentRef))
    const next = orderedMatches[index + 1]
    const sameSenderAsOlder = messagesShareSenderRun(previous, rumor)
    const sameSenderAsNewer = messagesShareSenderRun(rumor, next)
    const sender = transcriptSenderDecoration({
      isDirect: usesDirectTranscriptChrome(group),
      mine: rumor.pubkey.toLowerCase() === selfPubkey.toLowerCase(),
      sameSenderAsOlder,
      sameSenderAsNewer
    })
    items.push(createMessageItem(rumor, history, group, { ...sender, startsRun: !sameSenderAsOlder }))
    previousDay = dayKey
  }
  if (!query) items.push(...pending.map(entry => createMobilePendingMessageItem(entry, {
    onMoveToComposer: onMovePendingToComposer,
    onDiscard: onDiscardPending,
    documentRef
  })))
  if (!items.length) {
    const text = query ? 'No messages match this search.' : isExpiredHistory
      ? 'No messages remain under this group’s disappearing-message timer.'
      : 'No messages yet. Messages are end-to-end encrypted.'
    items.push({ key: 'empty', className: 'message-empty', parts: [{ name: 'text', signature: text, render: wrapper => {
      const empty = documentRef.createElement('p')
      empty.className = 'field-hint'
      empty.textContent = text
      wrapper.append(empty)
    } }] })
  }
  return { items, visibleHistory, orderedMatches }
}
