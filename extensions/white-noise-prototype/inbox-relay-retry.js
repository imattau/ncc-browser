export function createAccountInboxRelayPublisher() {
  const inFlight = new Map()
  return (accountRef, operations) => {
    if (inFlight.has(accountRef)) return inFlight.get(accountRef)
    const publish = Promise.resolve().then(() => operations.republishAccountInboxRelays())
    inFlight.set(accountRef, publish)
    publish.finally(() => {
      if (inFlight.get(accountRef) === publish) inFlight.delete(accountRef)
    }).catch(() => {})
    return publish
  }
}

export function createInboxRelayRetry({ publish, isCurrent, onReady, onFailure, onExhausted, schedule = setTimeout, unschedule = clearTimeout, initialDelayMs = 30_000, maxDelayMs = 300_000, maxAttempts = 5 }) {
  let timer = null
  let generation = 0
  return {
    cancel() {
      generation++
      if (timer !== null) unschedule(timer)
      timer = null
    },
    start(context) {
      this.cancel()
      const currentGeneration = generation
      let attempt = 0
      let delayMs = initialDelayMs
      const run = async () => {
        timer = null
        if (generation !== currentGeneration || !isCurrent(context)) return
        attempt++
        try {
          await publish(context)
          if (generation === currentGeneration && isCurrent(context)) onReady(context)
        } catch (error) {
          if (generation !== currentGeneration || !isCurrent(context)) return
          onFailure(error, context, attempt)
          if (attempt >= maxAttempts) {
            onExhausted(context, attempt)
            return
          }
          timer = schedule(run, delayMs)
          delayMs = Math.min(delayMs * 2, maxDelayMs)
        }
      }
      timer = schedule(run, initialDelayMs)
    }
  }
}
