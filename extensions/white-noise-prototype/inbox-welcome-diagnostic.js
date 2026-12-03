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
    let report
    try {
      report = await nostr.requestEventsReport(inboxRelays, filter)
    } catch (error) {
      const reason = typeof error?.code === 'string' ? error.code : 'query_failed'
      return {
        ...summarizeInboxGiftWraps([], recipientPubkey),
        relayReport: {
          asked: inboxRelays.length,
          answered: 0,
          unanswered: inboxRelays.length,
          unansweredRelays: [...inboxRelays],
          failures: inboxRelays.map(url => ({ url, reason }))
        }
      }
    }
    const summary = summarizeInboxGiftWraps(report?.events, recipientPubkey)
    const asked = Number.isSafeInteger(report?.asked) && report.asked >= 0 ? report.asked : null
    const answered = Number.isSafeInteger(report?.answered) && report.answered >= 0 ? report.answered : null
    const unansweredRelays = Array.isArray(report?.unanswered)
      ? report.unanswered.filter(relay => typeof relay === 'string')
      : []
    const failures = Array.isArray(report?.failures)
      ? report.failures.filter(item => typeof item?.url === 'string' && typeof item?.reason === 'string')
      : []
    return {
      ...summary,
      relayReport: asked === null || answered === null
        ? null
        : {
            asked,
            answered,
            unanswered: Math.max(unansweredRelays.length, asked - answered),
            unansweredRelays,
            failures
          }
    }
  }

  try {
    const events = await nostr.requestEvents(inboxRelays, [filter])
    return { ...summarizeInboxGiftWraps(events, recipientPubkey), relayReport: null }
  } catch {
    return {
      ...summarizeInboxGiftWraps([], recipientPubkey),
      relayReport: {
        asked: inboxRelays.length,
        answered: 0,
        unanswered: inboxRelays.length,
        unansweredRelays: [...inboxRelays],
        failures: inboxRelays.map(url => ({ url, reason: 'query_failed' }))
      }
    }
  }
}

export function canCheckInboxRelays({ accountRef, session, connectionAttempt }) {
  return Boolean(accountRef && session && !connectionAttempt)
}

/** Keep the inbox-check hint aligned with account/session readiness. */
export function inboxCheckAvailabilityMessage({ accountRef, session, connectionAttempt, currentMessage = '' }) {
  if (!accountRef) return 'Connect an account to check its invitation inbox relays.'
  if (!session) return 'Finish account setup and connect before checking inbox relay delivery.'
  if (connectionAttempt) return 'Wait for account connection to finish before checking inbox relays.'
  if ([
    'Connect an account to check its invitation inbox relays.',
    'Finish account setup and connect before checking inbox relay delivery.',
    'Wait for account connection to finish before checking inbox relays.'
  ].includes(currentMessage)) return 'Check recent delivery to this account’s invitation inbox relays.'
  return null
}
