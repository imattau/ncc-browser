// First real integration point: proves the Rust/wasm MDK storage stub
// actually loads and runs inside this extension's real Vite/IIFE bundling
// pipeline — the thing the standalone /tmp experiments could never show.
// Deliberately does not touch marmot-entry.js or replace any marmot-ts
// call; this is its own bundle target, wired in parallel.
//
// The wasm binary is embedded as base64 rather than fetched as a separate
// asset, to match this project's existing single-file bundle model (see
// build.mjs: only one .js file is packaged per extension bundle today). At
// ~330KB of wasm -> ~441KB of base64 text, that cost is real and worth
// reconsidering before this goes beyond a smoke test — a real integration
// should probably ship the .wasm as its own web-accessible resource
// instead and pay the one-time fetch/compile cost, not inflate every load
// of marmot.bundle.js by nearly half a megabyte of text.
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
