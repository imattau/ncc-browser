/** Keep the send confirmation aligned with the MarmotApp acceptance disposition. */
export function messageDeliveryCopy(entry, result) {
  if (result?.queuedDelivery && result.id) {
    return { text: 'Message saved and queued until the group is ready to publish.', error: false }
  }
  if (entry.group?.marmotApp) {
    const noun = entry.attachments.length ? 'attachment' : 'message'
    if (result?.acceptDisposition === 'completion_unknown') {
      return {
        text: `MarmotApp could not confirm ${noun} delivery. Check the chat before retrying.`,
        error: true
      }
    }
    if (result?.acceptDisposition === 'accepted_pending') {
      return {
        text: `${noun === 'attachment' ? 'Attachment' : 'Message'} accepted by MarmotApp; relay delivery is pending.`,
        error: false
      }
    }
    if (result?.acceptDisposition !== 'published') {
      return {
        text: `MarmotApp returned an unrecognized ${noun} delivery status. Check the chat before retrying.`,
        error: true
      }
    }
    if (!result.saved) {
      return {
        text: `MarmotApp confirmed ${noun} publication but returned no local message id. Refresh the chat before retrying.`,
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
    return { text: 'MarmotApp did not return a message id. Check the chat before retrying.', error: true }
  }
  if (!result?.saved) {
    return { text: `Message sent to ${entry.group.name}, but it could not be saved on this device.`, error: true }
  }
  if (result.acceptDisposition === 'completion_unknown') {
    return {
      text: `MarmotApp could not confirm ${entry.attachments.length ? 'attachment' : 'message'} delivery. Check the chat before retrying.`,
      error: true
    }
  }
  if (result.acceptDisposition === 'accepted_pending') {
    return {
      text: `${entry.attachments.length ? 'Attachment' : 'Message'} saved; relay delivery is pending.`,
      error: false
    }
  }
  return {
    text: entry.reply ? 'Reply sent.' : entry.attachments.length ? 'Attachment sent.' : 'Message sent.',
    error: false
  }
}
