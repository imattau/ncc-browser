// How long to wait for relays. One relay that never answers must not hold up the
// others, while a slower relay still gets a short chance to add what only it has.

export const LOOKUP_GRACE = 1500
export const EMPTY_LOOKUP_GRACE = 4000
export const PUBLISH_GRACE = 800

/** Trust relay acceptance only when the response contains an actual boolean true. */
export function anyRelayAccepted(responses) {
  return Object.values(responses || {}).some(response => response?.ok === true)
}

// Asks every relay and merges the events. With `settleEarly`, the answer is returned a
// short grace period after the first relay finishes, with a longer one while nothing
// has been found. Fails only if no relay finished.
export function gatherFromRelays(relays, ask, { settleEarly = false, grace = LOOKUP_GRACE, emptyGrace = EMPTY_LOOKUP_GRACE } = {}) {
  return new Promise((resolve, reject) => {
    const events = new Map()
    const controller = new AbortController()
    let remaining = relays.length
    let answered = 0
    let firstError = null
    let timer = null
    let timerHasEvents = false
    let done = false
    const finish = () => {
      if (done) return
      done = true
      clearTimeout(timer)
      controller.abort()
      if (answered) resolve([...events.values()])
      else reject(firstError || new Error('No relay answered the request.'))
    }
    const wait = () => {
      if (!settleEarly || !answered || done) return
      const hasEvents = events.size > 0
      if (timer !== null && (timerHasEvents || !hasEvents)) return
      clearTimeout(timer)
      timerHasEvents = hasEvents
      timer = setTimeout(finish, hasEvents ? grace : emptyGrace)
    }
    const collect = event => {
      if (done || !event?.id) return
      events.set(event.id, event)
      wait()
    }
    if (!remaining) { finish(); return }
    for (const relay of relays) {
      Promise.resolve()
        .then(() => ask(relay, collect, controller.signal))
        .then(found => {
          answered += 1
          for (const event of found || []) collect(event)
        }, error => { firstError ||= error })
        .finally(() => {
          remaining -= 1
          if (!remaining) finish()
          else wait()
        })
    }
  })
}

// Sends to every relay and reports each one's reply. With `settleEarly`, returns a short
// grace period after the first acceptance. The other relays keep being tried and are
// reported as pending with unknown acceptance until their replies arrive.
export function publishToRelays(relays, publishOne, { settleEarly = false, grace = PUBLISH_GRACE } = {}) {
  return new Promise(resolve => {
    const replies = new Map()
    const outcomes = Object.fromEntries(relays.map(relay => [relay, {
      from: relay,
      ok: null,
      pending: true,
      message: 'No reply yet; publication is still in progress.'
    }]))
    let timer = null
    let done = false
    const finish = () => {
      if (done) return
      done = true
      clearTimeout(timer)
      resolve(outcomes)
    }
    if (!relays.length) { finish(); return }
    for (const relay of relays) {
      Promise.resolve()
        .then(() => publishOne(relay))
        .catch(error => ({ from: relay, ok: false, message: error instanceof Error ? error.message : String(error) }))
        .then(reply => {
          replies.set(relay, reply)
          outcomes[relay] = { ...reply, pending: false }
          if (replies.size === relays.length) finish()
          else if (settleEarly && reply.ok && timer === null) timer = setTimeout(finish, grace)
        })
    }
  })
}
