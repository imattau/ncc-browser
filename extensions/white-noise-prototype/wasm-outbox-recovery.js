import { anyRelayAccepted } from './relay-wait.js'

/** Advance groups after a relay reconnect so Rust can regenerate durable sends. */
export async function drainQueuedWasmOutbound(engine, publish, isActive = () => true) {
  if (!engine || typeof engine.list_groups_json !== 'function' || typeof engine.advance_convergence_json !== 'function') {
    throw new TypeError('A WASM engine with group listing and convergence operations is required.')
  }
  if (typeof publish !== 'function' || typeof isActive !== 'function') {
    throw new TypeError('WASM outbox publication and activity callbacks are required.')
  }

  const groups = JSON.parse(await engine.list_groups_json())
  if (!Array.isArray(groups)) throw new TypeError('The WASM engine returned an invalid group list.')
  for (const group of groups) {
    if (!group || group.disbanded || group.removed || group.unrecoverable) continue
    if (!isActive()) return
    const results = JSON.parse(await engine.advance_convergence_json(JSON.stringify(group.id)))
    if (!Array.isArray(results)) throw new TypeError('The WASM engine returned invalid convergence results.')
    for (const result of results) {
      if (!isActive()) return
      await publish(result, group)
    }
  }
}

/** Publish a regenerated application event and settle its durable MDK outbox intent. */
export async function publishWasmApplicationMessage(engine, messageId, appEventId, event, publish) {
  if (!engine || typeof publish !== 'function') {
    throw new TypeError('A WASM engine and application-event publisher are required.')
  }
  const responses = await publish(event)
  const accepted = anyRelayAccepted(responses)
  let queuedDelivery
  if (typeof messageId === 'string' && messageId) {
    if (typeof engine.regenerated_queued_intent_for_message_json !== 'function') {
      throw new TypeError('The WASM engine is missing its regenerated-intent lookup.')
    }
    const queued = JSON.parse(await engine.regenerated_queued_intent_for_message_json(JSON.stringify(messageId)))
    if (queued !== null) {
      if (!Array.isArray(queued) || queued.length !== 2) {
        throw new TypeError('The WASM engine returned an invalid queued-intent mapping.')
      }
      const [groupId, intentId] = queued
      if (accepted) {
        await engine.confirm_queued_outbound_intent_json(JSON.stringify(intentId))
      } else {
        await engine.retry_queued_outbound_intent_json(JSON.stringify(groupId), JSON.stringify(intentId))
      }
      queuedDelivery = { appEventId, accepted }
    }
  }
  return { responses, accepted, ...(queuedDelivery ? { queuedDelivery } : {}) }
}
