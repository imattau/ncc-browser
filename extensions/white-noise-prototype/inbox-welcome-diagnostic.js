/** Summarize addressed gift wraps without retaining or exposing their payloads. */
export function summarizeInboxGiftWraps(events, recipientPubkey) {
  const recipient = String(recipientPubkey || '').toLowerCase()
  if (!/^[0-9a-f]{64}$/.test(recipient)) return { count: 0, latestCreatedAt: null }
  let count = 0
  let latestCreatedAt = null
  for (const event of events || []) {
    if (event?.kind !== 1059 || !Array.isArray(event.tags)) continue
    if (!event.tags.some(tag => tag?.[0] === 'p' && String(tag[1] || '').toLowerCase() === recipient)) continue
    if (!Number.isSafeInteger(event.created_at) || event.created_at < 0) continue
    count += 1
    latestCreatedAt = latestCreatedAt === null ? event.created_at : Math.max(latestCreatedAt, event.created_at)
  }
  return { count, latestCreatedAt }
}

/** Query each inbox relay independently when the host supports answer reporting. */
export async function queryInboxGiftWrapSummary(nostr, inboxRelays, recipientPubkey, since) {
  const filter = {
    kinds: [1059],
    '#p': [recipientPubkey],
    since,
    limit: 100
  }

  if (typeof nostr?.requestEventsReport === 'function') {
    const report = await nostr.requestEventsReport(inboxRelays, filter)
    const summary = summarizeInboxGiftWraps(report?.events, recipientPubkey)
    const asked = Number.isSafeInteger(report?.asked) && report.asked >= 0 ? report.asked : null
    const answered = Number.isSafeInteger(report?.answered) && report.answered >= 0 ? report.answered : null
    return {
      ...summary,
      relayReport: asked === null || answered === null
        ? null
        : { asked, answered, unanswered: Array.isArray(report?.unanswered) ? report.unanswered.length : Math.max(0, asked - answered) }
    }
  }

  const events = await nostr.requestEvents(inboxRelays, [filter])
  return { ...summarizeInboxGiftWraps(events, recipientPubkey), relayReport: null }
}

export function canCheckInboxRelays({ accountRef, session, connectionAttempt }) {
  return Boolean(accountRef && session && !connectionAttempt)
}
