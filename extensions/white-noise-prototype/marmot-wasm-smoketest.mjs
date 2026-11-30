// First real integration point: proves the Rust/wasm MDK storage stub
// actually loads and runs inside this extension's real Vite/IIFE bundling
// pipeline — the thing the standalone /tmp experiments could never show.
// Deliberately does not touch marmot-entry.js or replace any marmot-ts
// call; this is its own bundle target, wired in parallel.
//
// The wasm binary is embedded as base64 rather than fetched as a separate
// asset, to match this project's existing single-file bundle model (see
// build.mjs: only one .js file is packaged per extension bundle today).
// This was a ~330KB/~441KB (wasm/base64) cost when this file only touched
// the storage layer. Now that it links the real cgka-engine (MLS group
// creation needs the full OpenMLS ratchet-tree/HPKE/ciphersuite stack, not
// just storage), the wasm binary alone is ~6.7MB and this bundle is ~9MB.
// Embedding that as inline base64 text in the extension's single JS file
// is no longer a minor inefficiency to reconsider eventually — at this
// size it's the thing that has to change before any of this leaves
// smoke-test territory. See the crate's README.
import { initSync, MarmotStorageHandle } from './marmot-wasm/pkg/marmot_wasm.js'
import { MARMOT_WASM_BASE64 } from './marmot-wasm/pkg/marmot_wasm_bg.wasm.base64.mjs'

function base64ToBytes(base64) {
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

let handle = null

export function initMarmotWasmSmokeTest() {
  if (!handle) {
    initSync({ module: base64ToBytes(MARMOT_WASM_BASE64) })
    handle = new MarmotStorageHandle()
  }
  return handle
}

export async function runMarmotWasmSmokeTest() {
  const storage = initMarmotWasmSmokeTest()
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
  initSync({ module: base64ToBytes(MARMOT_WASM_BASE64) })
  const storage = new MarmotStorageHandle()
  const engine = storage.into_engine()
  const groupId = await engine.create_group('smoke-test group')
  return { groupId, liveGroupIds: engine.live_group_ids_hex() }
}
