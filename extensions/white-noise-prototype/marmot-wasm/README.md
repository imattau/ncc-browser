# marmot-wasm

Experimental: the Rust MDK (`cgka-engine`/`cgka-traits`, pinned via git to a
specific commit) compiled to WebAssembly, as a possible future replacement
for the `@internet-privacy/marmot-ts` TypeScript library this extension uses
today. **Not wired into the real extension yet** — `marmot-entry.js` still
uses `marmot-ts` exclusively.

## What's here

- `src/lib.rs` / `src/idb.rs`: a `StorageProvider` implementation (just
  `GroupStorage`, `MessageStorage`, `CommittedRosterStorage` so far — every
  other required sub-trait is still `unimplemented!()`) backed by an
  in-memory cache with a best-effort async IndexedDB mirror, plus a minimal
  `MarmotStorageHandle` wasm-bindgen class exposing it to JS.
- `../marmot-wasm-smoketest.mjs` + `../vite.config.marmot-wasm-smoketest.mjs`:
  a standalone bundle target (parallel to the real `vite.config.mjs`) that
  proves this crate's wasm output actually loads and runs inside this
  project's real Vite/IIFE bundling pipeline. Verified: `npx vite build
  --config vite.config.marmot-wasm-smoketest.mjs` succeeds, and the bundled
  output, executed, constructs a real `MarmotStorageHandle` and calls into
  compiled Rust code.

## Building

```sh
rustup target add wasm32-unknown-unknown   # once
cd marmot-wasm
CC_wasm32_unknown_unknown=clang wasm-pack build --target web --out-dir pkg
node -e "
const fs = require('fs');
const b64 = fs.readFileSync('pkg/marmot_wasm_bg.wasm').toString('base64');
fs.writeFileSync('pkg/marmot_wasm_bg.wasm.base64.mjs',
  'export const MARMOT_WASM_BASE64 = ' + JSON.stringify(b64) + ';\n');
"
```

`pkg/` and `target/` are gitignored (regenerate as above, same spirit as
`marmot.bundle.js` being generated from source rather than committed).

## Known gaps before this could replace anything real

- Most of `StorageProvider`'s required sub-traits are still
  `unimplemented!()` (pairing, device groups, maintenance, convergence
  passes, key package bundles, ...).
- No real MLS/CGKA session API is exposed yet — just the storage layer.
- `marmot-ts`'s actual surface (`MarmotClient`, `GroupRumorHistory`, Blossom
  media transport, invite-intent/proposal helpers) has no Rust/MDK
  equivalent shaped for JS consumption; MDK's nearest analog
  (`marmot-session`/`marmot-app`) targets native apps via UniFFI.
- The wasm binary is currently embedded as ~441KB of base64 text to fit this
  project's single-file bundle model. A real integration should probably
  ship it as its own web-accessible resource instead and pay a one-time
  fetch/compile cost rather than inflating every load of the main bundle.
- IndexedDB calls have been verified to compile/link against real
  `web-sys` bindings, but have not yet been exercised inside an actual
  browser (see the `WasmStubStorage`/`idb.rs` doc comments for specifics).
