/** Adapt the NCC host's authenticated RelayPool request API to the relay fanout. */
export function createRelayRequester({ requestEvents }) {
  if (typeof requestEvents !== 'function') throw new TypeError('The NCC relay request API is required.')

  return async function relayRequest(url, filters, onEvent = () => {}, signal = null) {
    if (signal?.aborted) throw new Error(`Relay request cancelled: ${url}`)
    const received = await requestEvents([url], filters)
    if (signal?.aborted) throw new Error(`Relay request cancelled: ${url}`)
    const events = new Map()
    for (const event of received || []) {
      if (!event?.id || events.has(event.id)) continue
      events.set(event.id, event)
      onEvent(event)
    }
    return [...events.values()]
  }
}
