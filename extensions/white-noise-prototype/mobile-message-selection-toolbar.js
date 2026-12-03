/** Mount and render the mobile message-selection toolbar; selection and action policy stay in the sidebar. */
export function mountMobileMessageSelectionToolbar(parent, documentRef = globalThis.document) {
  const template = documentRef.createElement('template')
  template.innerHTML = `<button id="exitMessageSelection" class="icon-button" type="button" aria-label="Cancel message selection">×</button>
    <strong id="selectedMessageCount" aria-live="polite">0 selected</strong>
    <button id="copySelectedMessages" class="secondary" type="button" disabled>Copy</button>
    <button id="forwardSelectedMessages" class="secondary hidden" type="button" disabled>Forward</button>
    <button id="infoSelectedMessage" class="secondary hidden" type="button" disabled>Info</button>
    <button id="saveSelectedAttachments" class="secondary hidden" type="button" disabled>Save</button>
    <button id="replyToSelectedMessage" class="secondary hidden" type="button" disabled>Reply</button>
    <button id="deleteSelectedMessages" class="secondary hidden" type="button" disabled>Delete</button>`
  parent.setAttribute('role', 'toolbar')
  parent.setAttribute('aria-label', 'Selected messages')
  parent.replaceChildren(template.content)
  return {
    toolbar: parent,
    header: documentRef.getElementById('conversationHeader'),
    count: parent.querySelector('#selectedMessageCount'),
    copy: parent.querySelector('#copySelectedMessages'),
    forward: parent.querySelector('#forwardSelectedMessages'),
    info: parent.querySelector('#infoSelectedMessage'),
    save: parent.querySelector('#saveSelectedAttachments'),
    reply: parent.querySelector('#replyToSelectedMessage'),
    delete: parent.querySelector('#deleteSelectedMessages')
  }
}

export function renderMobileMessageSelectionToolbar(elements, {
  count,
  active,
  canCopy,
  canForward,
  canInspect,
  canSaveAttachments,
  canReply,
  canDelete = false
}) {
  elements.count.textContent = `${count} selected`
  elements.copy.disabled = !canCopy
  elements.forward.classList.toggle('hidden', !canForward)
  elements.forward.disabled = !canForward
  elements.info.classList.toggle('hidden', !canInspect)
  elements.info.disabled = !canInspect
  elements.save.classList.toggle('hidden', !canSaveAttachments)
  elements.save.disabled = !canSaveAttachments
  elements.reply.classList.toggle('hidden', !canReply)
  elements.reply.disabled = !canReply
  elements.delete.classList.toggle('hidden', !canDelete)
  elements.delete.disabled = !canDelete
  elements.toolbar.classList.toggle('hidden', !active)
  elements.header.classList.toggle('hidden', active)
}

/** Render the selected-message detail fields from a shell-prepared view model. */
export function renderMobileSelectedMessageInfo(elements, {
  content,
  sender,
  timeLabel,
  timeText,
  messageId,
  expiry = null,
}) {
  elements.content.textContent = content || 'No text content'
  elements.sender.textContent = sender
  elements.timeLabel.textContent = timeLabel
  elements.time.textContent = timeText
  elements.id.textContent = messageId
  const showExpiry = typeof expiry === 'string' && expiry.length > 0
  elements.expiryRow.classList.toggle('hidden', !showExpiry)
  if (showExpiry) elements.expiry.textContent = expiry
}
