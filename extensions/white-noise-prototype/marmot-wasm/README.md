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
- `src/engine_session.rs`: builds a real `cgka_engine::engine::Engine<WasmStubStorage>`
  — `EngineBuilder::build()` needs a working `TransportPeeler`
  (`transport-nostr-peeler`'s `NostrMlsPeeler`) and `AccountIdentityProofSigner`
  (an `EphemeralIdentityProofSigner` here: a freshly generated, never-persisted
  secp256k1 keypair — real enough to make `build()` succeed, not a real
  identity). `cgka-engine` has no `create_group` of its own; group creation
  lives on the `CgkaEngine` trait (`cgka_traits::engine`), implemented for
  `Engine<S>` elsewhere in the workspace. Exposed to JS as `MarmotEngineHandle`
  (`MarmotStorageHandle::into_engine()` consumes the storage handle to build
  it — `Engine<S>` owns its storage, so the two can't coexist over the same
  instance). The wasm handle now also exposes inbound Nostr event ingestion
  (including signature verification and transport conversion), JSON-based
  inbound transport ingestion, Welcome acceptance,
  outbound intents, convergence, publish confirmation/failure, and drains for
  ordered events and engine-generated lifecycle work. It still lacks relay
  I/O, an account-backed signer, and browser verification, so it is not yet a
  usable session API.
- `../marmot-wasm-smoketest.mjs` + `../vite.config.marmot-wasm-smoketest.mjs`:
  a standalone bundle target (parallel to the real `vite.config.mjs`) that
  proves this crate's wasm output actually loads and runs inside this
  project's real Vite/IIFE bundling pipeline. Verified: `npx vite build
  --config vite.config.marmot-wasm-smoketest.mjs` succeeds; the bundled
  output, executed in Node, constructs a real `MarmotStorageHandle`, and
  (`runMarmotEngineSmokeTest`) consumes it into a real `Engine`, creates an
  actual MLS group through it, and gets that group id back from
  `live_group_ids_hex()` — a real engine operation running end to end
  outside a browser entirely, with only the (expected, already-flagged)
  IndexedDB mirror calls failing harmlessly in the background for lack of
  a `window`.

## Building

```sh
rustup target add wasm32-unknown-unknown   # once
cargo install wasm-pack                    # once
cd extensions/white-noise-prototype
npm run build:wasm
```

The companion package script runs `build:wasm` and copies the generated glue
module plus `.wasm` into the `.nccx` as separate files under `marmot-wasm/`.
The module loads from the extension's own origin; no cross-origin
`web_accessible_resources` entry is needed. The MV3 manifest enables only
`'wasm-unsafe-eval'` for extension pages, the CSP source required for
WebAssembly compilation. The smoke-test bundle still uses its old base64 path
until it is migrated to the separate asset loader.

`pkg/` and Cargo's `target/` are gitignored (regenerate as above, same spirit
as `marmot.bundle.js` being generated from source rather than committed).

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
- A real engine now exists (`build_engine`/`MarmotEngineHandle`) and can
  create a real MLS group — verified by both a native test
  (`create_group_persists_through_wasm_stub_storage`) and the Node-executed
  wasm smoke test. But exactly one engine operation is exposed
  (`create_group`); everything else `CgkaEngine` offers (ingest, drain
  events, accept welcomes, leave, disband, ...) is untouched. This is proof
  the engine works over this storage, not a usable session API.
- `marmot-ts`'s actual surface (`MarmotClient`, `GroupRumorHistory`, Blossom
  media transport, invite-intent/proposal helpers) has no Rust/MDK
  equivalent shaped for JS consumption; MDK's nearest analog
  (`marmot-session`/`marmot-app`) targets native apps via UniFFI.
- **The wasm binary is now ~6.7MB and the bundle ~9MB (gzip ~3.4MB).** This
  was already flagged as a growing concern at ~1.4MB; linking the real
  `cgka-engine` (MLS group creation needs the full OpenMLS ratchet-tree,
  HPKE and multi-ciphersuite stack, not just storage serialization) made it
  a different kind of problem, not just a bigger version of the old one.
  Embedding ~9MB of base64 text in `marmot-entry.js`'s single-file bundle
  is not viable for a real integration — this has to ship as its own
  fetched `.wasm` resource (and `wasm-opt`'d — this build still has it
  disabled, see `Cargo.toml`) before this goes anywhere near the real
  extension.
- `EphemeralIdentityProofSigner` generates a throwaway keypair on every
  construction and never persists it — fine for proving `build()` can
  succeed, useless for an account that needs to be recognizable as the
  same identity across reloads. A real integration needs to sign with the
  account's actual Nostr identity key (e.g. via a browser extension
  signer), not a fresh one each time.
- IndexedDB calls have been verified to compile/link against real
  `web-sys` bindings, and the Node smoke test confirms they fail the way
  intended (logged, swallowed, not fatal) when `window` doesn't exist —
  but still haven't been exercised inside an actual browser (see the
  `WasmStubStorage`/`idb.rs` doc comments for specifics).
