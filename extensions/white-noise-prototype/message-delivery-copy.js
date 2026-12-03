/** Keep send confirmations truthful without exposing the active runtime implementation. */
export function messageDeliveryCopy(entry, result) {
  if (result?.queuedDelivery && result.id) {
    return { text: 'Message saved and queued until the group is ready to publish.', error: false }
  }
  if (entry.group?.marmotApp) {
    const noun = entry.attachments.length ? 'attachment' : 'message'
    if (result?.acceptDisposition === 'completion_unknown') {
      return {
        text: `Couldn’t confirm ${noun} delivery. Check the chat before retrying.`,
        error: true
      }
    }
    if (result?.acceptDisposition === 'accepted_pending') {
      return {
        text: `${noun === 'attachment' ? 'Attachment' : 'Message'} queued; delivery is pending.`,
        error: false
      }
    }
    if (result?.acceptDisposition !== 'published') {
      return {
        text: `Delivery status is unavailable. Check the chat before retrying.`,
        error: true
      }
    }
    if (!result.saved) {
      return {
        text: `${noun === 'attachment' ? 'Attachment' : 'Message'} was sent but could not be saved on this device. Refresh the chat before retrying.`,
        error: true
      }
    }
    if (entry.attachments.length) {
      return {
        text: `Attachment sent; ${result.published} relay${result.published === 1 ? '' : 's'} accepted it.`,
        error: false
      }
    }
    return { text: entry.reply ? 'Reply sent.' : 'Message sent.', error: false }
  }
  if (!result?.saved && entry.attachments.length) {
    return { text: 'Couldn’t confirm attachment delivery. Check the chat before retrying.', error: true }
  }
  if (!result?.saved) {
    return { text: `Message sent to ${entry.group.name}, but it could not be saved on this device.`, error: true }
  }
  if (result.acceptDisposition === 'completion_unknown') {
    return {
      text: `Couldn’t confirm ${entry.attachments.length ? 'attachment' : 'message'} delivery. Check the chat before retrying.`,
      error: true
    }
  }
  if (result.acceptDisposition === 'accepted_pending') {
    return {
      text: `${entry.attachments.length ? 'Attachment' : 'Message'} queued; delivery is pending.`,
      error: false
    }
  }
  return {
    text: entry.reply ? 'Reply sent.' : entry.attachments.length ? 'Attachment sent.' : 'Message sent.',
    error: false
  }
}
