export const ACCOUNT_RELAY_LOOKUP_TIMEOUT_MS = 6_000

/** Bound relay metadata lookups so onboarding can proceed with configured defaults. */
export async function withRelayLookupTimeout(operation, timeoutMs = ACCOUNT_RELAY_LOOKUP_TIMEOUT_MS) {
  let timer
  try {
    return await Promise.race([
      Promise.resolve().then(operation),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('Relay lookup timed out.')), timeoutMs)
      })
    ])
  } finally {
    clearTimeout(timer)
  }
}
