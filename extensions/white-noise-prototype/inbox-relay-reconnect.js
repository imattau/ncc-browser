export function canReconnectInboxRelays({ accountRef, operations, session, connectionAttempt }) {
  return Boolean(accountRef && operations && session && !connectionAttempt)
}

/** Summarize per-relay reconnect outcomes without treating a non-connected response as success. */
export function summarizeInboxRelayReconnect(outcomes, total = outcomes.length) {
  const settled = Array.isArray(outcomes) ? outcomes : []
  const connected = settled.filter(outcome =>
    outcome?.status === 'fulfilled' && outcome.value?.status === 'Connected'
  ).length
  const requestFailures = settled.filter(outcome => outcome?.status === 'rejected').length
  const stillUnavailable = Math.max(0, total - connected - requestFailures)
  return `${connected} of ${total} unavailable inbox relays connected after retry; ${stillUnavailable} remain unavailable and ${requestFailures} reconnect request${requestFailures === 1 ? '' : 's'} failed. Check invitation inbox relays again for a fresh status.`
}
