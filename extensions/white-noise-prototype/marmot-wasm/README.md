# marmot-wasm

Experimental: the Rust MDK (`cgka-engine`/`cgka-traits`, pinned via git to a
specific commit) compiled to WebAssembly, as a possible future replacement
for the `@internet-privacy/marmot-ts` TypeScript library this extension uses
today. **Not wired into the real extension yet** — `marmot-entry.js` still
uses `marmot-ts` exclusively.

## What's here

- `src/lib.rs` / `src/idb.rs`: `WasmStubStorage`, a complete `impl
  StorageProvider` for `cgka-engine` — every required sub-trait is
  implemented (not `unimplemented!()`), backed by an in-memory cache with a
  best-effort async IndexedDB mirror for the non-sensitive stores, plus a
  minimal `MarmotStorageHandle` wasm-bindgen class exposing it to JS. Two
  stores (`account_device_history_keys`, `key_package_bundles`) hold private
  key material and are deliberately **not** mirrored to IndexedDB — this
  stub's mirror is unencrypted per-origin storage, which is the wrong place
  for that. See the field doc comments in `lib.rs` for specifics.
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

- `hydrate()` / `hydrate_from_rows` only read back `groups`, `messages` and
  `rosters` on startup. Every store added since (leave/disband requests,
  welcomes, capability requirements, convergence policy/pass, device-group
  welcome expectations, ...) mirrors its writes to IndexedDB but is **not**
  yet included in hydration — so today those stores are write-only: durable
  against inspection, not yet against a reload. Extending `hydrate_from_rows`
  to cover them is the natural next step.
- `cgka_traits::types::Backend` (at this pinned commit) has exactly one
  variant, `Sqlite` — there is no way for `StorageProvider::backend()` to
  honestly report an in-memory/IndexedDB-backed provider. `backend()`
  currently returns `Sqlite` anyway, which is wrong, not a placeholder;
  upstream needs a new variant before this can be fixed properly.
- This stub implements every *required* sub-trait, but `StorageProvider`'s optional accessors
  (`maintenance_storage`, `private_key_package_storage`,
  `roster_tag_key_storage`) all still default to `None` — `MaintenanceStorage`,
  `PrivateKeyPackageStorage`, `RosterTagKeyStorage`, `SiblingAddStorage` have
  no backing implementation here at all.
- No real MLS/CGKA session API is exposed yet — just the storage layer.
  `cgka-engine` itself (`EngineBuilder`/`Engine`) is a dependency but nothing
  in this crate drives it; `MarmotStorageHandle` only exposes storage CRUD.
- `marmot-ts`'s actual surface (`MarmotClient`, `GroupRumorHistory`, Blossom
  media transport, invite-intent/proposal helpers) has no Rust/MDK
  equivalent shaped for JS consumption; MDK's nearest analog
  (`marmot-session`/`marmot-app`) targets native apps via UniFFI.
- The wasm binary is currently embedded as ~460KB of base64 text to fit this
  project's single-file bundle model. A real integration should probably
  ship it as its own web-accessible resource instead and pay a one-time
  fetch/compile cost rather than inflating every load of the main bundle.
- IndexedDB calls have been verified to compile/link against real
  `web-sys` bindings, but have not yet been exercised inside an actual
  browser (see the `WasmStubStorage`/`idb.rs` doc comments for specifics).
