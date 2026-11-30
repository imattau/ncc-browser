// First real integration point: proves the Rust/wasm MDK storage stub
// actually loads and runs inside this extension's real Vite/IIFE bundling
// pipeline — the thing the standalone /tmp experiments could never show.
// Deliberately does not touch marmot-entry.js or replace any marmot-ts
// call; this is its own bundle target, wired in parallel.
//
// Vite emits the WebAssembly binary as a separate asset. Keep this smoke
// target aligned with the extension package layout instead of embedding the
// large binary as base64 in a JavaScript bundle.
import init, { MarmotStorageHandle } from './marmot-wasm/pkg/marmot_wasm.js'

let handle = null
let initialization = null

export async function initMarmotWasmSmokeTest() {
  initialization ??= init()
  await initialization
  handle ??= new MarmotStorageHandle()
  return handle
}

export async function runMarmotWasmSmokeTest() {
  const storage = await initMarmotWasmSmokeTest()
  await storage.hydrate()
  return storage.list_group_ids_hex()
}

/// Proves the real engine, not just storage CRUD: consumes a fresh
/// storage handle into a real `Engine`, creates a bare MLS group through
/// it, and confirms the engine itself now reports that group as live.
/// Deliberately skips `hydrate()` — this is about the engine, not the
/// IndexedDB mirror (already covered by `runMarmotWasmSmokeTest`), and
/// `hydrate()` needs a real `window`/`indexedDB`, which a plain Node
/// harness doesn't have.
export async function runMarmotEngineSmokeTest() {
  initialization ??= init()
  await initialization
  const storage = new MarmotStorageHandle()
  const engine = storage.into_ephemeral_engine_for_smoke()
  const groupId = await engine.create_group('smoke-test group')
  return { groupId, liveGroupIds: engine.live_group_ids_hex() }
}
