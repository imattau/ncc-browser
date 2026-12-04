const REJECTION_LABELS = {
  invalid_structure: 'incomplete attachment data',
  unsupported_format: 'unsupported attachment format',
  missing_field: 'missing attachment details',
  duplicate_field: 'duplicate attachment details',
  malformed_field: 'invalid attachment data'
}

/** Render attachment warnings and previews; callers own download and cache operations. */
export function renderMobileMessageAttachments(area, outcomes, readyEntries, {
  documentRef = globalThis.document,
  onLoad = () => {},
  onAutoLoad = () => {}
} = {}) {
  const accepted = outcomes.filter(outcome => outcome.kind === 'accepted')
  const rejected = outcomes.filter(outcome => outcome.kind === 'rejected')
  if (rejected.length) {
    const warning = documentRef.createElement('p')
    warning.className = 'attachment-warning'
    warning.setAttribute('role', 'status')
    warning.textContent = rejected.map(outcome => `Attachment ${outcome.attachmentIndex + 1}: ${REJECTION_LABELS[outcome.rejection.kind] || 'could not be read'}.`).join(' ')
    area.append(warning)
  }
  if (!accepted.length) return null

  const content = documentRef.createElement('div')
  content.className = 'attachment-content'
  for (const entry of readyEntries) if (entry) appendPreview(content, entry, documentRef)
  area.append(content)

  const loadWarning = documentRef.createElement('p')
  loadWarning.className = 'attachment-warning attachment-load-warning'
  loadWarning.setAttribute('role', 'status')
  loadWarning.hidden = true
  area.append(loadWarning)

  const button = documentRef.createElement('button')
  button.type = 'button'
  button.className = 'attachment-download secondary'
  const loaded = readyEntries.every(Boolean)
  button.textContent = loaded ? 'Reload attachments' : `Load ${accepted.length === 1 ? accepted[0].attachment.filename : `${accepted.length} attachments`}`
  button.addEventListener('click', () => onLoad({ button, content, accepted }))
  area.append(button)
  return {
    button,
    content,
    accepted,
    setLoadFailure(failed) {
      loadWarning.hidden = !failed
      loadWarning.textContent = failed ? 'Some attachments could not be loaded. Select Retry attachments to try again.' : ''
      button.textContent = failed ? 'Retry attachments' : 'Reload attachments'
    },
    shouldAutoLoad: accepted.some(({ attachment }) => attachment.mediaType.startsWith('image/') || attachment.mediaType.startsWith('video/')) && !loaded,
    onAutoLoad
  }
}

export function appendMobileAttachmentPreview(row, entry, documentRef = globalThis.document) {
  appendPreview(row, entry, documentRef)
}

function appendPreview(row, entry, documentRef) {
  const { url, attachment } = entry
  if (attachment.mediaType.startsWith('audio/')) {
    const audio = documentRef.createElement('audio')
    audio.src = url
    audio.controls = true
    audio.preload = 'metadata'
    audio.setAttribute('aria-label', attachment.filename)
    audio.className = 'attachment-audio'
    const previewError = createPreviewError(attachment, documentRef)
    audio.addEventListener('error', () => { previewError.hidden = false })
    const save = documentRef.createElement('a')
    save.href = url
    save.download = attachment.filename
    save.className = 'attachment-file'
    save.textContent = `Save ${attachment.filename}`
    row.append(audio, previewError, save)
    return
  }
  if (attachment.mediaType.startsWith('video/')) {
    const video = documentRef.createElement('video')
    video.src = url
    video.controls = true
    video.preload = 'metadata'
    video.setAttribute('aria-label', attachment.filename)
    video.className = 'attachment-video'
    const previewError = createPreviewError(attachment, documentRef)
    video.addEventListener('error', () => { previewError.hidden = false })
    const caption = documentRef.createElement('span')
    caption.className = 'attachment-file'
    caption.textContent = attachment.filename
    const save = documentRef.createElement('a')
    save.href = url
    save.download = attachment.filename
    save.className = 'attachment-file'
    save.textContent = 'Save video'
    row.append(video, caption, previewError, save)
    return
  }
  const link = documentRef.createElement('a')
  link.href = url
  link.download = attachment.filename
  link.className = 'attachment-file'
  if (attachment.mediaType.startsWith('image/')) {
    const img = documentRef.createElement('img')
    img.src = url
    img.alt = attachment.filename
    img.loading = 'lazy'
    img.addEventListener('error', () => {
      const previewError = createPreviewError(attachment, documentRef)
      previewError.hidden = false
      img.replaceWith(previewError)
    })
    link.append(img)
  } else link.textContent = `${attachment.filename} · ${attachment.mediaType} · click to save`
  row.append(link)
}

function createPreviewError(attachment, documentRef) {
  const message = documentRef.createElement('span')
  message.className = 'attachment-preview-error'
  message.setAttribute('role', 'status')
  message.textContent = `Preview unavailable · ${attachment.filename}`
  message.hidden = true
  return message
}
