export const MAX_MESSAGE_ATTACHMENTS = 10
export const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024
export const MAX_COMPATIBILITY_ENCRYPTED_ATTACHMENT_BYTES = 25 * 1024 * 1024
export const MEDIA_ENCRYPTION_OVERHEAD_BYTES = 16
// The compatibility WASM uploader limits encrypted bytes, including this tag.
export const MAX_COMPATIBILITY_ATTACHMENT_BYTES = MAX_COMPATIBILITY_ENCRYPTED_ATTACHMENT_BYTES - MEDIA_ENCRYPTION_OVERHEAD_BYTES
export const MAX_MESSAGE_ATTACHMENT_BYTES = 25 * 1024 * 1024
export const INVALID_ATTACHMENT_NAME_NOTICE = 'One attachment has an invalid file name.'
export const ATTACHMENT_LIMIT_NOTICE = 'Choose up to 10 non-empty files, 25 MB each and 25 MB total per message.'

export function attachmentSelectionNotice(selection) {
  if (!selection?.rejected?.length) return null
  return selection.invalidNames?.length ? INVALID_ATTACHMENT_NAME_NOTICE : ATTACHMENT_LIMIT_NOTICE
}

export function isAttachmentSelectionNotice(value) {
  return value === INVALID_ATTACHMENT_NAME_NOTICE || value === ATTACHMENT_LIMIT_NOTICE
}

export function isValidAttachmentFileName(name) {
  if (typeof name !== 'string' || !name.length || name.includes('\0')) return false
  const encoded = new TextEncoder().encode(name)
  if (encoded.length > 255) return false
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(encoded) === name
}

export function selectAttachmentsWithinBudget(existing, incoming, maxAttachmentBytes = MAX_ATTACHMENT_BYTES) {
  const accepted = [...(existing || [])]
  const rejected = []
  const invalidNames = []
  let total = accepted.reduce((sum, file) => sum + file.size, 0)
  for (const file of incoming || []) {
    if (!isValidAttachmentFileName(file.name)) {
      rejected.push(file)
      invalidNames.push(file)
      continue
    }
    if (accepted.length >= MAX_MESSAGE_ATTACHMENTS || file.size <= 0 || file.size > maxAttachmentBytes ||
      total + file.size > MAX_MESSAGE_ATTACHMENT_BYTES) {
      rejected.push(file)
      continue
    }
    accepted.push(file)
    total += file.size
  }
  return { accepted, rejected, invalidNames, totalBytes: total }
}

export function attachmentLimitError(files, maxAttachmentBytes = MAX_ATTACHMENT_BYTES) {
  if (!Array.isArray(files) || !files.length) return null
  if (files.some(file => !isValidAttachmentFileName(file.name))) return 'One attachment has an invalid file name.'
  if (files.length > MAX_MESSAGE_ATTACHMENTS) return 'Choose up to 10 attachments per message.'
  if (files.some(file => file.size <= 0)) return 'Empty attachments cannot be sent.'
  if (files.some(file => file.size > maxAttachmentBytes)) return 'Each attachment must be 25 MB or smaller.'
  if (files.reduce((total, file) => total + file.size, 0) > MAX_MESSAGE_ATTACHMENT_BYTES) {
    return 'Attachments must total 25 MB or less per message.'
  }
  return null
}
