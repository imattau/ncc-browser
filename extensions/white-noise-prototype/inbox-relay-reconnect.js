export function canReconnectInboxRelays({ accountRef, operations, session, connectionAttempt }) {
  return Boolean(accountRef && operations && session && !connectionAttempt)
}

/** Keep optional Inbox-check projections from hiding the required relay-health result. */
export async function loadInboxRelayCheck({
  getHealth,
  getOverview,
  getInboxRelays,
  healthTimeoutMs = 15_000,
  optionalReadTimeoutMs = 10_000
}) {
  const withinTimeout = (read, timeoutMs, label) => {
    let timer
    return Promise.race([
      Promise.resolve().then(read),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out`)), timeoutMs)
      })
    ]).finally(() => clearTimeout(timer))
  }
  const health = await withinTimeout(getHealth, healthTimeoutMs, 'Inbox relay health check')
  const [overviewResult, inboxRelaysResult] = await Promise.allSettled([
    withinTimeout(getOverview, optionalReadTimeoutMs, 'Invitation overview read'),
    withinTimeout(getInboxRelays, optionalReadTimeoutMs, 'Inbox declaration read')
  ])
  const overviewAvailable = overviewResult.status === 'fulfilled' &&
    overviewResult.value !== null && typeof overviewResult.value === 'object' && !Array.isArray(overviewResult.value)
  return {
    health,
    overview: overviewAvailable ? overviewResult.value : null,
    overviewAvailable,
    persistedInboxRelays: inboxRelaysResult.status === 'fulfilled' ? inboxRelaysResult.value : null,
    persistedInboxRelaysAvailable: inboxRelaysResult.status === 'fulfilled' && Array.isArray(inboxRelaysResult.value)
  }
}

/** Fence async Inbox relay operations to the exact account session and facade that started them. */
export function isCurrentInboxRelayOperation({
  accountRef,
  operations,
  session,
  currentAccountRef,
  currentOperations,
  currentSession
}) {
  return Boolean(accountRef && operations && session &&
    currentAccountRef === accountRef && currentOperations === operations && currentSession === session)
}

/** Offer reconnect when either relay health or a host-side request sees an outage. */
export function shouldOfferInboxRelayReconnect({ rows, relayReport }) {
  return selectUnavailableInboxRelays(rows, relayReport).length > 0
}

export function selectUnavailableInboxRelays(rows, relayReport) {
  const unanswered = new Set((Array.isArray(relayReport?.unansweredRelays) ? relayReport.unansweredRelays : [])
    .map(value => String(value).trim()).filter(Boolean))
  return (Array.isArray(rows) ? rows : []).filter(row =>
    (Array.isArray(row?.roles) ? row.roles : []).includes('Inbox') &&
    typeof row?.url === 'string' &&
    (row.liveness === 'Offline' || unanswered.has(row.url))
  )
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
