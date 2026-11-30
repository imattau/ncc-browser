# marmot-wasm

Experimental: the Rust MDK (`cgka-engine`/`cgka-traits`, pinned via git to a
specific commit) compiled to WebAssembly, as a possible future replacement
for the `@internet-privacy/marmot-ts` TypeScript library this extension uses
today. **Not wired into the real extension yet** — `marmot-entry.js` still
uses `marmot-ts` exclusively.

## What's here

- `src/lib.rs` / `src/idb.rs`: `WasmStubStorage`, a complete `impl
  StorageProvider` for `cgka-engine` — every required sub-trait, *and* every
  optional accessor (`MaintenanceStorage`, `PrivateKeyPackageStorage`,
  `RosterTagKeyStorage`, `SiblingAddStorage` all return `Some(self)`, not the
  default `None`) is implemented, backed by an in-memory cache with a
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

- `hydrate()` / `hydrate_from_rows` now read back every store
  `mirror_put`/`mirror_delete` write to (see `MIRRORED_STORES`), except the
  two deliberately-unmirrored sensitive ones. Two real wrinkles surfaced
  doing that; both are now fixed:
  - **Ordering — fixed.** `messages` and `outbound_fanouts` are
    order-sensitive in their owning traits (arrival/staging order), but
    `get_all`'s `IDBCursor` returns rows in ascending *key* (id) order, not
    arrival order, and neither record type carries a timestamp to sort by
    instead. Fixed by mirroring `(sequence, record)` tuples — `sequence`
    from a shared monotonic counter (`next_mirror_sequence`), assigned once
    per id and reused on every later write to that same id (so an update
    can't move a row in this order) — and sorting by it on hydrate instead
    of trusting `IDBCursor`'s row order. See `message_sequences`'s doc
    comment for the full reasoning.
  - **`Feature`/`CapabilityRequirement`'s `&'static str` fields — bounded,
    not eliminated.** `Feature(&'static str)` and
    `CapabilityRequirement.description: &'static str` can't be produced
    from an owned runtime byte buffer the normal way — `serde`'s derived
    `Deserialize` for `&'static str` requires `'de: 'static`, which
    `Vec<u8>` from IndexedDB never satisfies. `Box::leak` is still the only
    way to mint one at runtime at all — that's unavoidable, not a choice —
    but it used to happen on every single hydration call, growing without
    bound across repeated hydrates of the same feature. `intern_static_str`
    now dedups by content first: the same name reuses the same leaked
    allocation forever, so the leak is bounded by the count of *distinct*
    names this process has ever seen, not by how many times it has seen
    them. Still a leak, now a properly bounded one with a test
    (`hydrating_the_same_feature_twice_does_not_leak_a_second_allocation`)
    proving the bound actually holds rather than just asserting it does.
- `cgka_traits::types::Backend` (at this pinned commit) has exactly one
  variant, `Sqlite` — there is no way for `StorageProvider::backend()` to
  honestly report an in-memory/IndexedDB-backed provider. `backend()`
  currently returns `Sqlite` anyway, which is wrong, not a placeholder;
  upstream needs a new variant before this can be fixed properly.
- `MaintenanceStorage`, `PrivateKeyPackageStorage`, `RosterTagKeyStorage`
  and `SiblingAddStorage` are implemented, mirror their writes to
  IndexedDB, and are now read back on hydrate too (9 stores —
  `key_package_lifecycle`, `group_maintenance`, `maintenance_obligations`,
  `group_evolutions`, `transport_fanouts`, `periodic_maintenance_policy`,
  `issued_private_key_packages`, `roster_tag_keys`, `sibling_adds`).
  `roster_tag_keys` and `sibling_adds` needed a `decode_group_slot_key`
  (the inverse of the key encoder, `group_slot_key`) specifically because
  neither store's mirrored *value* carries its own `GroupId` — a
  `sibling_adds` value is a bare `u64`, and a `roster_tag_keys` bucket's
  entries carry `slot` but not which group they belong to — so the raw
  IndexedDB key is the only source of it on the way back in.
  `RosterTagKeyStorage`'s prune/renew/hold semantics (per-slot rank limits,
  the held-as-removed exception that survives the rank cutoff but not the
  time cutoff, dedup-keeping-the-later-time) are implemented to the letter
  of the trait doc and covered by tests, since they're the one part of
  that round with real room to get subtly wrong.
- No real MLS/CGKA session API is exposed yet — just the storage layer.
  `cgka-engine` itself (`EngineBuilder`/`Engine`) is a dependency but nothing
  in this crate drives it; `MarmotStorageHandle` only exposes storage CRUD.
- `marmot-ts`'s actual surface (`MarmotClient`, `GroupRumorHistory`, Blossom
  media transport, invite-intent/proposal helpers) has no Rust/MDK
  equivalent shaped for JS consumption; MDK's nearest analog
  (`marmot-session`/`marmot-app`) targets native apps via UniFFI.
- The wasm binary is currently embedded as base64 text to fit this project's
  single-file bundle model — now ~1.4MB of bundle output (up from ~460KB a
  few rounds ago; most of the growth is serde-based (de)serialization code
  for more types, not the hand-written logic — this round alone added
  ~250KB for the 9 optional-accessor stores' hydration). A real integration
  should probably ship it as its own web-accessible resource instead and
  pay a one-time fetch/compile cost rather than inflating every load of the
  main bundle — this growth curve makes that more urgent, not less.
- IndexedDB calls have been verified to compile/link against real
  `web-sys` bindings, but have not yet been exercised inside an actual
  browser (see the `WasmStubStorage`/`idb.rs` doc comments for specifics).
