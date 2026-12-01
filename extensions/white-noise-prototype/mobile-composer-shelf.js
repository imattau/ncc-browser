function node(documentRef, tag, className, text) {
  const element = documentRef.createElement(tag)
  if (className) element.className = className
  if (text !== undefined) element.textContent = text
  return element
}

/** Mount the reply preview and staged-file shelf immediately above the composer. */
export function mountMobileComposerShelf({
  parent,
  before,
  documentRef = globalThis.document,
  onCancelReply = () => {}
} = {}) {
  if (!parent || !before || before.parentElement !== parent || !documentRef) {
    throw new TypeError('The composer shelf needs a parent, composer anchor, and document.')
  }

  const replyPreview = node(documentRef, 'div', 'reply-preview hidden')
  const replyCopy = node(documentRef, 'div')
  const replyTitle = node(documentRef, 'strong', '', 'Replying')
  const replyText = node(documentRef, 'small')
  const cancelReply = node(documentRef, 'button', 'icon-button', '×')
  cancelReply.type = 'button'
  cancelReply.setAttribute('aria-label', 'Cancel reply')
  cancelReply.addEventListener('click', onCancelReply)
  replyCopy.append(replyTitle, replyText)
  replyPreview.append(replyCopy, cancelReply)

  const attachmentTray = node(documentRef, 'div', 'attachment-tray hidden')
  attachmentTray.setAttribute('aria-live', 'polite')
  parent.insertBefore(replyPreview, before)
  parent.insertBefore(attachmentTray, before)

  return {
    setReply(reply) {
      if (!reply) {
        replyTitle.textContent = 'Replying'
        replyText.textContent = ''
        replyPreview.classList.add('hidden')
        return
      }
      replyTitle.textContent = reply.title
      replyText.textContent = reply.text
      replyPreview.classList.remove('hidden')
    },
    setAttachments(files, { formatSize = size => `${size} B`, onRemove = () => {} } = {}) {
      attachmentTray.replaceChildren()
      attachmentTray.classList.toggle('hidden', files.length === 0)
      for (const [index, file] of files.entries()) {
        const chip = node(documentRef, 'div', 'attachment-chip')
        const label = node(documentRef, 'span', '', `${file.name} · ${formatSize(file.size)}`)
        const remove = node(documentRef, 'button', '', '×')
        remove.type = 'button'
        remove.setAttribute('aria-label', `Remove ${file.name}`)
        remove.addEventListener('click', () => onRemove(index))
        chip.append(label, remove)
        attachmentTray.append(chip)
      }
    }
  }
}
