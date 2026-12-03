import { createMobileAuthorPart, createMobileTimePart } from './mobile-timeline-ui.js'

/** Compose the shared timeline bubble and delegate protocol-backed content/actions to the shell. */
export function createMobileMessageItem(rumor, history, group, {
  documentRef = globalThis.document,
  selfPubkey,
  startsRun = true,
  showName = false,
  showAvatar = false,
  selectionMode = false,
  selected = false,
  onSelectionChange = () => {},
  onSelectionToolbarUpdate = () => {},
  getProfile = () => null,
  formatPubkey = value => String(value || ''),
  setAvatar = () => {},
  projectPollView = () => null,
  renderPoll = () => {},
  renderReplyContext = () => {},
  renderContactCard = () => false,
  visibleChatContent = value => String(value || ''),
  isUnconfirmed = () => false,
  onDiscardFailedSend = () => {},
  selectReplyTarget = () => {},
  getMediaAttachmentOutcomes = () => [],
  renderAttachments = () => {},
  reactionSummary = () => [],
  renderReactions = () => {}
} = {}) {
  const parts = showName || showAvatar ? [createMobileAuthorPart(rumor.pubkey, {
    documentRef,
    getProfile,
    selfPubkey,
    formatPubkey,
    setAvatar,
    showName,
    showAvatar
  })] : []

  if (selectionMode && rumor.kind === 9 && !rumor.deleted && !rumor.invalidated) {
    parts.unshift({ name: 'selection', signature: 'selectable', render: (wrapper, row) => {
      const label = documentRef.createElement('label')
      label.className = 'message-selection-control'
      const checkbox = documentRef.createElement('input')
      checkbox.type = 'checkbox'
      checkbox.checked = selected
      checkbox.setAttribute('aria-label', `Select message from ${formatPubkey(rumor.pubkey)}`)
      row.setAttribute('aria-selected', String(checkbox.checked))
      checkbox.addEventListener('change', () => {
        onSelectionChange(checkbox.checked, rumor.id)
        row.classList.toggle('message-selected', checkbox.checked)
        row.setAttribute('aria-selected', String(checkbox.checked))
        onSelectionToolbarUpdate()
      })
      label.append(checkbox)
      wrapper.append(label)
    } })
  }

  if (rumor.kind === 1068) {
    const pollView = projectPollView(rumor, history, selfPubkey)
    parts.push({ name: 'poll', signature: pollView.signature, render: wrapper => renderPoll(wrapper, rumor, group, pollView) })
  } else {
    const replyTag = (rumor.tags || []).find(tag => tag[0] === 'q')
    if (replyTag) {
      const found = history.some(item => item.id === replyTag[1])
      parts.push({ name: 'quote', signature: String(found), render: wrapper => renderReplyContext(wrapper, rumor, history) })
    }
    parts.push({ name: 'content', signature: '', render: wrapper => {
      if (rumor.deleted) {
        const deleted = documentRef.createElement('p')
        deleted.className = 'message-state'
        deleted.textContent = 'Message deleted'
        wrapper.append(deleted)
        return
      }
      if (rumor.invalidated) {
        const invalidated = documentRef.createElement('p')
        invalidated.className = 'message-state'
        invalidated.textContent = 'This message did not reach the group.'
        wrapper.append(invalidated)
        if (rumor.invalidationStatus === 'local_publish_failed' && group?.marmotApp) {
          const discard = documentRef.createElement('button')
          discard.type = 'button'
          discard.className = 'message-action'
          discard.textContent = 'Discard failed send'
          discard.addEventListener('click', () => onDiscardFailedSend(rumor, group))
          wrapper.append(discard)
        }
        return
      }
      if (renderContactCard(wrapper, rumor)) return
      const content = documentRef.createElement('p')
      content.textContent = visibleChatContent(rumor.content)
      wrapper.append(content)
    } })
  }

  parts.push(createMobileTimePart(rumor.created_at, { documentRef }))
  if (isUnconfirmed(rumor.id)) {
    parts.push({ name: 'delivery', signature: '', render: wrapper => {
      const status = documentRef.createElement('small')
      status.className = 'pending-status delivery-unconfirmed'
      status.textContent = 'Not confirmed by any relay. It may not have been delivered.'
      wrapper.append(status)
    } })
  }
  if (rumor.kind === 9 && !rumor.deleted && !rumor.invalidated) {
    parts.push({ name: 'reply', signature: '', render: wrapper => {
      const reply = documentRef.createElement('button')
      reply.type = 'button'
      reply.className = 'message-action'
      reply.textContent = 'Reply'
      reply.addEventListener('click', () => selectReplyTarget(rumor))
      wrapper.append(reply)
    } })
  }
  if (!rumor.deleted && !rumor.invalidated && getMediaAttachmentOutcomes(rumor.tags || []).length) {
    // Keep media nodes stable so refreshes do not interrupt downloads or playback.
    parts.push({ name: 'media', signature: '', render: (wrapper, row) => renderAttachments(wrapper, row, rumor, group) })
  }
  if (!rumor.deleted && !rumor.invalidated) {
    const reactions = reactionSummary(rumor, history, group)
    parts.push({ name: 'reactions', signature: JSON.stringify(reactions), render: wrapper => renderReactions(wrapper, rumor, history, group) })
  }

  const ownMessage = rumor.pubkey.toLowerCase() === selfPubkey.toLowerCase()
  return {
    key: rumor.id,
    className: `message-bubble ${ownMessage ? 'own-message' : 'received-message'}${startsRun ? '' : ' message-grouped'}${selected ? ' message-selected' : ''}`,
    parts
  }
}
