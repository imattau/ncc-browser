# marmot-wasm

Experimental Rust MDK engine compiled to WebAssembly for the White Noise
companion extension. This crate binds the pinned `cgka-engine` directly; it
does not run the same `marmot-app`/`marmot-session` runtime as White Noise
mobile. The wasm engine is now part of the live companion path for the flows
listed below, but this is not a completed replacement of MarmotTS or a claim
of mobile-runtime parity.

See [REFACTOR_PLAN.md](./REFACTOR_PLAN.md) for the decision record, phase
status, upstream dependencies, and remaining cutover gates.

## Architecture

- `src/lib.rs` and `src/idb.rs` implement `WasmStubStorage`, the full
  `StorageProvider` surface required by the pinned engine, and the
  wasm-bindgen storage/engine handles. Public and session stores use an
  IndexedDB mirror with ordered hydration. `account_device_history_keys` is
  not mirrored; private KeyPackage bundles live in the encrypted MLS snapshot.
- `src/engine_session.rs` builds the real `cgka_engine::engine::Engine`.
  The browser account signer stays in JavaScript: a two-step preflight signs
  MDK's exact identity-proof event before engine construction. The wasm API
  exposes signed-event and unsealed-message ingestion, Welcome acceptance,
  engine intents, convergence, publish confirmation/failure, lifecycle/event
  drains, member and epoch inspection, and OpenMLS private-state export/restore.
- `account-bound-signer.js` restores account-scoped private state before
  building the engine. Its chunked snapshot is AES-GCM encrypted, with the
  data key wrapped to the account by NIP-44. Account-mirror row values are
  also encrypted. Store names and row keys remain visible metadata; the
  account signer must be available to restore private state.
- Relay I/O remains in the browser host. `marmot-entry.js` uses the NCC relay
  bridge and browser WebSockets; `relay-live.js` handles subscriptions,
  reconnect, resume filters, NIP-42 authentication, and retry pacing. The host
  passes events and publish acknowledgements to the wasm engine. MDK's
  `transport-nostr-adapter` and `marmot-session` are not integrated.
- `marmot-entry.js` adapts wasm group/member/message state to the companion
  panel and provides extension-owned history, application-rumor validation,
  media, and several protocol codecs. The legacy MarmotTS client remains
  available alongside wasm for unported flows. Phase 7 cutover is gated on
  populated browser verification and same-account Android/browser identity
  parity.

## Browser verification status

The generated `.nccx` package was installed in NCC Browser's dev build using
an isolated `/tmp` profile. At the supported 380 px sidebar width, the
account-bound wasm bootstrap connected and reported an active relay session.
The profile was disposable and empty: it contained no populated groups or
messages. The panel log had no error-level entries during the observation
window, but did contain repeated relay connection, malformed kind-445 event,
and relay read-bandwidth warnings. This verifies packaging and basic account
bootstrap, not invitations, group membership, populated history, media, or
cross-device identity parity.

## Build and package

From the repository root, install the Rust wasm target, `wasm-pack`, clang,
and Binaryen (`wasm-opt`) as needed, then run:

```sh
npm run companion:package
```

The package script builds wasm-bindgen output, runs the generated-WASM codec
parity suite, bundles the companion, and stages the wasm glue and `.wasm` as
separate extension assets in the `.nccx`. The extension-page CSP declares
`'wasm-unsafe-eval'`. CI runs this package flow. Generated `pkg/` and Cargo
`target/` outputs are not committed.

## Current limits

- The pinned MDK `marmot-app` and `marmot-session` dependencies do not compile
  for `wasm32-unknown-unknown` at this revision, and their SQLCipher storage
  boundary does not fit browser IndexedDB. This implementation therefore owns
  session orchestration around `cgka-engine` and must not claim mobile runtime
  parity.
- The required same-account Android emulator and NCC Browser check remains
  pending. This checkout has no Android SDK, `adb`, emulator binary, or
  Android app source tree. A generated disposable browser identity is not a
  substitute for that gate.
- Populated single-group flows still need live verification: invite
  accept/dismiss, membership changes, conversation/history, media and group
  administration. Relay interruption/recovery and per-relay publication
  outcomes also need broader coverage.
- Legacy MarmotTS functionality remains in the bundle. Do not start Phase 7
  cutover until the Phase 6 identity and behavior gates pass.
- Group synchronization across linked devices is separate upstream work; a
  matching Nostr/Marmot identity alone does not restore or synchronize group
  state.
