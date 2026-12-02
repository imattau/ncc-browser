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
