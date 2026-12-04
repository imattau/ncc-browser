# Refactor plan: White Noise companion onto the Rust MDK

**Goal:** replace `@internet-privacy/marmot-ts` (the TypeScript library the
companion/extension uses today) with Rust MDK bindings. Active browser accounts
should use the same `marmot-app` runtime as the mobile apps through the native
`ncc-marmot` sidecar and NCC account signer. A browser-compatible wasm
`cgka-engine` adapter remains only as a fallback for sessions without an
available MarmotApp account; it is not mobile-runtime parity.

**Status (2026-12-02):** the native sidecar is pinned to the Android app's MDK
revision and now owns active-account onboarding, device linking, conversations,
messages, invitations, and implemented group operations. The wasm path passes
a real Chrome IndexedDB hydration test and has connected in an NCC Browser dev
build, but remains a compatibility fallback rather than a complete replacement.
`marmot-ts` still supplies legacy-only features. The same-account Android/NCC
device-link, identity, roster, one-group history, and a one-member invitation
selected across two linked devices have passed. Live Rust
sidebar coverage now includes populated group details, reactions, polls, a text
attachment, and group-photo write/read/clear synchronized to the linked Android
device. A restart of the populated disposable profile also restored its account,
group, timeline messages, attachment entry, and poll projection. Relay recovery
and other attachment types remain open. Desktop admin-role changes and the
last-admin leave guard now pass live; leaving from one of two linked desktop
account devices preserved that account's group membership on the other device.
The live desktop-to-desktop batch-invite, Welcome acceptance, and subsequent
message exchange passed for an earlier one-account case in §6. A follow-up
invite selected both devices on the recipient account, was accepted on its
desktop device, and appeared as group membership on the linked Android device.
The verified case covers one invitee account linked across two devices. The
newer two-distinct-account batch-invite attempt initially returned
`missing inbox route` before the directory lookup relay fix recorded below.
The independent-profile invite, Welcome acceptance, matching group roster,
and bidirectional message fanout have since passed as recorded in §6.
Profile-free onboarding now completes without a kind-0 or kind-3 event;
optional profile/follow discovery, relay recovery, and the other listed release
gates remain open. Everything
below is organized as phases with
explicit go/no-go decision points, not a schedule with dates.

**Status update (2026-12-02):** the companion packager now includes the full
local module graph required by the sidebar, fixing a Dev install that rendered
but did not execute its event handlers. The corrected package restored the
paired account and populated chat at 380 px. The prior renderer-side addressed
query reported connect timeouts while the direct live query succeeded. The
report includes payload-free failure categories, and one-shot queries have
since moved to the main-process relay bridge; the in-app event query still times
out on the recipient profile. The isolated Dev browser's local automation
endpoint is available again and the desktop-to-desktop Welcome gate now passes
as recorded in §6.

**Clean Dev source-install verification (2026-12-02):** the normal
`NCC_EXTENSION_DIR` source-folder install now completes in a fresh Dev profile
and installs companion 0.1.25. Direct writes to a physically stored `/tmp`
profile fail in this environment with OS error `-122`, despite available
capacity. Keeping `NCC_DEV_USER_DATA_DIR` at a task-specific `/tmp` path while
backing that isolated profile directory with a workspace directory gives the
Dev process a clean profile and writable storage; the same approach is used
for only the extension installation directory when needed. The sidebar opened
at 380 px, showed the disconnected onboarding view, and reported no extension
renderer console errors. This verifies clean-profile installation and startup;
it does not verify account onboarding or populated-chat behavior, which remain
covered by the separate paired-account gates below.

**Marmot Dev profile path follow-up (2026-12-02):** MarmotApp rejects a
symlinked `NCC_DEV_USER_DATA_DIR` under `/tmp` as an untrusted directory alias.
The Dev profile root must itself be a physical directory; redirecting other
profile subdirectories can keep Electron writes in workspace storage without
triggering that root-path check. A copied account profile then reached the
sidecar, but the account had been canceled by MarmotApp's explicit onboarding
cancellation flow, which intentionally leaves it signed out. Reconnect failed
with `account is signed out`, so that state cannot be used for the invitation
gate. Relay sockets in this Electron run also timed out for both configured
White Noise relays; this remains distinct from the direct relay-query test
runner evidence above.

**Rust binding coverage map (2026-12-02):** the current sidebar adapter
(`marmot-app-session.js`) already routes account onboarding and relay setup,
device linking, account/group projections, history and timeline updates,
group creation/settings/membership, invites and KeyPackages, message send and
delivery state, reactions, polls, encrypted attachment download, and account
recovery through the MarmotApp sidecar for account-backed sessions. The browser
still owns the extension signer bridge, relay/event subscriptions and fanout,
Blossom transport and URL/cache lifecycle, profile/contact discovery, local UI
state, and compatibility-only flows (including the wasm engine fallback).
Those host responsibilities are integration boundaries, not missing Rust
business logic. Remaining migration work should be tracked per operation in the
adapter: any account-backed path that still calls `marmot-ts` is a candidate
for a Rust binding or host bridge; visual markup and interaction extraction
belongs to Phase 8 and should not be counted as Rust work.

**Rust admin handoff implementation (2026-12-02):** the shared sidebar now
routes MarmotApp admin departure through the Rust group roster and Rust admin
mutation: it promotes a selected existing member, reloads the roster to
confirm promotion, then submits the Rust leave action. The dialog now uses
backend-neutral group details, and its feedback distinguishes submitted,
pending, and unknown leave outcomes. Unit coverage checks promotion ordering,
confirmation before leaving, and partial failure after promotion; the focused
session suite passes. The Dev package was rebuilt and installed as 0.1.23 in
the disposable profile. On the two-member test group, the dialog selected
`npub1lujavpt…7segt3qk`, which had two linked devices. The Rust roster
confirmed its promotion immediately; after the leave request converged, a
fresh desktop roster contained only that account as Admin. The linked Android
device then showed the same group with one member and the member role Admin.
This closes the live handoff gate across the paired devices.

**Rust account inbox binding (2026-12-02):** MarmotApp already owns the
persisted inbox-relay list and its signed kind-10050 publication operation.
The NCC sidecar previously exposed onboarding snapshots/actions but not this
account record. Added a read-only `account_inbox_relays` path through the
native host, extension API, and account operations. The sidebar's invitation
inbox check now compares this persisted Rust value with the relay-health report
and surfaces drift. Live Dev verification confirmed the account's persisted
`relay.eu.whitenoise.chat` declaration matches the MarmotApp relay-health row;
the in-app event query still times out, so this is not evidence that the relay
is reachable. Added a user-confirmed MarmotApp operation to republish the
persisted declaration, with an explicit relay list preview. Native compilation,
TypeScript typecheck, and package build pass. The clean Dev UI executed the
republish action successfully, and a direct public query to the configured
relay then found one kind-10050 event for the account. The in-app gift-wrap
query still times out independently. Retrying the sender-side invitation
against this declaration delivered a Welcome that the recipient accepted; the
full evidence is in §6.

**Relay query bridge update (2026-12-02):** one-shot companion relay requests
now use `ncc.nostr.requestEvents` through the main-process RelayPool instead of
opening sockets in the sidebar renderer. The extension host performs relay
queries per relay, signs NIP-42 challenges with the extension's active signer,
and verifies each AUTH event before continuing. The relay fanout retains its
partial-answer and early-settlement behavior. The diagnostics bridge now uses
the same active-signer AUTH callback. Adapter, host-auth, typecheck, companion
suite, and package-build checks pass. Dev-browser verification of the inbox
report and live event queries remains open; long-lived subscriptions still use
the sidebar WebSocket adapter. On 2026-12-02, the exact addressed kind-1059
query against `relay.eu.whitenoise.chat` passed in the opt-in live
`RelayPool.queryAuthReport` test (2/2 tests), while the same recipient's Dev
sidebar still returned 0/1 and the process log showed `ETIMEDOUT` plus
`ENETUNREACH` during socket connect. This narrows the discrepancy to the
running Electron host context or its relay configuration/pins; the pool query
itself succeeds from the test runner. Resolve that runtime-path difference
before treating a sidebar timeout as relay unavailability.

**WASM capability surface update (2026-12-02):** the generated Rust engine
handle now exposes MDK-backed feature status, constructable capability
intersection, upgradeable capability inspection, and the atomic capability
upgrade operation. It also exposes branch-specific epoch pins and the local
MLS leaf index so callers need not infer them from roster order. The bridge
validates and interns feature identifiers with bounded length and cardinality;
capability upgrade results retain the normal publish/confirm lifecycle.
Generated-WASM tests exercise the capability projection and malformed-input/
group paths, and the WASM release build passes. These APIs close part of the
Phase 3 trait-surface gap but are not yet used by the compatibility sidebar
flows or live-tested in NCC Browser.

**WASM engine trait-audit update (2026-12-02):** the handle now also exposes
bounded batch reads of signed app components and MDK's authenticated
group-recovery source for a specific member/device-key hash. The recovery
projection includes only branch and leaf metadata; the generic
`safe_export_secret` method remains intentionally outside the JS boundary.
Generated-WASM checks cover malformed component lists, missing groups, and
fixed-width member/hash validation. The broader trait audit and live recovery
flows remain open.

The trait audit also exposed the engine's public MLS signature key as a
missing read-only WASM projection. `own_signature_key_hex()` now exposes that
per-device MLS key and documents that it is distinct from the Nostr account
key; generated-WASM coverage checks the byte encoding. The device-link
expectation mutators remain native MarmotApp responsibilities and are not
projected through the compatibility engine.

**WASM hydration recovery binding progress (2026-12-02):** the engine's
quarantine reason now appears in the stored-group projection, and the WASM
handle exposes a sorted quarantine list plus MDK's retry-hydration operation.
Group listing skips unavailable component reads for quarantined groups, so one
damaged MLS state does not hide every stored group. The JS adapter marks those
rows `recovery required` and exposes the retry operation through its WASM
surface. Group details now offer retry for recoverable quarantine reasons and
direct users to reconnect when MDK requires a reopened engine. Generated-WASM
checks cover the healthy empty-quarantine shape and reject retry for a healthy
group. The browser-targeted Rust test now seeds a stored group record with no
corresponding OpenMLS group, builds the compatibility engine, and runs MDK's
full hydration pass. Headless Chrome confirms the group remains visible with
`openmls_group_missing` in both the stored-group and quarantine projections;
retry returns false and retains the quarantine reason. This exercises real
engine hydration and the exported WASM methods without production test hooks.
Repairing a partial restore and proving that retry then recovers the group
successfully remains open.

The WASM handle now also exposes MDK's durable app-message outbox operation
for unrestricted application messages. Its boundary rejects non-message
intents and epoch/recipient qualifiers that the Rust queue cannot preserve;
the companion adapter exposes the operation for the compatibility runtime.
Generated-WASM coverage verifies a created group returns a durable `Queued`
result and rejects unsupported intent shapes. Offline send/retry behavior in
the sidebar remains to be wired and verified before claiming transport parity.

**Durable sidebar text-send update (2026-12-02):** plain chat messages now
fall back to the Rust durable outbox when the engine queues the send during
convergence or no relay accepts the first publication. The local rumor is
saved and marked delivery-unconfirmed before the convergence watcher is kicked;
encrypted media is explicitly excluded because its secrets are tied to the
source epoch. The WASM handle exposes the
MDK regenerated-message-to-queued-intent mapping, and publication confirms the
intent after relay acceptance or re-arms it when all relays refuse it. Focused
adapter and generated-WASM coverage pass, and the release WASM package builds.
Live Dev verification of queue, convergence, reload, and eventual delivery
remains open.

**WASM durable-send reconnect retry (2026-12-02):** the compatibility
transport's live relay observer now reports each socket connection and
reconnection. The WASM watcher uses that signal to advance MDK convergence for
active groups, publish regenerated durable outbound messages, and retain failed
intents for a later reconnect. A stale socket's delayed `open` callback is
ignored after replacement. The drain skips terminal group projections and
stops if its account session is disposed; MDK bounds each convergence slice.
Focused tests cover initial/reconnected socket callbacks and active-group queue
draining, the full repository suite passes (1,156 passed, 6 skipped), and the
companion package plus five generated-WASM codec checks pass. Live Dev
offline-to-online delivery and reload recovery remain to be verified.

**WASM group-creation optional-state update (2026-12-02):**
`create_group_json` now routes `optional_app_components` through MDK's
`create_group_with_optional_app_components`. The compatibility sidebar seeds
the group-image component as optional initial state, separate from the required
routing and media state. A generated-WASM integration test confirms the image
bytes are present in the new group while the image component is absent from its
required-component list.

**Browser device-history key durability update (2026-12-02):**
`account_device_history_keys` now uses its own zeroizing serialization path
into the account-encrypted IndexedDB mirror and hydrates before engine use.
Sensitive writes fail closed when the account mirror key is missing, and the
temporary Rust and WebCrypto plaintext buffers are cleared after encryption.
The IndexedDB schema now creates this store at version 4. Native hydration
coverage and a browser IndexedDB encryption/reload test cover the row format;
the test has not yet been run in headless Chrome, and live NCC paired-device
history sync remains a separate gate.

**Rust KeyPackage integration update (2026-12-02):** the wasm engine binding
now exposes `key_package_metadata_json`, backed by MDK's
`cgka_engine::key_package_metadata`. Before the wasm invite intent reaches
`cgka-engine`, the adapter passes the transported KeyPackage through this
binding; MDK decodes the MLS message, validates its signature and account
identity proof against the package's own ciphersuite, and checks the declared
protocol profile. This removes MarmotTS's account-proof validator from the
engine invite boundary. Fresh wasm KeyPackages now use the Rust metadata to
build kind-30443 tags and the Rust-produced MLSMessage bytes as content; the
MarmotTS event parser and encoder are no longer on that WASM publication path.
The legacy client retains its existing encoder. MarmotTS still parses/builds
the remote invite intent, so removal of the JS protocol dependency is
incomplete. Focused tests cover canonical tags, GREASE proposal preservation,
last-resort filtering, malformed metadata, and the MDK/0.8 raw content option.
The wasm release build, `wasm-bindgen` generation, sidebar package build,
typecheck, full companion suite, and WASM target check pass. The earlier
multi-member Welcome unknown is resolved for one desktop recipient in §6;
MarmotTS remote-intent parsing and broader interoperability coverage remain.

**WASM invite parser update (2026-12-02):** the compatibility adapter now
selects remote KeyPackages using the Rust metadata binding plus extension-owned
Nostr event checks. It verifies the event signature and expected contact,
required singleton tags, event-to-package reference and credential identity,
current lifetime, and exact or legacy GREASE-stripped proposal tags before
submitting the engine Invite intent. WASM direct-chat preflight uses this same
path. This removes MarmotTS KeyPackage decoding and `createInviteIntent` from
both WASM invite entry points; the legacy client still uses MarmotTS. Five
focused event/selection tests, the full companion test suite, typecheck, WASM
target check, and production bundle pass. Actual multi-member relay Welcome
delivery and recipient acceptance remain unverified.

**Implementation update (2026-11-30):** Phase 0 was investigated against
the exact MDK revision already pinned by this crate
(`b2037171456ae5725de69a65aac5491040287f5d`). `marmot-app` does not compile
for `wasm32-unknown-unknown`: its dependency graph enables Tokio networking,
which pulls in `mio`, and `mio` emits a compile error for this target. A
direct `marmot-session` check, rerun after installing the wasm C compiler,
also fails: `errno` rejects the target, via `fs4` → `media-store` →
`storage-sqlite` → `marmot-session`. In addition, `marmot-session` directly
depends on SQLCipher/rusqlite storage rather than this crate's browser
`StorageProvider`. Therefore Option A is **not currently a viable drop-in**.
The wasm compatibility path proceeds with Option B at this pin. The production
active-account route uses the native `ncc-marmot` sidecar to run `marmot-app`
with the same MDK revision as Android. This does not turn the wasm fallback
into a mobile runtime; retain it only for sessions where no MarmotApp account
is available.

**Implementation progress (2026-11-30):** the wasm handle now exposes
verified Nostr event ingestion, generic inbound ingestion, Welcome
acceptance, intent submission, convergence scheduling, publication
confirmation/failure, and engine lifecycle drains. The release wasm is also
built as a separate `.wasm` asset and included in the `.nccx` package by the
package script. These are enabling layers only: `marmot-entry.js` still uses
`marmot-ts`, and the asset is not loaded by the live companion yet.

The wasm account path now has a two-step signer preflight: Rust synchronously
retains the MLS signing key in the current storage handle and returns the exact
proof event to JS; JS asynchronously asks the account-bound signer to sign it;
Rust synchronously verifies and stores the result, then builds the engine only
from that retained proof. The throwaway identity builder is explicitly named
smoke-only. The account-bound JS helper snapshots OpenMLS private state into
AES-GCM ciphertext with its key wrapped by account-self NIP-44, restores it
before engine construction, and awaits a new encrypted snapshot after each
mutating engine call. The general IndexedDB mirror is also account-encrypted
(§3). The account-bound wasm engine is used by the panel connection flow,
while the parallel legacy MarmotClient remains for unported flows.

**Engine surface progress (2026-11-30):** the wasm API now also completes a
sealed inbox ingestion after the host unseals it, and exposes member and epoch
inspection for the JS translation layer. This closes a needed handoff in the
inbound path; it does not provide relay subscriptions, group history, or a
live companion cutover.

**Private-state persistence progress (2026-11-30):** the wasm boundary can
export/restore the OpenMLS key/value store, and `buildAccountBoundWasmEngine`
uses AES-GCM to encrypt account-scoped, chunked IndexedDB records and the
account's NIP-44 self-encryption to wrap the data key. A new snapshot is
committed by writing its encrypted manifest last; load authenticates every
chunk before restoring. This protects MLS private values at rest and across reloads when the same signer is
available. It does not make the helper part of the live connection yet, and
cannot recover if the account signer is unavailable.

**Packaged bootstrap progress (2026-11-30):** the extension entry now has an
explicit `connectWasm()` path that imports the separately packaged wasm glue
and binary by extension URL, then runs account proof and encrypted-state
restore. Its IndexedDB mirror is partitioned by account public key, as is the
encrypted private-state vault. The bootstrap can create a configured group,
publish engine-produced kind-445 events, seal and publish NIP-59 Welcomes, and
confirm or roll back pending commits from relay acknowledgements. It is
available for side-by-side integration work. The wasm session now watches
kind-445 and account-addressed kind-1059 events, serializes ingestion, host-
unseals NIP-59 Welcomes, schedules convergence, publishes automatic lifecycle
work, and emits ordered engine events.

**Basic UI translation progress (2026-11-30):** the panel now connects through
the account-bound wasm engine. The JS adapter projects engine group records
into the shape the existing chat list expects, stores authenticated inbound
application rumors in the companion history store, and routes plain chat,
contact, poll, vote, and reaction messages through wasm `AppMessage` intents.
The panel hides controls whose operations are not translated. KeyPackage and
inbox-relay publication, outbound invites, incoming Welcome review, group
name/description and retention settings, group relay routing, admin transfer,
member removal, encrypted-media policy setup, and leave now use the wasm
engine. The adapter projects the group's required component ids from engine
state and preserves that list when enabling encrypted media; admin policy
updates do not rewrite it. Removed, unrecoverable, and disbanded groups are
projected as read-only. Group creation now seeds Nostr routing (with a fresh
transport id), encrypted-media policy, optional message retention, and the
group-image component as optional initial state in its engine request;
subsequent relay changes preserve that independent transport id. Media policy
projection and v2 payload upload/download now use
  the engine's current or retained epoch exporter, the policy-approved Blossom
  transport, and an account-partitioned source-secret cache. Compatibility
  group-image reads and mutations use the optional component state; live
  browser verification remains open. General
  IndexedDB mirror values now use account-bound encryption,
and non-wasm parts of `marmot-ts` remain in the bundle. Do not treat the UI
cutover as Phase 7 complete until Phase 6 verification and the required
data-shape/application flows are covered.

**KeyPackage publication progress (2026-11-30):** the wasm engine exposes
fresh KeyPackage generation and deletion of its private bundle after a failed
publication. The adapter uses the existing canonical kind-30443 encoder to
derive protocol tags from the generated leaf, supports both framed and
MDK/0.8 raw wire encodings, and publishes the account inbox relay list. Private
KeyPackage bundles are included in the account-encrypted MLS snapshot, never
the general IndexedDB mirror; older OpenMLS-only snapshots still load.
Remote KeyPackages are fetched and validated before the engine receives an
Invite intent; the adapter acknowledges its commit publication before sealing
and sending the NIP-59 Welcome. Incoming Welcome payloads stay pending until
the user accepts or dismisses them, with account-scoped dismissal markers.

**Upstream KeyPackage bug-fix watch (2026-11-30):** MDK
[#3875](https://github.com/marmot-protocol/mdk/pull/3875) is an open PR for a
relay that acknowledged a device's current KeyPackage and later serves an older
publication from that same device. It retries the still-current signed event to
the stale relay using the existing fanout backoff, while preserving empty-slot
repair after a failed retry. This change is in MDK's `marmot-app`,
`marmot-session`, and `nostr-directory` readback path; this crate pins MDK commit
`b2037171456ae5725de69a65aac5491040287f5d` and binds `cgka-engine` directly,
so it does not inherit that fix. Before adopting a newer MDK revision or
claiming KeyPackage relay recovery, compare the wasm adapter's publication and
readback behavior against this regression case and add equivalent coverage if
the extension still owns that flow.

**Sidebar feature integration progress (2026-11-30):** group rename now uses
the wasm `UpdateGroupData` intent, local history clearing is available on the
wasm path, and leaving a group uses `Leave` or `StepDownAndLeave` according
to the current admin policy. Admin leave is handled by MDK, including its
last-active-admin guard; the panel reports queued/requested leave states
instead of claiming the local group data was deleted. Local group deletion
and other UI operations without an account-scoped wasm implementation remain
hidden until their storage semantics are implemented.

**Wasm history adapter progress (2026-11-30):** wasm groups now use an
extension-owned history facade over the existing account-scoped IndexedDB
store. It preserves newest-first queries, Nostr filter matching, rumor add
and removal events, and history clearing while keeping the existing record
keys readable. `GroupRumorHistory` and its key/value backend remain only on
the parallel legacy MarmotClient path; general mirror values are encrypted at
rest under the account-bound key described in §3.

**Unified leave action progress (2026-12-01):** both MarmotApp and
compatibility groups now use one panel leave flow. The session facade supplies
the confirmation/admin-handoff plan and normalizes runtime-specific results
(`pending`, `queued`, `requested`, `acknowledged`, or `unknown`) for shared UI
feedback. MarmotTS admin handoff stays an explicit plan outcome; wasm and
MarmotApp admin leave remain engine/runtime decisions. Focused session tests
cover these paths and panel syntax validation passes. Last-active-admin
rejection and linked-device local leave were verified live on 2026-12-02 below;
admin transfer and account-wide departure remain distinct cases.

**CI packaging progress (2026-11-30):** the CI workflow now has a dedicated
job that installs the Rust wasm target, `wasm-pack`, and clang, then runs the
actual White Noise companion package script. This makes the separately
staged wasm asset and `.nccx` manifest/CSP packaging checks part of pull
request validation. Binaryen's `wasm-opt` is enabled for release builds, and
the CI job installs it alongside clang. A checksum-verified official Node.js
Binaryen build in `/tmp` completed the optimized package locally: the wasm
asset is 7.4 MB and the `.nccx` is 3.7 MB at
`/tmp/white-noise-wasm-opt.nccx`, versus 10.5 MB wasm and 3.8 MB package
without wasm-opt.

**Application-rumor and media-tag adapter progress (2026-11-30):** the wasm
inbound application-rumor path validates canonical JSON and event ids in
extension-owned code. The current encrypted-media v2 `imeta` boundary is now
also extension-owned: MIME canonicalization, strict tag parsing/encoding,
attachment extraction, and ordered per-attachment outcomes no longer come
from MarmotTS. Parity tests compare the extension adapter with MarmotTS for
wire tags, accepted attachments, rejection categories, and MIME behavior.
The WASM path's v2 media key derivation, encryption, and decryption now also
live in extension-owned code. Interop tests prove identical derived keys and
cross-decryption in both directions, and cover ciphertext integrity and wrong
keys. The WASM path's bounded Blossom BUD-01/02 transport is now
extension-owned as well, using the scoped NCC media request bridge, signed
upload authorization, destination checks, bounded streaming, and descriptor
validation. The encrypted-media group policy's default builder and strict
canonical component codec are extension-owned too, with parity tests against
MarmotTS. The inbox relay list event encoder/reader also moved into the
extension and retains MarmotTS-compatible event tags and URL normalization.
The parallel legacy client still retains its MarmotTS media helpers.

**Rust codec reuse progress (2026-11-30):** the wasm module now exposes the
MDK `cgka-traits` encrypted-media-v2 policy encoder and strict decoder. The
wasm UI adapter uses those Rust exports for group projection, initial group
creation, and policy updates; its independent JS policy codec is no longer
used on the wasm path. The JS policy helper remains for the parallel legacy
MarmotTS client and its parity tests. This closes one concrete source of
protocol drift while leaving other Rust-owned codecs (including component
lists and Nostr routing) to migrate behind the wasm API.

**Rust routing codec progress (2026-11-30):** group creation and relay updates
on the wasm UI now encode `marmot.transport.nostr.routing.v1` through the
MDK Rust codec. The wrapper accepts the existing JS shape, lets Rust sort and
deduplicate relays, and projects Rust-decoded routing from group state. The
legacy MarmotTS path is unchanged. A compiled-wasm round-trip confirmed the
canonical relay ordering and group id bytes.

**App component list codec progress (2026-11-30):** the wasm wrapper now
exposes MDK's component-list encoder/decoder. Group metadata projection uses
the Rust decoder, and the encrypted-media enable flow uses the Rust encoder;
the JavaScript copy is no longer used by the wasm path. A generated-wasm
round-trip confirmed sorted component ids and canonical bytes.

**Group profile codec progress (2026-11-30):** wasm group metadata updates now
encode `marmot.group.profile.v1` through the Rust MDK codec. A generated-wasm
comparison against MarmotTS confirmed matching bytes for a Unicode profile;
the JS implementation remains available only to the parallel legacy path.

**Group image codec progress (2026-11-30):** the wasm wrapper now exposes
MDK's group Blossom image encoder/decoder. The wasm UI uses them to encode
empty and uploaded image component state and to decode state before the
extension performs Blossom transport and decryption. The component wire codec
has been removed from `group-image.js`; Rust's secret-bearing image type also
zeroizes its key material on drop. A generated-wasm byte comparison matched
MarmotTS, and the companion upload/read tests pass through the codec boundary.
The wasm boundary passes image keys as byte arrays rather than serializing
them into JSON strings; Rust zeroizes its owned image key material after use.

**Admin and retention codec progress (2026-11-30):** the wasm adapter now
encodes admin policy keys with the same sorted, deduplicated, non-empty
canonical form enforced by the pinned `cgka-engine`, and encodes message
retention as its fixed-width big-endian `u64`. Group projection applies strict
Rust validation to those formats. The wasm outputs match MarmotTS for both
formats; these two codec imports are no longer needed in the wasm path.
The pinned engine's admin-policy codec is private (`pub(crate)`), so this
wrapper mirrors its canonical wire rule at the WASM boundary; the engine still
performs authoritative validation when applying updates.

---

## 0. The decision this plan can't make for you

**Mobile does not bind `cgka-engine` directly. It binds higher.**

`MarmotKit` (the UniFFI bindings Android/iOS actually use) wraps
`marmot-app`, which composes `marmot-session` (account-device runtime:
publish, routing, KeyPackages), `marmot-account` (account homes, signing
keys, secret storage), `nostr-directory` (KeyPackage/profile lookups), and
`cgka-engine` underneath all of it. `marmot-wasm` today binds
`cgka-engine` directly and hand-rolls a `TransportPeeler` +
`AccountIdentityProofSigner` around it (see `engine_session.rs`).

That gap is the single biggest strategic choice in this whole plan:

- **Option A — bind `marmot-app` (or `marmot-session`), not `cgka-engine`.**
  This is actual mobile parity: the extension would run the *same* account
  runtime code mobile runs, not a second hand-assembled one. It very
  likely eliminates most of what Phases 2–4 below would otherwise have to
  build by hand (transport wiring, identity/signing integration, KeyPackage
  publication, welcome handling) — `marmot-session`/`marmot-app` already do
  this for mobile. The risk is `marmot-app`'s own wasm32-readiness is
  unproven; nothing in this session's work has touched it, and it's a much
  larger dependency graph (native file/socket/relay crates) than the three
  crates (`cgka-traits`, `cgka-engine`, `transport-nostr-peeler`) upstream's
  own `wasm-check` gate verifies.
- **Option B — keep binding `cgka-engine` directly and build the
  session/transport/identity layer ourselves in this crate**, as
  `engine_session.rs` has started doing. This is more browser-native (full
  control over what gets wasm-compiled) but means re-deriving, in Rust, a
  second implementation of logic mobile already has in
  `marmot-session`/`marmot-account` — exactly the kind of drift this
  refactor exists to eliminate. It is *not* "like for like with mobile" in
  any meaningful sense; it's "built on the same bottom layer as mobile."

**Decision (Phase 0):** this was checked at the pinned MDK revision.
`marmot-app` fails its wasm32 build through Tokio networking/`mio`, and
`marmot-session` fails through native storage/`errno` dependencies. The browser
storage boundary is also incompatible with its SQLCipher-backed session store.
That rules out compiling Option A into the wasm fallback at this pin. The
active-account route instead runs Option A natively in `ncc-marmot`, while the
browser-compatible wasm path uses Option B for accounts without an available
MarmotApp home. Reconsider a wasm-native Option A only after upstream provides
a browser storage/runtime boundary and that build is proven in a browser; do
not treat sharing `cgka-engine` as mobile-runtime parity.

**Current branch direction:** Phase 0 ruled out compiling Option A into
wasm32 at this pin. The active-account implementation instead runs Option A's
`marmot-app` runtime in the native NCC sidecar, while Option B remains the
browser-compatible wasm fallback. Items below that say “under Option A” are
reference points for the native sidecar route.

---

## 1. Current state (what exists, what doesn't)

### What `marmot-wasm` has today
- `WasmStubStorage`: a complete `impl StorageProvider` for `cgka-engine` —
  every required sub-trait and all four optional accessors
  (`MaintenanceStorage`, `PrivateKeyPackageStorage`, `RosterTagKeyStorage`,
  `SiblingAddStorage`). Backed by an in-memory cache with a best-effort
  async IndexedDB mirror, write-through and now read-back (`hydrate`) for
  all public/session stores, including device-history HPKE keys through a
  dedicated zeroizing serialization path; `key_package_bundles` is persisted
  inside the encrypted private-state snapshot.
- A real `cgka_engine::engine::Engine<WasmStubStorage>`, built via
  `transport-nostr-peeler`'s `NostrMlsPeeler` and a throwaway
  `EphemeralIdentityProofSigner`. Proven to create a real MLS group, both
  natively (`cargo test`) and through the compiled wasm running in Node.
- A standalone Vite bundle target (`vite.config.marmot-wasm-smoketest.mjs`)
  proving the wasm output loads and runs in this project's real bundler.

### What it doesn't have
- No Rust-owned relay transport or reuse of `marmot-session`'s transport
  lifecycle. The browser host performs relay I/O in JavaScript over its NCC
  relay bridge and browser WebSockets, then feeds events and publish results
  to the wasm engine. `transport-nostr-adapter` is not integrated; reconnect,
  malformed remote event, and relay rate-limit behavior still needs broader
  live-flow verification.
- The account proof preflight connects the account pubkey to a retained MLS key
  using the browser's async Nostr signer. Account-bound private state is
  restored before engine construction; the separate ephemeral smoke path still
  generates and discards a throwaway account key.
- `CgkaEngine` exposes group creation, Nostr-signature-verified JSON inbound
  ingestion, Welcome acceptance, JSON outbound intents, convergence, publish
  confirmation/failure, and drains for ordered events and engine-generated
  lifecycle work. Not every trait operation is wrapped yet; complete surface
  audit and application flow mapping remain.
- Account values in the general IndexedDB mirror use AES-GCM with a random
  account data key wrapped by the account signer using NIP-44. OpenMLS private
  state and private KeyPackage bundles use the encrypted snapshot path. Store
  names and row keys remain visible metadata. Mobile's `storage-sqlite` remains
  SQLCipher-backed; §3 records the browser threat-model boundary and limits.
- Packaging and the live wasm bootstrap are implemented: the `.wasm` is a
  separate extension asset, `connectWasm()` loads it by extension URL, and
  the CI package job validates the packaged asset layout and CSP. Release
  builds enable Binaryen `wasm-opt`. Phase 6 verified installation and account
  bootstrap in NCC Browser; populated group and message flows remain.
- The account mirror encryption/hydration path now runs against real
  `indexedDB` in headless Chrome. The same-account cross-device identity, roster,
  and one-group history gate passed (§8). Populated Rust group details,
  reactions, polls, one text attachment, group-photo write/read/clear, and
populated-profile restart have live coverage; relay recovery, invitations to
multiple distinct accounts, admin transfer, and other attachment types remain
open.
- The remaining `marmot-ts` surface is concentrated in the parallel legacy
  client and its helpers. The wasm adapter uses MDK validation and
  extension-owned KeyPackage publication and invite adapters. Profile, routing, image,
  component-list, retention, and encrypted-media policy codecs now come from
  Rust MDK or extension-owned code (see the inventory below).

### What `marmot-entry.js` actually uses from `marmot-ts` (the real surface area)

About 1.9k lines, with 20 MarmotTS named imports across four subpaths. The
imports remain because the legacy client is still supported beside the wasm
adapter. The wasm/legacy split is more useful than counting imports alone:

| Group | Imports | What it's for |
|---|---|---|
| Session/account | `MarmotClient` | Used by the compatibility client only. Active browser accounts use the native `ncc-marmot` sidecar backed by MarmotApp for onboarding, account persistence, device linking, and shared chat state. The account-bound `cgka-engine` WASM adapter remains a fallback; it is not the production account runtime. |
| Chat history | `GroupRumorHistory`, `KeyValueRumorHistoryBackend` | These serve compatibility history. The WASM fallback uses the extension-owned account-scoped IndexedDB history facade; active MarmotApp accounts use Rust-backed timeline/history operations from the sidecar. |
| Media | `createBlossomMediaTransport`, `downloadMessageMedia`, `prepareMediaMessage` | These MarmotTS helpers serve compatibility sessions. Active MarmotApp media upload/download and group-photo operations use the sidecar; the host supplies the Blossom transport bridge and object-URL cache. The WASM fallback owns its encrypted-media policy, v2 `imeta` tags, MIME handling, file crypto, and bounded Blossom BUD-01/02 transport. `encrypted-media.md` remains the wire contract. |
| Invites/proposals | `createInviteIntent`, `Proposals` | These JS helpers serve compatibility invites and proposals. Active MarmotApp invitation, KeyPackage, delivery, and Welcome operations use the sidecar. The WASM fallback validates remote packages through MDK and translates protocol actions into engine intents. |
| Application messages | `createApplicationMessageIntent`, `createChatRumor` | These serve compatibility sends. The WASM fallback builds and validates application rumors in extension-owned code and submits `AppMessage` intents; active accounts send through MarmotApp sidecar operations. |
| Transport/relay | KeyPackage event/proof helpers | Active accounts use MarmotApp relay and inbox operations behind the sidecar, while NCC supplies signer access and browser/host relay integration. The WASM fallback builds kind-30443 events and validates inbound packages with MDK metadata plus extension-owned checks. The compatibility client retains MarmotTS's canonical kind-30443 encoder and invite parser. |
| Nostr primitives | `getEventHash`, `nip19`, `verifyEvent` (from `nostr-tools`, not `marmot-ts`) | Generic Nostr event handling, not Marmot-specific. |

The companion's own supporting modules (`direct-chat.js`, `group-watch.js`,
`existing-group-invites.js`, `message-reactions.js`, `key-package-selection.js`,
`extension-store.js`, etc.) are **not** `marmot-ts` — they're this
extension's compatibility orchestration code on top of it. The active
MarmotApp path instead crosses the typed NCC host bridge and the shared
`marmot-app-session.js` operation facade; the extension normalizes Rust
projections at that boundary. `marmot-ts`-only helpers should remain isolated
to compatibility sessions while fallback support is required. Remaining
cutover work is to audit any account-backed call that still reaches those
helpers and move it to the sidecar or host bridge, not to reimplement features
that MarmotApp already provides.

---

## 2. Phased plan

### Phase 0 — Option A/B decision
**Decision recorded above:** both `marmot-app` and `marmot-session` fail
target checks on `wasm32-unknown-unknown` at the pinned revision (`mio` for
the former, `errno` through `fs4`/`media-store`/`storage-sqlite` for the
latter). The session also hard-depends on SQLCipher-backed `storage-sqlite`,
which does not fit this crate's browser storage provider. Proceed under
Option B for this refactor, and revisit only if upstream introduces a
browser-compatible session storage boundary.

### Phase 1 — Real identity and signing
**Implemented in the live wasm connection path:** the two-step proof preflight
uses the active NCC signer, binds encrypted OpenMLS snapshots and mirrored
account data to that public key, and restores private state before engine
construction. The disposable NCC Browser run connected and reconnected this
account-bound engine. The browser signer secret stays outside Rust.

Startup now re-reads the active browser signer during MarmotApp onboarding and
after account/device-state loading; a changed signer aborts before the old
account is exposed as the connected session. The connection failure path also
clears any stale onboarding state. A focused test covers a signer switch during
onboarding. Remaining Phase 1 lifecycle verification with a controlled account
covers signer changes in live operations, cancellation and retry, and profile
restart with non-empty encrypted state. Same-account Android/NCC Browser
identity parity and selected history sync passed in §8; that gate is no longer
listed as outstanding Phase 1 work. The identity parity result does not prove
encrypted browser state recovery after restart.
**Signing boundary decision:** there is no direct synchronous call available
in the extension today. `ncc.nostr.getPublicKey()` and `signEvent()` return
Promises (`packages/extension-sdk/types.d.ts`), so wasm cannot synchronously
wait for them; attempting to block the JS thread would deadlock or fail in the
browser. The wasm preparation and completion calls are synchronous, while
the browser signer call remains asynchronous. This two-step preflight retains
the MLS signing key, asks the account-bound JS signer to sign the exact proof
event, validates and stores that signature, then builds the engine through
MDK's retained-proof reuse path. Cancellation reuses the same MLS key on
retry, and the helper verifies the signer account before and after signing.
This path is still experimental: encrypted MLS snapshots depend on the same
account signer being available at reload. The account mirror is encrypted too,
with visible store names and row keys; §3 records that boundary. The separate
ephemeral builder is smoke-only and must not be presented as account-backed.

### Phase 2 — Real transport
**Browser-host transport is implemented under Option B.** `marmot-entry.js`
uses the NCC relay bridge for publication and one-shot relay requests; browser
WebSockets remain in use for live subscriptions. `relay-live.js` handles
reconnect, resume filters, NIP-42 authentication, and retry pacing. The wasm session consumes kind-445
and account-addressed kind-1059 events, serializes ingestion, and returns
publish work and acknowledgements to that host. This does not reuse
`marmot-session` or `transport-nostr-adapter`; their wasm runtime integration
remains unproven and outside the current path.

**Remaining verification:** the NCC Browser run completed account bootstrap,
but emitted repeated relay connection failures, malformed remote kind-445
events, and read-bandwidth rate limits. Verify populated single-group flows,
relay interruption and recovery, and per-relay publish outcomes before treating
the host transport as complete. `NostrMlsPeeler` only peels messages supplied
by the host; it does not provide relay I/O.

Deterministic `relay-live.js` tests now cover the one-hour event overlap,
three-day gift-wrap overlap, reconnect after a dropped socket, resume from the
last live timestamp, and NIP-42 challenge signing. These checks protect the
host adapter's local behavior; they do not replace live NCC relay interruption
and publication-outcome verification.

The one-shot relay query is an injectable `relay-request.js` adapter over the
NCC host's authenticated `requestEvents` API. It asks one relay at a time so
`gatherFromRelays` retains partial answers and its early-settlement behavior;
aborted calls skip work or ignore late results. Tests cover adapter routing,
cancellation, deduplication, and host errors. Host tests verify NIP-42 signing
and author binding for both event queries and the report path. These local
checks do not replace live Dev relay recovery and per-relay publication
verification. Long-lived `relay-live.js` subscriptions remain a renderer-owned
WebSocket transport.

**Early per-relay publication outcomes (2026-12-01):** chat-message and
gift-wrap fanout can return after one relay accepts plus a short grace period.
Other relays are now reported as `pending` with an unknown (`null`) acceptance
instead of a false failure. The returned response map stays live and records
each relay's final accepted/rejected result if it arrives later; the setup UI
also distinguishes pending relays from failures. Two relay-wait tests cover
early pending-to-final updates and all-relay settlement. This improves truthful
local outcome reporting but does not replace live offline/recovery validation.

**Relay socket replacement guard (2026-12-01):** reconnect replaces each
subscription socket, but queued `message`, `error`, or `close` callbacks from
the old socket could otherwise mutate the replacement relay state. Live relay
callbacks now check that they still own the current socket before handling a
frame or dropping a connection. A regression test captures and delivers stale
message/close callbacks after reconnect, confirming the new connection remains
active, no stale event is delivered, and no spurious error is reported. All
four live-relay tests and the full companion suite pass. This is local
lifecycle coverage; live outage recovery and per-relay publication outcomes
remain open gates.

**Lazy compatibility runtime (2026-12-01):** the sidebar now imports its
shared list, reaction, poll, contact-address, and media-tag helpers from a
small extension-owned runtime module. MarmotTS and the wasm compatibility
adapter are bundled as a separate asynchronous chunk and are loaded only when
a fallback-only operation is requested. The package builder stages every
hashed bundle chunk from its generated asset manifest, and the Rust-backed
account startup no longer downloads or evaluates the MarmotTS runtime. The
extension build passes.

**Rust startup with the lazy runtime in the isolated NCC Browser Dev profile
(2026-12-01):** built the `.nccx` package, installed its runtime files in the
throwaway `/tmp/ncc-marmot-agent-account` profile while preserving extension
storage, and opened the panel at 380 px. The current panel and runtime bundle
matched workspace sources. Connecting the existing disposable account showed
`Relay session active` and `No chats yet`; the renderer log was empty. File
access timestamps advanced for `panel-runtime.bundle.js` and its preload
helper, while the lazy `marmot-entry` and `marmot-ts` chunks retained their
build-time timestamps. This confirms the Rust-backed startup did not request
the compatibility chunks. Fallback-triggered loading and populated Rust-group
startup remain separate live checks.

**MarmotApp sidebar integration (2026-12-01):** NCC now builds the pinned
`marmot-app` Rust sidecar and exposes its account, onboarding, conversation,
timeline, invitation, and group-administration operations through the
permission-gated extension bridge. The sidebar uses those APIs for synced
chats and paged message history, sends messages and replies, reviews pending
invites, edits group profiles, removes members, and invites members. Contact
sharing sends a contact card through MarmotApp as well. Invitation feedback
reports MarmotApp submission and compatible device selection; it does not
claim relay delivery or recipient acceptance. The settings view now starts and
reviews MarmotApp device links, displays the seven-emoji comparison code on
both sides, requires explicit confirmation on each device, and exposes the
new-device name plus add-to-all-chats/history choices. Linked devices can be
renamed, have their chat/history/inactivity preferences changed, and be
requested for removal through the MarmotApp runtime; pending removals remain
visible in its roster. Attachments in MarmotApp-backed chats now use its Rust
encrypted-media upload and download operations, with a 25 MB batch bound and
the extension's `blossom:media` permission. These paths required live
verification against a populated group in the NCC Browser dev build.
Paired-device onboarding, selected history sync, and Rust group-photo
update/read/clear are now verified in §6 and §8; other encrypted attachment
types and relay interruption/recovery remain open before compatibility paths
can be removed.

**Batch member invitation UI (2026-12-01):** the sidebar invite/share form now
accepts newline- or comma-separated profile addresses, canonicalizes and
deduplicates account keys, and rejects malformed addresses and self-invites.
MarmotApp-backed groups submit all selected members in one Rust
`invite_members` operation and report selected member accounts separately from
the number of compatible device KeyPackages. Partial member outcomes are shown
alongside successfully selected accounts. The compatibility fallback still
processes invitations sequentially because each invite is a separate group
operation. Input normalization has focused tests and the companion suite
passes. The per-member result text and selected-member/device counts
now live in a focused adapter with coverage for partial success, fully
unresolved requests, and missing outcomes. A rebuilt package was installed in
the isolated Dev profile and its `panel.js` matches the branch source. The
the later live desktop-to-desktop verification is recorded in §6.

**Mobile UI parity — invite/share task page (2026-12-01):** invite and contact
sharing now open a dedicated conversation subpage with a Back action, matching
the mobile task-page navigation pattern. The invite contact picker returns to
the same page and restores focus; Escape closes the picker before it can close
the underlying task. Successful submission returns to the conversation. The
change is ready for companion checks; real Dev sidebar interaction remains an
open verification gate.

**Mobile UI parity — selected-message details (2026-12-01):** message
selection now offers Info for exactly one committed message, matching the
pinned Android action eligibility. The accessible dialog shows message text,
sender, sent/received time, expiry when present, and message ID, with a copy-ID
action. Native Rust group delivery status and recipient details are not
available from the current browser timeline contract, so those fields are not
inferred. The dialog and focus-return behavior still need the live 380 px Dev
review.

The compatibility invite loop now retains and summarizes each MarmotTS
`welcomeDelivery` result instead of dropping it when only the WASM
`attempted.outcomes` shape is present. It reports relay acceptance, pending
delivery, and per-recipient errors, and explicitly avoids claiming receipt or
joining. Focused tests cover delivery-state and failure summaries; the later
Rust-backed desktop recipient publication and acceptance pass is recorded in §6.

The panel now routes invite submission and contact sharing through the shared
session operations facade for both MarmotApp and compatibility groups. The
facade owns backend dispatch, sequential compatibility invitations, and
per-recipient outcome normalization; panel code only presents the appropriate
summary. Focused tests cover Rust and compatibility dispatch for both actions.
This reduces panel-specific Marmot branching but does not complete the Phase 8
cutover or its live invitation checks.

**Runtime relay selection (2026-12-01):** the MarmotApp sidecar now accepts a
permission-gated relay configuration request from the companion. It validates
the selected relay allowlist, restarts the sidecar with the new set, and rolls
back to the previous set if startup fails. Connect applies the saved chat
relays before account bootstrap; saving changed relays on an active MarmotApp
session reconnects and refreshes chats, invitations, and device-link state.
This removes the NCC Browser restart requirement. A live dev-profile change
from the paired EU/US relays to EU-only, followed by restoring the original
pair, reattached the account signer each time and reloaded the populated Rust
group and timeline. Actual relay interruption/recovery and per-relay
publication behavior remain separate verification gates.

The composer menu remains available in MarmotApp chats for the Rust-backed
invite and contact-sharing actions. Media/file choices appear only when the
Rust group-details projection reports that encrypted media is enabled; this
prevents offering a send action for groups whose founding state is text-only,
and explains when media is unavailable or its policy could not be checked.
The composer action menu moves focus into its items, supports arrow/Home/End
navigation, closes on Escape with focus restoration, and closes on Tab without
trapping keyboard navigation in the sidebar.

New direct conversations and creator-only groups now also go through the
MarmotApp runtime. Direct starts use MDK's canonical/idempotent
`start_direct_conversation`; group creation uses MarmotApp's group options,
including the selected initial retention duration. These creation flows no
longer create a parallel `cgka-engine` group when an NCC MarmotApp account is
active. Existing compatibility creation remains only for sessions without an
available MarmotApp account. The Phase 6 identity gate and selected populated
Rust flows have passed; remaining verification is listed at the top and in §6.
The direct-conversation fallback is now dispatched through the same session
operation facade, so the sidebar no longer selects the Rust or compatibility
client for this action; focused tests verify account and client binding. Group
creation now uses that same facade: Rust creates with an optional founding
image, while the compatibility fallback normalizes the id and uploads its
image through the existing Blossom path, returning a warning if the separate
photo step fails. Focused tests cover the compatibility arguments and ensure
the temporary image bytes are cleared after the upload attempt.

NIP-88 poll creation and voting in MarmotApp-backed chats now call
`MarmotAppRuntime::create_poll` and `cast_poll_vote` through the Rust sidecar.
The extension keeps the same poll controls and results view, while MDK
validates and projects the poll events into the timeline. Creation, voting,
and projected results have live coverage in the populated paired group (§8).

Reaction counts and viewer state in MarmotApp timelines now use MDK's reaction
projection. The sidebar sends add/remove actions through
`react_to_message`/`unreact_from_message_matching`; a focused adapter test
covers Rust projection-to-sidebar counts and viewer state. Live reaction
creation and projected state have coverage in the populated paired group (§8).

MarmotApp poll cards now use MDK's projected tally, participant count, local
selection, and open/closed state instead of recomputing them from raw event
history. Expanding “View votes” reads MDK's cursor-paginated voter records in
pages of 100, matching the sidecar limit. Focused adapter tests cover the projection mapping; a live poll
was created and displayed in the populated paired group (§8), while expanding
the voter list and multi-voter pagination remain unverified.

MarmotApp-backed group photos now use Rust's encrypted `update_group_image`
and `download_group_blossom_image` operations for replace, read, and clear.
Only presence, hash, and media type leave Rust in group details; image keys
remain inside the MDK component. The sidecar bounds image bytes to 5 MB and
the extension bridge requires `blossom:media` for photo transfer. Populated
group photo behavior on the compatibility/wasm path still needs live browser
verification. The MarmotApp path is verified in §8.

MarmotApp-backed chats now expose group leave through the Rust runtime as
well. The sidebar asks for confirmation, closes the active conversation, and
reports whether MarmotApp queued the request or could not confirm completion;
the runtime remains responsible for membership rules such as the last-active-
admin guard. The last-admin rejection and local-device leave with a sibling
device remaining in the group were verified live on 2026-12-02 below. Explicit
admin handoff is now verified below; account-wide departure remains an open
live verification gate.

MarmotApp-backed group settings now edit the message-retention component via
Rust `update_message_retention`, alongside profile and image changes. Admin
authorization and component publication remain in MDK. The sidebar filters
Rust timeline rows using MDK's `retention_expires_at` projection and schedules
a refresh for the next projected expiry. Live retention mutation is verified
below; actual message expiry behavior still needs live verification.

**Last-active-admin leave guard (2026-12-02):** in the populated disposable
two-member MarmotApp group, the sole admin confirmed `Leave group`. The Rust
runtime rejected the request with `commit would deplete group admins`; the
conversation remained available afterward. This verifies the runtime guard and
that the panel surfaces its rejection without deleting the local conversation.
The successful leave case with another active admin and explicit admin handoff
are recorded below; account-wide departure remains a separate verification case.

**Linked-device local leave (2026-12-02):** after making the recipient an
admin, the sender confirmed `Leave group` from its clean desktop Dev profile.
MarmotApp returned `Leave request sent.` and removed the group from that local
chat list. The recipient's separate Dev profile still showed the group and a
fresh roster with the sender account as `Member`; the sender account had
previously appeared with two devices in the group's admin roster. This is
consistent with the desktop device leaving while the linked Android device
keeps the same account's membership. It verifies local-device leave propagation
and preservation of the remaining linked-device membership; it does not prove
that the Android client received the update live or cover a full account-wide
departure.

**Rust retention mutation on the live sidebar (2026-12-01):** using the
onboarded disposable `d57…` Dev account, created a one-member group named
`Rust retention mutation test 2026-12` with retention Off. Group details loaded
through the MarmotApp sidecar and showed the account as Admin, one member,
EU/US chat relays, and encrypted media enabled. Changed retention to one hour
in the group editor; the save reported submission through MarmotApp and the
details projection changed to `1 hour`. Restored the original Off setting and
confirmed the details projection returned to `Off`. The renderer log had no
errors (only slow invitation/chat refresh warnings). This verifies the live
MarmotApp group-profile/retention mutation path and its UI projection; actual
message expiry behavior and multi-member admin operations remain unverified.

The chat menu's rename action now opens that same Rust-backed group settings
flow for MarmotApp admins. The control stays hidden until MDK confirms admin
capability and remains unavailable to non-admin members; legacy groups keep
their existing rename implementation.

The sidebar's local-chat deletion action now calls MarmotApp's
`delete_group_local` for Rust-backed chats. This removes local chat data while
preserving MLS membership, as defined by MDK; it no longer hides that action
for these accounts. Clearing only timeline messages remains unavailable until
MDK exposes a matching operation.

Incoming invitations now open a dedicated review page from the chat inbox.
The page shows the authenticated group title where available, inviter when
provided by the invitation, a relay summary, and an explicit Join or
Decline/Dismiss action. Both MarmotApp
`chat_action` decisions and the compatibility Welcome handlers remain behind
the same review flow; accepting an invitation is no longer an immediate card
action. The review captures its account/connection and refuses Join or Decline
if the active account changes before the user acts.

Sidebar-only folders and ordering now work for MarmotApp chats using the same
account-scoped local preference store as compatibility chats. Runtime chat
rows hydrate those local presentation values; folder assignment and reordering
stay in the browser shell and do not write Marmot group state.

MarmotApp group details now let an admin promote or demote another member
through Rust's `promote_admin` and `demote_admin` operations. The controls
require confirmation, then refresh the MDK-projected member roles. Live group
verification remains outstanding.

Member role changes and removals now use the sidebar's accessible confirmation
dialog instead of a browser-native prompt. The title, action label, and
destructive styling name the exact promotion, demotion, or removal. The
initiating session is captured before the dialog opens and checked again before
dispatch, so an account change cannot apply a stale group action under the
newly active account. Escape and Cancel resolve the pending action without
mutation; focus returns to the originating member control.

The same sidebar confirmation now covers leaving a group, deleting a local
chat, clearing compatibility history, and enabling encrypted media. These
actions retain the initiating session across the dialog and recheck it before
dispatch. Admin handoff also carries its originating session through the
separate member picker, which closes without applying stale data after an
account switch.
The compatibility chat menu's Rename action now opens the shared group
settings page, matching MarmotApp and avoiding a native one-line prompt.
Linked-device removal uses the same sidebar confirmation and account-session
guard, with copy that distinguishes the removal request from its later
propagation through the device group.
MarmotApp onboarding confirmations for single-device continuation, optional
step skipping, inconclusive relay repair, and discovery-source changes also use
the dialog. They capture the account and onboarding revision before opening and
refuse to submit if either changed before approval.
Folder rename now edits inline in the folder manager, and folder deletion uses
the shared confirmation dialog. Folder records and chat folder assignments
are written under the initiating account key, so a connection switch cannot
move those sidebar-only preferences to another account.

The invitation setup control now republishes or repairs the active account's
KeyPackage through Rust `publish_key_package`, using the legacy wasm path only
when there is no MarmotApp account. Setup status no longer implies relay
fanout counts that this Rust API does not return.

Invitation accept and decline now dispatch through the connection's shared
operation facade. The sidebar keeps the same review page and account-switch
guard, while Rust `chat_action` and the compatibility Welcome handlers remain
behind that boundary. Single and bulk dismissal use the same dispatch path;
focused tests cover Rust account binding, compatibility client binding, and
invalid decisions. The 2026-12-01 live Welcome gate was open then; the later
desktop-to-desktop acceptance pass is recorded in §6.

Group profile changes, member removal, and admin changes now preserve MDK
`SendSummary` dispositions through the sidecar. The sidebar reports queued and
completion-unknown outcomes instead of claiming that a group change has
already propagated.

The empty chat state now directs users to the implemented MarmotApp device-link
flow for selecting chats and history to sync, rather than saying linked-device
support is still in development.

The sidecar now exposes a bounded wait on the MarmotApp runtime event stream.
The sidebar refreshes chat rows, invites, and an open MarmotApp timeline when
Rust reports a runtime update; the 60-second refresh remains as a fallback for
expiry and events not represented in the current projection.

### Phase 3 — Engine surface: beyond `create_group`
The wasm API now wraps group creation, signed Nostr ingestion, Welcome
acceptance, outbound intents, convergence, publication success/failure, event
drains, pending Welcome handling, member/epoch inspection, and OpenMLS private
state persistence. It now also exposes bounded app-component reads, MDK
capability operations, branch-specific epoch pins, the true MLS leaf index,
and group-recovery-source inspection. Generic safe-export-secret access stays
out of the JS API because it yields forward-secure key material. The adapter
uses these operations for implemented chat, invitation, group administration,
and media flows. Remaining work includes auditing every trait method and
real-browser coverage against populated group state; an API existing is not
proof that its application flow is correct.

**Pinned `CgkaEngine` trait audit (2026-12-02):** compared the trait at the
crate's pinned MDK revision with `MarmotEngineHandle`. Inbound ingestion,
event and publication drains, convergence timers, message/group intents,
publish confirmation and rollback, Welcome acceptance, capability
inspection/upgrades, group/member/epoch inspection, app-component reads,
local leaf/signature identity, group recovery source, and KeyPackage
creation/deletion all have WASM entry points. Three lower-level surfaces are
intentionally not exposed: `safe_export_secret` returns forward-secure key
material; raw `group_context` includes engine-internal exporter state; and
device-group Welcome expectations are mutated only by native MarmotApp's
device-link flow. The uniffi/session binding is not a wasm substitute because
its storage/runtime dependencies fail the target check in Phase 0. This closes
the API inventory portion of the trait audit; malformed-input behavior,
recovery repair, and populated browser flows remain application verification
gates.

### Phase 4 — Data-shape translation layer
The adapter projects engine group/member/epoch state into the panel's existing
data model and stores authenticated inbound application rumors in an
extension-owned, account-scoped history store. WASM chat, poll, vote, reaction,
invitation, group policy, media, and administration operations have explicit
translations. Remaining work includes edge-case parity and populated-flow
verification, plus removal of legacy `MarmotClient` calls only after the Phase
6 identity and behavior gates pass. MarmotTS parity alone does not prove
interoperability; the pinned MDK wire behavior and mobile app remain the
protocol references.

### Phase 5 — Packaging — implemented
The wasm binary ships separately from `marmot-entry.js` and is loaded by the
live `connectWasm()` path. The package and CI work in this phase is in place:
- The `.wasm` is a separate file loaded through wasm-pack's generated
  JavaScript glue rather than inlined in the bundle.
- The packaged extension includes the wasm asset, and its MV3 CSP includes
  `'wasm-unsafe-eval'`. Package validation confirms the asset layout; Phase 6
  has installed this package in NCC Browser and connected its wasm bootstrap.
- Enables `wasm-opt` for release builds and installs Binaryen in the package
  CI job.
- Runs `wasm-pack build` from `scripts/package-white-noise-companion.mjs` and
  the CI package job with the Rust toolchain, wasm target, `wasm-pack`, clang,
  and Binaryen available.
- Runs a generated-WASM codec parity suite during packaging. It compares Rust
  output with MarmotTS canonical bytes for group profile, component list,
  Nostr routing, encrypted-media policy, group image, admin policy, and message
  retention, and checks rejection of malformed/noncanonical inputs.

### Phase 6 — Real-browser verification
The encryption and hydration path passes `wasm-bindgen-test` in headless Chrome
using actual IndexedDB, including the ordering-prefix format used by message
and outbound-fanout records. The NCC Browser host build and `.nccx` package also
pass. The current packaged companion was installed, replaced, reloaded, and
opened in a clean NCC Browser development profile at the 380 px sidebar width.
Using a disposable local identity, the account-bound WASM bootstrap connected
and the panel reported an active relay session. This confirmed that the host
preserves the manifest's `'wasm-unsafe-eval'` declaration and that JS-to-WASM
integer conversion works in the current package. Reloading the test extension
also reconnected from the persisted account state and hydrated the empty local
store. This early bootstrap profile had no groups, so at that stage
group/message hydration and single-group invite, message, group-administration,
and media flows remained unverified. The
live run exposed a `Map`/array mismatch in
WASM invitation enumeration; that is fixed, and the latest package now
connects, refreshes the empty invitation store, and reports no renderer errors.
Live diagnostics still show intermittent relay connection failures, malformed
kind-445 events, and relay rate limits; the adapter ignores only the engine's
`malformed Nostr event:` errors and propagates unrelated failures.

**Latest package verification (2026-11-30):** `npm run companion:package`
completed with the wasm-bindgen and Binaryen tools available on PATH. The
resulting `.nccx` contains the regenerated companion bundle, wasm-bindgen glue,
optimized WASM binary, and MV3 CSP permission. The actual NCC Browser dev app
was launched with `NCC_AUTOMATION=1` and a clean `/tmp` profile. The first MCP
connection attempt returned HTTP 401 because the profile had no named
automation agents. Adding a temporary agent through Settings → Agent control
made the localhost MCP endpoint authenticate successfully. The generated
`.nccx` was installed from the browser's bundled package entry and its panel
opened at the supported 380 px width. Connecting the disposable browser
identity completed the WASM/account bootstrap, and the panel reported an active
relay session with an empty chat store. The Settings identity disclosure
showed matching Nostr and Rust Marmot public values for this single browser
profile; this is not evidence of cross-device parity. The panel renderer log
contained zero error-level entries, but 197 repeated warnings during the
observation window: relay connection failures, malformed remote kind-445
events, and relay read-bandwidth rate limits. No populated group, conversation,
invitation, administration, or media flow was exercised.

The package script now runs `test:wasm-codecs` immediately after generating
the WASM package. The fresh package run passed that parity suite and produced
`resources/extensions/white-noise-companion.nccx` (3.8 MB); the existing
companion test suite also passes locally.

**Advanced smart-folder query integration (2026-12-02):** the pinned MDK
`MarmotAppRuntime::chat_list_ids` API is now exposed through the NCC sidecar as
`smart_folder_chat_ids`. Android v1 nested rules that use unread, mentions,
draft, pending send, muted, archived, accepted, pinned, and direct/group
conditions compile to native SQL filters and return complete chat ID sets over
both active and archived views. The sidebar applies these IDs to MarmotApp
chat projections, while title and participant rules continue using loaded
presentation/roster evidence. Query preparation errors leave the projected
fallback in place for the next refresh. Companion tests pass, and Rust
formatting, compilation, and parser tests pass with the pinned Odin
`dev-2026-10:84bc3fc` from `/tmp/odin-dev-2026-10/odin`. Live Dev verification
of the SQL-backed matching operation remains open pending a populated
account-backed test profile.

**Smart-folder native verification follow-up (2026-12-02):** compiled the
sidecar with the pinned Odin `dev-2026-10:84bc3fc`, and all 13 Rust sidecar
tests passed, including parser tests for accepted/pending states, `NONE`,
negation, limits, and unsupported title/participant conditions. The full
`npm run build` also passed: companion `.nccx` packaging and WASM codec tests,
release sidecar build, TypeScript checks, Electron renderer/main/preload builds,
and packaged-module checks. In a fresh `/tmp` NCC Browser Dev profile, the
staged extension opened at 380 px with no renderer-console errors. The
disposable account reached retryable MarmotApp onboarding, but its relay
connections failed with `ETIMEDOUT`/`ENETUNREACH`; therefore the live
SQL-backed matching operation could not be exercised against a populated
account. That populated live-query gate remains open.

**Smart-folder match counts (2026-12-02):** the mobile-style folder manager
now counts the complete Rust ID set for SQL-compatible smart filters, unions
loaded compatibility matches and manual folder assignments, and drops
duplicates. A changed advanced filter triggers a chat/query refresh before the
manager rerenders. Title/participant-rule counts still depend on loaded rows
until MDK exposes equivalent title/roster query conditions. Focused manager
tests and the full companion suite pass; the refreshed package builds and
validates successfully.

**Sidebar UI follow-up (2026-11-30):** the chat row now keeps the group title
and latest-message preview together, with timestamp and unread state trailing;
member count no longer displaces the preview. Empty active chats show “No
messages yet”. The companion package rebuilt successfully and the generated
WASM codec parity test passed. The latest package was installed through the
browser's bundled-package update flow and reloaded in the actual NCC Browser
dev profile at 380 px; the account-bound bootstrap remained connected and the
empty chat list rendered. This verifies packaging and reload, but the profile
has no groups, so the changed populated chat-row rendering and other group
flows are still unverified. The console snapshot ended before this reload and
is not fresh evidence of error-free behavior.

**Pinned-sidecar verification attempt (2026-12-01):** rebuilt the `.nccx` and
MarmotApp release sidecar after aligning MDK with Android's pin, then launched
`npm run dev` with `NCC_AUTOMATION=1` and a new `/tmp` profile. Its
`automation.json` had an empty `agents` list, so the MCP endpoint returned
HTTP 401. The visible panel showed a legacy empty-state sentence absent from
both the current source and freshly built package, so this run did not verify
that package was installed into the profile. Reinstall the current bundle,
confirm its version in the panel, and register a disposable Agent Control
agent before using the clean profile for flow verification.

**Parallel-profile retry (2026-12-01):** confirmed that the repository's
`NCC_DEV_USER_DATA_DIR=/tmp/...` plus `NCC_DEV_ALLOW_PARALLEL=1` flags create
the requested isolated profile; `XDG_CONFIG_HOME` alone does not. The new
profile again has an empty automation agent list and the MCP endpoint remains
unauthenticated. No matching `electron-vite dev` process is running now, and
this attempt did not verify the UI in the real dev browser. Continue code-side
work while waiting for a disposable Agent Control agent to be registered in
that profile; do not treat earlier stale-panel observations as evidence for
the current build.

**Latest build retry (2026-12-01):** `npm run dev` completed the ncc-search,
site-publisher, companion `.nccx`, and MarmotApp sidecar builds, then launched
Electron with `NCC_AUTOMATION=1`, a pinned automation port, and a fresh
`NCC_DEV_USER_DATA_DIR` under `/tmp`. The configured NCC Browser MCP connection
still returned HTTP 401 because no Agent Control identity was registered in
that disposable profile. The app was stopped without installing or inspecting
the new bundle; this is build evidence only, not browser-flow verification.

**Clean-profile install retry and resolution (2026-12-01):** the clean
`/tmp/ncc-marmot-parity-clean-03` profile had four registered Agent Control
agents and authenticated to MCP (HTTP 200). NCC initially failed to stage the
current extension with OS error `-122`. A same-size write probe confirmed that
the `/tmp` per-user quota was exhausted despite 3.2 GB of global tmpfs space
remaining. Removing the inactive, regenerable `/tmp/ncc-ci-test/node_modules`
cache freed quota; the same probe then succeeded. Two orphaned `electron-vite
dev` launchers were also stopped, releasing the Marmot runtime lock. A single
subsequent launch updated the existing staged extension successfully; its
installed `panel.js` hash matches the branch source. The current-source panel
connected to the paired disposable account and rendered its populated Rust
group at 380 px.

**Initial cross-device identity attempt (2026-12-01):** the first run installed
the same controlled test account in a White Noise Android emulator and NCC
Browser, but did not complete relay setup or connect the desktop profile. The
emulator toolchain and AVD are downloaded inside this
repository's `.android-toolchain` folder. The repo-local `.android-toolchain` AVD
`ncc-api-37-x86_64` is now booted with software emulation (`/dev/kvm` is
absent), and the pinned White Noise Dev `devPlayDebug` APK is installed. The
disposable test Nostr key was accepted by White Noise and reached account
setup, but relay discovery stopped with a `nos.lol` timeout and offers retry
or suggested relay changes; no Marmot identity was captured. The NCC Browser
automation endpoint still returns HTTP 401 because the clean profile has no
Agent Control identity (`automation.json` reports zero agents). The emulator
prerequisite was satisfied, but the same-account gate was still pending until
relay setup completed and the disposable desktop profile connected so both
Marmot identities could be compared. The emulator was then retried without accepting
account changes; the same discovery timeout recurred. White Noise proposed
adding `wss://relay.us.whitenoise.chat` as a read/write relay. The change was
not saved because it persists to the account and can affect other Nostr apps.
No Marmot identity has been read from the Android client yet.

**Emulator onboarding update (2026-12-01):** on the disposable test account,
White Noise's suggested `wss://relay.us.whitenoise.chat` read/write and inbox
relay changes were saved to complete account setup. The final device-use check
timed out, and onboarding continued with no history import. White Noise now
shows an empty chat list. Its displayed npub
(`npub1lujavptqgnww5snzrpgwj39uuwg807mwev7gf9mv45hsf4n8527segt3qk`) matches
the public key derived from `/tmp/ncc-refactor-test-nsec`, which is also the
`NCC_IDENTITY_NSEC` loaded in the clean NCC dev profile. This verifies Nostr
identity parity only. At this point the clean profile automation setup had no
registered Agent Control agents, so the companion's MarmotApp account overview
and device roster had not yet been compared.

The clean profile now retains four Agent Control agents; the current isolated
NCC dev session authenticates to its MCP endpoint and the current-source
companion connects to the same disposable account. This resolves the earlier
automation setup blocker. The paired-device identity/history gate is recorded
below; new live sidebar coverage is tracked in the Phase 8 evidence.

**Populated NCC Browser group smoke (2026-12-01):** in the isolated
`/tmp/ncc-marmot-parity-clean-03` NCC Browser dev profile, connected the same
disposable account and created `NCC Rust refactor test 2026-12` through the
MarmotApp-backed group-creation flow. Sent the labeled test message
`MarmotApp Rust sidebar smoke message — 2026-12-01`; it appeared in the
conversation and in the chat-list preview. Navigated back to the list, reopened
the group, and confirmed the message was still present in its timeline. This
verifies one self-only populated group, Rust-backed send, projection into the
sidebar, and history reload after navigation at 380 px. It does not verify a
second member/device, relay interruption recovery, invitation/Welcome,
administration, or media behavior. The current renderer-log snapshot had zero
errors and five accumulated warnings: one Blossom server-list request was
rejected for kind 10063, and chat/invitation refreshes exceeded the local slow
refresh threshold; treat these as follow-up diagnostics, not as error-free
transport evidence.

**Desktop/Android identity comparison update (2026-12-01):** the isolated NCC
profile's Settings → Compare device identities disclosure reports the test
account's Nostr identity, MarmotApp account ID, and compatibility engine ID as
the same hex public key
`ff25d6056044dcea42621850e944bce39077fb6ecb3c84976cad2f04d667a2bd`. The
shared Android emulator is running White Noise Dev signed in to the matching
npub (`npub1lujavpt…7segt3qk`); its Account → Devices page reports that no
devices are linked. This confirms same Nostr account and the desktop MarmotApp
identity's current mapping, but Android does not display a Marmot account ID
on that page, so at that stage the cross-device Marmot identity comparison,
device link, and synced group history remained unverified. The subsequent
paired-device gate is recorded below.

**Paired-device identity and history gate (2026-12-01):** completed that
comparison through MarmotApp's actual device-link flow. Android White Noise
initiated the link for the same signed-in npub; the NCC Browser displayed the
incoming request. Both showed the same seven emoji in the same order, Android
confirmed the match, and the desktop accepted it as `White Noise Android`.
After refreshing, both rosters showed `This device` and `White Noise Android`
as linked, and the NCC Settings disclosure still reported the MarmotApp account
ID equal to the test Nostr public key above. With `Add this device to my chats`
and `Bring available chat history` enabled, the Android chat list then showed
`NCC Rust refactor test 2026-12` with its latest-message preview, and opening it
showed the same labeled test message in its timeline. This verifies same-account
Marmot device pairing, one populated group's history sync to Android, and the
linked roster on both clients. At that point, the remaining Phase 6 gates—relay
interruption and recovery, multi-member invitation/Welcome, administration,
media, and restart with non-empty encrypted state—remained open. The later
group-photo write/read/clear check is recorded in §8; the other gates remain
open.

**Inbox compatibility watcher follow-up (2026-12-01):** the paired-device
run's renderer log showed the wasm compatibility watcher rejecting an addressed
NIP-59 inbox rumor as a malformed kind-444 Welcome. MarmotApp uses this inbox
for other device/history protocol messages too. The wasm fallback now validates
the decrypted rumor's account author and canonical event id, then ignores
valid non-444 rumor kinds for the native runtime to handle; kind-444 Welcomes
still require exactly one key-package reference and one valid relay-routing
tag. Four focused tests cover valid Welcome extraction, non-Welcome
classification, malformed/misaddressed rumors, and missing Welcome routing.
The full companion suite passes, and the rebuilt bundle was reloaded in the
isolated dev profile with the linked account and conversations intact. The
historical warning remains in the profile's bounded renderer log; this live run
did not produce a fresh matching event after reload, so runtime suppression of
that exact event remains to be confirmed on the next device/history delivery.

**Desktop-to-desktop Welcome and messaging gate (2026-12-02):** repaired the
recipient disposable account's Inbox declaration through the user-confirmed
MarmotApp republish operation. The persisted relay-health list matched
`relay.eu.whitenoise.chat`; a direct public query then found one kind-10050
event for the account. The sidebar's own gift-wrap query continued to time out,
so it did not establish relay reachability. In the sender's clean desktop Dev
profile, the Rust batch invite resolved one compatible recipient device and
submitted the invite; MarmotApp initially reported its Welcome delivery as
pending. The recipient profile then showed the authenticated group invitation
and accepted it through the Rust-backed review flow. The sender received a
`member_added` system row, sent
`NCC disposable Welcome acceptance verification message 2026-12-02`, and the
recipient's refreshed Rust timeline displayed that exact message. While
rendering the received invite, the recipient panel exposed a missing
`marmotPresentationTitle` import in `panel.js`; adding the existing projection
helper fixed invite rendering. The full companion suite passed, and the
corrected package was installed and reloaded in the recipient Dev profile.
This closes desktop-to-desktop invite publication, Welcome receipt/acceptance,
and group-message interoperability for one member/device. It does not close
multiple distinct invitee accounts, relay outage recovery, or other
attachment gates.

**Two-device invite selection and desktop-device acceptance (2026-12-02):** a
new disposable MarmotApp group exposed a missing sender Inbox declaration. The
sender account had two linked devices and MarmotApp's relay-health inspection
reported its configured Inbox relay as passed, but no public kind-10050 event
was found and the in-app Inbox check timed out. After the user-confirmed
MarmotApp republish operation, a public relay query found the sender's signed
kind-10050 declaration. Retrying the invite resolved two compatible devices;
the UI stated that Welcome delivery and joining were not confirmed, and
MarmotApp submitted the one-member invite across both devices with Welcome
delivery pending. The sender's desktop Dev profile then displayed the
authenticated invitation; accepting it returned to the chat list with
`Joined the encrypted group.` After the inviter profile refreshed, its group
showed a `member_added` timeline row. This verifies account-level selection of
two devices and Welcome receipt/acceptance on the desktop device. The linked
Android device was checked separately below; relay recovery and in-app Inbox
query timeouts remain separate open issues.

**Linked Android device received the same invite (2026-12-02):** restarted the
repository-local `ncc-api-37-x86_64` emulator without clearing its existing
White Noise Dev profile. Its settings header showed the same sender npub as the
desktop sender account (`npub1lujav…7segt3qk`). The newly invited group appeared
in Android Chats; opening it showed two members, `You` as `Member`, and the
inviter as `Admin`. This confirms the linked Android device received the group
membership state from the two-device account invitation, alongside the desktop
device's authenticated invitation and join recorded above. The test covers one
member account with two linked devices; multiple distinct invitee accounts,
relay outage recovery, and the in-app Inbox query timeout remain open.

**Desktop admin-role mutation gate (2026-12-02):** in the same disposable
two-member Rust-backed Dev group, the sender used the sidebar's confirmed
`Make admin` action for the recipient. The updated member controls then offered
`Remove admin access`, and the refreshed chat list displayed MarmotApp's
`admin_added` system event. The sender next confirmed `Remove admin`; the chat
list displayed the corresponding `admin_removed` event and the sidebar reported
`Admin role updated.` This verifies both promote and demote request paths and
their Rust-produced group events on a populated desktop group. After navigating
away and reopening the details view, the recipient displayed `Member` and the
`Make admin` action, confirming the demotion in fresh roster state. This does
not cover admin transfer, Android parity, or multi-member fanout.

### Phase 7 — Account-backed cutover (in progress)
The per-operation cutover has started behind the session operation facade.
When an NCC MarmotApp account is available, onboarding, device linking, chat
and timeline projections, invitations, group operations, text and media
messages, polls, reactions, and account recovery dispatch through the native
`ncc-marmot` bridge. The facade keeps the compatibility implementation for
sessions without a MarmotApp account. Rust account startup loads the
compatibility bundle lazily; active MarmotApp flows do not initialize a second
`MarmotClient` or duplicate account-backed group state.

This is not a flag-day removal of the compatibility engine. Keep the lazy
fallback until every legacy-only feature has either a Rust account operation
or an intentional host-owned implementation, and the corresponding live
behavior has passed. Generic Nostr event handling, NCC signer calls, relay
transport, profile/contact discovery, Blossom transfer, and browser-local
presentation remain host responsibilities; their use is not evidence of
remaining MarmotTS protocol logic. The compatibility engine's remaining
`marmot-ts` imports are inventoried in §1 and should be removed only with an
equivalent migration and regression evidence.

**Open cutover gates:** reliable recipient Welcome receipt and sender retry;
relay outage/recovery and publication convergence; relay-side inbox-query
reliability; remaining attachment and voter-list cases; and the Phase 8
sidebar screen and flow parity audit. Two independent invitee accounts
accepted a batch invitation and received a message in the live run recorded in
§6, so distinct-account batch invitation is no longer an open gate.
The paired Android/NCC identity, device-link, group-history,
and one-account/two-device invitation gates are already recorded in §6/§8 and
must not be repeated as outstanding prerequisites. Linked-device group sync
remains upstream MarmotApp behavior, separately verified by those paired
device checks.

**Next-minor priority order (2026-12-02):** keep the full refactor objective
and Phase 8 parity work in scope, while closing release-risk gates in this
order:

1. **Passed:** clean Dev onboarding with and without kind-0/kind-3 data, the
   generic progress treatment, and distinct-account Welcome acceptance and
   message exchange. Profile/follow entry is not a login prerequisite.
2. **Open:** verify sender-side Welcome redelivery after a failed attempt, then
   interrupt and restore relay connectivity while measuring truthful
   per-relay publication convergence and inbox-query recovery.
3. **Partially passed:** text chat, reactions, polls, and basic text-file
   transfer have live coverage. Still verify image/video/audio/file boundary
   and preview behavior plus populated multi-voter pagination in the Rust
   sidebar.
4. **In progress:** the 380 px Settings, chat-home, populated chat-row, and
   direct-chat presentation checks now pass. Continue the broader
   mobile-to-sidebar screen and interaction parity audit, including remaining
   destinations and less common administration paths.

The paired Android/NCC identity and two-device account behavior already passed;
the remaining work is to prove the open release gates in the current Dev build,
not to repeat that evidence. Automated builds and tests are green, but a release
claim stays open until the live Dev gates above have current evidence.

**Refresh of next-minor Dev evidence (2026-12-04):** two isolated Dev profiles
completed profile-free onboarding, exchanged an encrypted direct-chat
invitation and reply, and rendered the resulting populated chat at 380 px. The
Chats row and Settings hierarchy matched the dark, flat mobile-derived
presentation, and the received message was left-aligned; both renderer logs had
zero errors. This closes the basic populated direct-chat visual check in the
priority list. It does not close Welcome redelivery, relay outage/recovery or
per-relay convergence, media preview/limit edges, live multi-voter pagination,
or the broader Phase 8 parity audit.

**Isolated Dev automation restart (2026-12-04):** the current checkout built
and launched in `/tmp/ncc-browser-refactor-dev-20261204` with
`NCC_DEV_USER_DATA_DIR`, `NCC_AUTOMATION=1`, a fixed local port, and Electron's
X11/GPU switches passed through `ELECTRON_CLI_ARGS`. Companion 0.1.25 packaging,
all five WASM codec checks, MarmotApp sidecar staging, and the Electron
main/preload builds completed. The authorized disposable Agent Control
identity authenticated to the local MCP endpoint; `initialize`, `tools/list`,
and `tabs_list` succeeded. The extension-panel read is still waiting for the
separate `browser://development` approval in this fresh profile. The CUA host
reports no open windows and no X11/Wayland display, and the automation API has
no approval action. No extension-panel or release-gate result is claimed from
this launch; keep the Dev process/profile available for the user to accept the
prompt, then resume the panel checks.

**Current clean Dev onboarding gate (2026-12-02):** in an isolated physical
`/tmp` profile, the current source-installed sidebar opened at 380 px with no
renderer console errors. A generated disposable browser identity had no kind-0
or kind-3 event, so onboarding exposed the retry and reviewed-input recovery
paths. Explicit profile and one-entry follow-list proposals were reviewed and
approved; the account's five configured read/write and inbox relays were also
reviewed and approved. MarmotApp then reported Profile, Follows, Relays,
InboxRelays, SingleDevice, and KeyPackage as passed, and the sidebar connected
to the account. The later profile snapshot retained `Discovery Incomplete`
alongside `Passed`, so this proves the reviewed-input recovery path, not
complete profile discovery from relays. Device discovery found no paired
installation and the disposable smoke account used the confirmed single-device
option; this is not cross-device evidence. The runtime reported zero
conversations, so invitations and populated-chat flows remain open.

This run found and fixed an onboarding payload defect: the InboxRelays editor
has no write-relay field, while the Rust bridge requires an explicit empty
`write_relays` array. The editor now serializes both relay roles and opens the
relay form without sending an incomplete preflight action. The live run
verified both the read/write relay editor and the inbox-only editor through
their MarmotApp review proposals.

**Message deletion parity slice (2026-12-02):** the account-backed Rust path now
exposes MarmotApp `delete_message` through the sidecar, preload bridge, and
session facade. Phase 8 selection supports deleting the signed-in user's own
committed messages for everyone, with an explicit destructive confirmation and
the runtime's published/queued/unknown acceptance state surfaced. Deleted
messages remain represented by the Rust timeline projection as deleted
placeholders. This intentionally does not claim Android's complete deletion
surface: delete-for-me/local history clearing, moderator removal, failed-send
discard, and compatibility-backend deletion still require separate APIs and
parity work. Focused tests cover the account/group boundary and toolbar policy;
live relay propagation remains part of the open Phase 8 verification.

**Failed local send discard (2026-12-02):** exposed MarmotApp's
`discard_failed_send` outcome through the native sidecar and account session.
Only timeline rows carrying the explicit `local_publish_failed` status show a
discard action. The UI confirms the local erasure, preserves the Rust outcomes
for `still_sending` and `not_failed_send`, and purges cached decrypted media
when Rust reports a successful secure discard. This does not use a group
tombstone and publishes nothing. Focused session coverage and native sidecar
compilation pass; live error/retry behavior remains under the Phase 7 and 8
verification gates.

### Phase 8 — Port the mobile UI into the extension sidebar
Replace the prototype panel's independently built interaction layer with the
current White Noise mobile UI implementation, adapted to the extension
sidebar. Reuse mobile screens, interaction rules, and presentation as the
source of truth instead of maintaining a second panel-specific interaction
model. This should remove incompatibilities caused by older group, invite,
media, and message assumptions; it does not replace correct browser transport,
signing, persistence, or protocol adapters.

**Source pin:** Android `marmot-protocol/whitenoise-android` commit
`9429e6ab658f7cb5fe0a8dbe11aed9fc9c811b30`, including its UI pattern guide
and screenshot-tested chat, conversation, settings, account, and media
surfaces. The source implementation is Jetpack Compose, not a browser library;
the sidebar translates its visual hierarchy and interaction contracts into
browser-native components. MDK remains authoritative for shared product
logic and state. The archived Flutter app is not the reference.
The pinned revision's `docs/android-ui-patterns.md` specifies that a changed
editor asks before discard and that the originating page remains available
when the task is dismissed.

**Progress:** the browser translation is in `mobile-ui.css`: semantic
monochrome light/dark tokens matching the pinned Android theme roles,
relationship-based spacing, mobile-style chat
rows with a latest-message preview and localized date, accessible control
sizes, persistent-field treatment, a bottom composer, and consistent
menu/dialog surfaces. Conversation messages now render sender
runs, keeping the author at the start of each run and breaking runs on author,
day, or after 180 seconds. The timeline now has stable localized day
separators (Today, Yesterday, or a calendar date). `panel.html` loads this layer after the
prototype stylesheet, and package staging includes it. Existing event
handlers remain the shell integration boundary; active browser accounts now
use the MarmotApp Rust sidecar for the shared account-backed flows implemented
so far, while the wasm compatibility engine remains for unported features.
The narrow compatibility-session startup now goes through the session layer
and binds its WASM connection to the public key already read by onboarding;
the panel no longer invokes `connectWasm` directly or permits an account
switch between the identity read and engine startup. Focused tests cover the
bound key, relays, progress callback, and rejected invalid inputs.
Chat rows now use separate, named open and options buttons, expose unread state
to assistive technology, and omit the MLS epoch from the list summary.
**Chat swipe actions update (2026-12-02):** the chat list now supports the
Android pattern's optional physical left/right row gestures for read/unread,
mute/unmute, and pin/unpin. Both directions default Off, persist as local
settings, and show the command that will run; archive and delete are excluded.
Touch movement stays vertical-scroll friendly and button interaction is
untouched. Swipes dispatch through the existing account facade actions;
unsupported/pending destinations have no swipe wrapper. Focused tests cover
preference normalization, gesture direction/threshold behavior, and the
settings component.

**Onboarding action fence (2026-12-02):** edit controls in the account setup
screen now disable during a retry or mutation, matching the other onboarding
actions. The delegated edit handler also rejects clicks while an operation is
in flight, so a stale or synthetic event cannot open or fetch an editor against
an onboarding snapshot that is changing. A focused component test checks that
both profile Retry and EditProfile controls are disabled during the operation;
the physical-/tmp Dev run confirmed the concurrent editor click is rejected.
**Onboarding status accessibility (2026-12-02):** the rebuilt step list and
offered-action region now announce updates politely without replacing the
entire region, so retry results and newly available actions are available to
assistive technology. The companion suite and packaged extension build pass.
In the isolated Dev profile, the source-installed sidebar rendered the Account
screen at 380 px: Profile was Passed, Follow list was Needs Input · Missing,
and the remaining steps were Pending. The follow editor opened with no values
and was cancelled without submitting a proposal. Retrying changed the follow
step to Retryable Failure · Discovery Incomplete and kept retry available.
The renderer log was empty; the Dev main-process log recorded ETIMEDOUT and
ENETUNREACH for both configured White Noise relay sockets. This verifies the
visible retry state and action recovery, not screen-reader announcement or
relay-query success. The initial launch required explicit X11 and automation
flags; the live run used the previously authorized auto-approval settings.
**Hide all account-setup stages behind one progress label (2026-12-04):** the
sidebar status mapper now shows `Connecting…` for every intermediate
connection status, not only the current known Rust/relay stage strings. This
keeps future runtime steps from exposing onboarding implementation details;
the explicit `Connection failed` and final connected states remain visible.
The focused onboarding-status component test and complete companion suite pass.
The integrated desktop build also passes with WASM codecs, MarmotApp sidecar,
TypeScript, Electron bundles, and packaged-module verification. This is
source-level verification; the fresh-profile Dev panel remains behind its
Browser development approval.
**Chat-row component update (2026-12-02):** the mobile-style list row now has
its own browser UI component. It builds semantic controls with DOM APIs rather
than interpolated HTML, and accepts open/options and profile/photo callbacks
from the sidebar shell. This separates row presentation from account-specific
navigation and media loading; it is one screen slice of the broader Phase 8
port, not completion of the shared UI cutover. The chat-list empty state now
uses the same component module and receives its connect/invitation action from
the shell; the package builder follows local imports when staging panel modules.
**Timeline component update (2026-12-02):** sender identity/avatar, localized
timestamps, and day separators now come from a dedicated browser timeline UI
module. Profile lookup and avatar rendering remain injected by the account
shell, while the timeline component owns the shared markup and date labels.
Failed and sending outbox bubbles now use that UI module too; the shell passes
in move-to-composer and discard actions, and the component owns the content,
status, and action controls. The ordinary message bubble is now composed by a
separate mobile timeline component as well; the shell injects poll, quote,
media, reaction, profile, and selection handlers while the component owns the
sender run, selected state, delivery status, and reply affordance structure.
**Invite review session fence (2026-12-02):** accept and dismiss completions
now verify the initiating account after each asynchronous operation and only
update or close the review instance that started the action. A delayed action
from a dismissed invitation can no longer close a newer invitation review or
re-enable its controls. Desktop acceptance and linked-Android membership are
verified in §6; live dismissal and broader multi-account invitation review
remain open.

Incoming compatibility and MarmotApp invitations now share a browser-native
mobile card and section-header component; each backend supplies its own title,
detail, and review callback, while compatibility inviter profile discovery can
still update the card detail asynchronously.
**Composer shelf update (2026-12-02):** reply preview and staged-file chips
are now mounted by a shared browser composer component directly above the
message field. Draft text, reply target, and attachment objects remain in the
sidebar session; the component receives display data and per-file remove and
cancel callbacks. The composer action menu now mounts its mobile-style action
rows from the same UI layer, while the shell retains its keyboard controller,
permission checks, and command handlers. The message field now grows with the
draft up to its styled height limit, then scrolls internally; restoring a saved
draft or clearing after send recalculates its height. Quoted-message previews
are also rendered by a mobile timeline component, with the shell resolving the
parent message and supplying a safe author/body fallback.
**Reaction controls update (2026-12-02):** reaction summary pills and the quick
reaction picker now render through `mobile-reaction-controls.js`. The module
owns the accessible pill/picker markup and expanded state; the sidebar supplies
the Rust-backed reaction summary, reactor-details action, and send/remove
callback. This extracts presentation while retaining the account action boundary.
**Poll card update (2026-12-02):** poll question, choices, selection state,
participant summary, and paginated voter disclosure now render in
`mobile-poll-card.js`. Vote submission and paginated vote reads remain injected
from the account operations facade; the component owns the choice/voter UI and
retry presentation. This covers the in-message poll surface, while poll
creation and broader real-browser poll parity remain separate work.
**Group member row update (2026-12-02):** group member identity, avatar,
multi-device/admin role labels, and admin/remove controls now render through
`mobile-group-member.js`. Profile loading and group mutations remain injected
from the sidebar. Profile completion now redraws only while the lookup is not
yet cached, preventing a resolved empty-profile lookup from repeatedly
re-rendering the member list.
**Group details update (2026-12-02):** the group summary rows and admin action
buttons now render through `mobile-group-details.js`; member search/list state,
group settings navigation, and Rust-backed media-policy actions remain supplied
by the sidebar shell. The group details page heading, Back navigation shell,
and content mount now come from the same mobile module. The group editor page,
poll creation page, and forward-message destination shells also mount from
their corresponding mobile form/flow modules instead of static `panel.html`;
the sidebar retains their navigation state and operation handlers.
**Message attachment update (2026-12-02):** accepted/rejected attachment
notices, load controls, and native audio/video/image/file previews now render
through `mobile-message-attachments.js`. The sidebar continues to own the
Rust-backed download operation, per-account object URL cache, retry feedback,
and near-viewport auto-load. Focused component tests cover malformed metadata,
download callback inputs, and accessible preview labels. The companion suite,
repository TypeScript typecheck, and packaged extension build pass; the
380-pixel Dev review remains pending because its local MCP endpoint is
unreachable in this run.

**Sidebar mount lifecycle fix (2026-12-02):** live inspection of the prior
Dev panel exposed a blank sidebar after opening New group, followed by a
missing account-header mount on reload. The screen template was mounted into
`mainView` with `replaceChildren`, which removed the separately mounted
account header and existing subviews/slots. The fix mounts the mobile home
screens into `mainView` with append semantics and removes the obsolete nested
mount slot. It is committed as `477d1b0` and pushed to the working branch;
the focused Rust WASM codec suite passes (5/5), and the complete companion
regression suite passes. The 0.1.17 package was installed through the Dev
browser's normal update flow and checked after a
full profile restart at 380 px. With the disposable Dev signer approval
enabled, the sidebar reconnected the existing account, showed its npub and
active relay session, and restored both existing group rows. New opened the
complete group form; Back returned to the same account and group list without
blanking the panel. This verifies home mounting and connected account
restoration/navigation across restart. It does not exercise group creation,
multi-member Welcome delivery, or Welcome acceptance; those remain separate
open Phase 6/8 gates.
**Group settings form update (2026-12-02):** the sidebar now mounts the
mobile-style group editor from `mobile-group-settings.js` rather than keeping a
second static form definition in `panel.html`. Stable field IDs preserve the
shell's validation, photo lifecycle, relay editing, retention, and Rust-backed
save behavior; form state and operation orchestration remain in the shell.
The packaged `.nccx` build and wasm codec check passed with the locally cached
`wasm-bindgen`/Binaryen tools, and package inspection confirms both the mounted
settings form module and group details module are included. The active Dev
browser MCP endpoint still returns HTTP 401, so this change has not yet been
visually exercised in the live sidebar.
**Shared media update (2026-12-02):** the complete shared-media destination
shell, category tabs, loading list, and load-more control now mount from
`mobile-shared-media.js`, alongside its month-grouped sections, empty and
loaded states, media cards, and preview controls. The sidebar injects decryption/download and
conversation-jump callbacks; account fencing, Rust reads, URL caching, and
timeline navigation stay in the host layer.
**Invitation review update (2026-12-02):** the mobile invitation review
surface is now mounted and populated by `mobile-invite-review.js`. The shell
continues to choose backend-specific copy and owns accept/decline operations,
session fencing, focus restoration, and navigation.
**Poll creation update (2026-12-02):** the poll question, voting mode, option
rows, participant notice, and option add/remove limits now mount from
`mobile-poll-create.js`. The sidebar keeps the group/account validation and
Rust-backed poll publishing operation.
**Group creation update (2026-12-02):** the mobile group creation form now
mounts from `mobile-create-group.js`, including its initial encrypted photo
and retention controls. The sidebar keeps account readiness, Blossom
permission, validation, and Rust-backed group creation.
**Selected invite review update (2026-12-02):** selected invitee identity,
address, optional initial-admin checkbox, and remove controls now render through
`mobile-selected-invite-review.js`. Selection and initial-admin state remain
owned by the contact/invitation shell.
**Contact picker update (2026-12-02):** contact rows, selected states, and
empty-result messaging now render through `mobile-contact-choice.js`. The shell
continues to filter contacts against membership/invite state, lazily resolve
profiles, and route selection to direct-chat or invite operations.
**Group action menu update (2026-12-02):** the chat action menu structure and
state-dependent labels/visibility now render through `mobile-group-menu.js`.
The sidebar still fetches MarmotApp admin capability and dispatches each
selected group operation.
**Message selection toolbar update (2026-12-02):** selection count, action
visibility/disabled state, and the conversation-header switch now render
through `mobile-message-selection-toolbar.js`. The shell continues to own the
selected messages and decides which account actions are available.
Removed the duplicate toolbar controls from `panel.html`; the mobile module is
now the sole owner of its structure as well as its state-dependent rendering.
**Admin handoff update (2026-12-02):** the admin successor dialog now mounts
and renders through `mobile-admin-handoff.js`; the sidebar supplies the
eligible member list and still executes the account-bound Rust transfer-and-
leave operation.
**Invitation delivery status update (2026-12-02):** delivery history, queued
Welcome notices, and retry controls now render through
`mobile-invite-delivery.js`. The shell retains account-fenced reads, retry
submissions, and delivery-state wording.
**Account settings update (2026-12-02):** the account settings surface now
mounts through `mobile-account-settings.js`, including onboarding steps,
proposal and editor mounts, linked-device and inbox actions, and identity
comparison. The extension shell remains responsible for NCC identity access,
onboarding state, host storage, and Rust account operations.
**Account connect action state (2026-12-02):** the chat-home and Account
settings entry buttons now share one mobile presentation helper. Both show a
disabled, announced `Connecting…` state while MarmotApp signer/onboarding work
is in progress, and disappear once the session is connected; failed or
incomplete onboarding restores the action. Component tests cover each state.
**Settings origin navigation (2026-12-02):** opening Settings now replaces the
visible chat-home or conversation destination instead of leaving the
conversation beneath it. Back restores the same conversation and its active
subview only while the initiating account session and group are still active,
and restores focus to the control that opened Settings when it remains
available. A stale account/group returns to chat home. This preserves in-place
editor drafts while following the mobile pattern of returning to the originating
page; focused tests verify the restored view visibility, stale-session/group
fallback, and focus target.
**Onboarding proposal/editor extraction (2026-12-02):** proposal review copy
and the profile, follows, device-discovery, read/write-relay, and inbox-relay
editor fields now render from `mobile-account-settings.js`. The sidebar keeps
action selection, revision/account fencing, editor draft snapshots, validation,
and preview submission. Focused tests cover the rendered field modes and
proposal summary; full companion, typecheck, WASM codec, and package validation
are recorded with this implementation.
**Recovery settings update (2026-12-02):** the private backup page and
replacement-confirmation dialog now mount through
`mobile-recovery-settings.js`. Vault access, encryption, account disconnection,
and restore/reconnect sequencing remain owned by the host shell.
**Chat settings update (2026-12-02):** the relay and invitation compatibility
settings page now mounts through `mobile-chat-settings.js`. The extension
shell retains URL validation, defaults, dirty-state handling, storage, and
relay session updates.
**Retryable profile onboarding update (2026-12-02):** MarmotApp step status,
device-discovery findings, and snapshot-offered actions now render through
`mobile-onboarding-status.js`. A missing kind-0 event continues to offer
`Retry profile discovery` and profile metadata editing; retries invalidate the
cached missing profile and query the account relays again. Action dispatch and
snapshot/revision validation remain in the shell.
**Retry lookup cache follow-up (2026-12-02):** an empty or transiently failed
profile lookup performed after the explicit Rust discovery retry is now evicted
from the profile cache. This keeps a kind-0 record that is published later, or
a relay that becomes available later, discoverable on the next UI refresh
without requiring another account connection. Regression tests cover both
retryable outcomes.
**Invite selection update (2026-12-02):** manual initial-admin choices and
per-recipient invitation outcomes now render through
`mobile-invite-selection.js`. The shell still parses/filters addresses and
owns the chosen admin keys and invite submission.
**Group photo editor update (2026-12-02):** photo selection, remove/undo
state, button labeling, and preview visibility now belong to the mobile group
settings module. The shell supplies photo loading and continues to validate,
encrypt, and submit image bytes through the Rust-backed media path.
**Forward message flow update (2026-12-02):** the target-selection screen,
search filtering, empty state, and retry-status surface now render through
`mobile-forward-messages.js`. The shell retains source-message snapshots,
account fencing, retry policy, and Rust-backed forwarding.
**Invitation task page update (2026-12-02):** the invite/share task form,
initial-admin mount, per-recipient outcomes, and submit/back controls now mount
through `mobile-invite-form.js`. The shell continues to own address parsing,
contact selection, account/session fencing, and MarmotApp or compatibility
submission.
**Contact picker update (2026-12-02):** the new-chat/invite contact picker
page now mounts through `mobile-contact-picker.js`, including search, relay
profile discovery, selected-member review, and direct-address entry. The shell
continues to own filtering, contact resolution, selection state, and navigation.
**Conversation navigation update (2026-12-02):** the conversation title/back
bar, group-options entry, latest-messages affordance, and message-search field
now mount through `mobile-conversation-header.js`. Search execution, group
operations, and timeline positioning stay with the sidebar shell.
**Chat-home header update (2026-12-02):** account identity, connection
progress, and chat-search controls now mount through
`mobile-chat-home-header.js`. The shell continues to update the identity,
status, and search results through their stable element IDs.
**Settings screen update (2026-12-02):** the settings hub and its appearance,
notification, muted-chat, and linked-device destinations now mount through
`mobile-settings-view.js`. Account, chat-network, and recovery forms continue
to mount through their focused mobile modules, while host access and account
operations remain in the sidebar shell. A Dev review found that opening the
hub could leave destination content visible alongside the home screen; every
settings entry now resets destinations to hidden and clears the subview state.
**Chat-home screen update (2026-12-02):** the invite sections, new-chat and
group task entry points, folder bar, empty chat list, and footer now mount
through `mobile-chat-home-screens.js`. The existing invite-review, group
creation, and contact-picker modules mount into its stable screen slots.
**Folder management page update (2026-12-02):** the sidebar's folder manager
now opens as a full mobile-style destination with a back header, create action,
and scrollable folder rows, matching Android's page hierarchy instead of using
a browser modal. Folder rows show assigned-chat counts and descriptions, and
both create and edit use one account-fenced editor. It persists folder name,
description, sort mode (most recent, name, unread first), and whether an empty
folder remains in the quick-filter bar. Chat projection applies the chosen
sort and hides empty folders unless configured visible. The editor also
supports automatic title/description, unread, group/direct, pinned, archived,
and muted filters, plus restoring missing Unread and Groups defaults. The
existing All and Archived controls remain the other two built-in filters.
Mention, draft, pending-send, and participant filters were added in the later
folder rule parity update below; native optimistic-send parity and advanced
participant modes remain open.

The branch package was installed through NCC Browser's normal update review in
the isolated paired-account Dev profile. At 380 px, Manage opened the full-page
destination, and create/edit/save restored the saved name and description. A
configured empty folder appeared in the quick-filter projection and was then
deleted through the confirmation flow; the final manager showed its empty
state. Renderer logs contained only an earlier slow-refresh warning, with no
folder-editor error. Unit coverage verifies empty-folder visibility and all
three sort modes without mutating the input list. This still does not validate
Android rule filters, restoring defaults, populated-folder assignment and sort
behavior in the Dev UI, or the rest of Phase 8.

**Folder delete responsiveness follow-up (2026-12-02):** a repeat Dev smoke
confirmed that a saved `Name` sort survives reopening Edit, then exposed that
deleting an empty folder could save it locally but leave the manager waiting on
an unnecessary full chat refresh. The sidebar now clears the deleted folder's
loaded chat projection after the account-scoped writes and renders immediately;
a regression test verifies only chats assigned to that folder are changed.
The full companion test suite and WASM codec package checks pass. Re-running
the live delete check is pending: two Dev process groups were found sharing the
same profile, producing `RuntimeBusy`; the stale group was stopped, but the
remaining Dev run did not expose its automation endpoint for another UI pass.

**Folder list component extraction (2026-12-02):** folder cards, chat counts,
descriptions, empty state, accessible edit/delete labels, and row callbacks now
render in `mobile-folder-manager.js`; the sidebar injects editor and deletion
actions. Focused component tests cover the populated and empty states and both
callbacks. The full companion suite passes, and the generated `.nccx` contains
the component and panel modules. This remains a component-level UI port; the
live Dev re-check is still pending as noted above.

**Folder assignment dialog extraction (2026-12-02):** the mobile folder module
now mounts the accessible assignment dialog markup and controls; `panel.js`
continues to populate account folders and handle the session-fenced save. The
static duplicate was removed from `panel.html`, and focused component coverage
checks dialog semantics, labels, and submit/cancel controls. Live assignment
verification in the 380 px Dev sidebar passed: the dialog rendered its folder
selector and Cancel/Save actions, and Cancel closed it without saving. This
confirms the extracted markup mounts in the packaged sidebar; populated-folder
assignment and persistence remain unverified.

**Shared sidebar dialog extraction (2026-12-02):** the editor-discard,
account-fenced action-confirmation, reaction-details, and selected-message-info
dialogs now mount from `mobile-dialogs.js`; their operation handlers and live
content remain in the sidebar shell. The equivalent static markup was removed
from `panel.html`. A focused test checks dialog semantics, accessible labels,
live regions, action controls, and message-time elements. The component is not
yet fully reviewed in the live 380 px Dev sidebar; in particular, the editor
discard flow still needs a safe interaction pass.

**Conversation timeline projection (2026-12-02):** mobile timeline ordering,
search across message text, poll choices, and attachment filenames, sender-run
decoration, day separators, pending-send rows, and empty states now live in
`mobile-timeline-screen.js`. The sidebar retains Rust history reads, account
fencing, paging, expiry scheduling, selection state, and message action
callbacks. Focused tests cover those projection rules, the full companion
suite passes, and the staged `.nccx` contains the new module. Live timeline
regression review in the Dev sidebar remains open.

**Conversation scroll behavior (2026-12-02):** `mobile-timeline-scroll.js`
now owns latest-following detection, the top-of-list older-history trigger,
the jump-to-latest action, and media-growth scroll preservation. The sidebar
injects its active group and Rust-backed older-page loader. Focused tests cover
the scroll thresholds and media growth, and the complete companion suite
passes. The clean Dev launch used for the planned live review did not leave a
running browser or a registered automation agent, so this interaction still
needs verification in the actual Dev sidebar.

**Folder rule and default-filter parity (2026-12-02):** the mobile folder
editor now saves account-local automatic filters for title/description,
unread, unread mentions, drafts, pending sends, group/direct type, pinned,
archived, and muted chats. Manual folder
assignments remain included alongside automatic matches, and folder counts
show the combined membership. Existing accounts receive Unread and Groups
defaults once; users can restore missing defaults later. The All and Archived
controls provide the other built-in filters. Stored rules are normalized to
known boolean/string fields and unknown chat types fail closed. Rust's
`PresentedChatRow` already carries unread mention counts, the selected draft
preview, and last-message delivery state; the previous claim that these were
missing from Rust was incorrect. `account_overview` now explicitly projects
those as small derived fields, and the sidebar evaluates the matching rules.
Pending-send membership includes Rust's last-message `Pending` delivery state
and this browser's local outbox. The list renderer now recomputes that local
signal when returning from a conversation, so an in-flight send is included
without waiting for a full account refresh. This sidebar outbox is the browser
equivalent of Android's local `awaitingSendPreview`; it does not claim to
observe another process's in-memory send reservation. Participant filtering now uses MarmotApp's
bounded `group_member_ids_page` operation. The sidebar requests identifier-only
roster pages only when a saved rule references participant keys; failed pages
stay unknown/unmatched and are retried on the next chat refresh. This avoids
the heavier profile-enriched details call. Focused chat/folder projection tests and
`ODIN=/tmp/odin-dev-2026-10/odin cargo check -p ncc-marmot` pass. Live 380 px
Dev review of filter editing, restored defaults, persistence, and participant
matching remains open.

**Participant-filter editor and pending-send projection (2026-12-02):** the
380 px bundled sidebar smoke found that participant rosters were fetched and
matched by the projection, but the editor had no participant-key field. The
mobile folder editor now accepts up to 64 unique public keys or npubs and
restores/saves them with the rule. Folder summaries handle manual folders
without rules and label a single participant correctly. Focused component,
input-parser, folder, and chat-projection checks pass. Package version 0.1.14
was reviewed and installed through the normal Dev update flow. The first live
participant-folder save showed its count was still based on the roster loaded
before the filter was saved; saving a participant rule now refreshes groups so
its count and matching can become current. Version 0.1.15 contains that
follow-up. A fresh package build passes, including all five WASM codec tests,
and the normal Dev update review installed version 0.1.15 in the paired
380 px profile. The previously saved participant key was present when the
editor reopened. Saving that unchanged rule refreshed the MarmotApp roster and
changed the folder count from 0 to 1; selecting the quick filter showed only
the matching populated group. The temporary folder was deleted afterward and
the profile returned to its Unread and Groups defaults. This closes participant
editor persistence and live matching for the tested account. Live pending-send
folder membership remains open.

**Pending-send folder refresh correction (2026-12-02):** focused chat projection
and folder tests cover combining the live outbox with Rust's pending-delivery
state. The Dev profile's bundled package had already been updated to version
0.1.12, so the prototype package version was advanced to 0.1.13 to exercise the
next normal update review. Live account-backed folder verification remains open
because this launch reports no browser identity.

**Paired-profile Dev restart (2026-12-02):** launched the actual Dev build with
`NCC_AUTOMATION=1`, the registered throwaway automation bearer, and the existing
isolated `/tmp/ncc-marmot-parity-clean-03` profile. At 380 px the panel restored
the paired test account and populated `NCC Rust refactor test 2026-12`; Account
settings showed the same MarmotApp account and linked-device roster containing
`This device` and `White Noise Android`. This confirms the current package loads
into the paired profile. The Electron child exited while navigating back to
the folder manager, so filter editing/restoration and assignment persistence
were not exercised in this run.

**Archive rule parity correction (2026-12-02):** Android applies archive state
to all automatic folder rules. Sidebar matching now excludes archived chats
from ordinary rule folders and requires archived chats for archive-only rules,
so folder counts and quick-filter visibility agree with the archive view. A
focused regression covers both directions.
Direct-chat and creator-only group creation, encrypted media/file attachments,
initial group-retention settings, and NIP-88 poll creation/voting now use the
MarmotApp runtime for active accounts. Group creation also forwards an optional
JPEG, PNG, or WebP photo to MarmotApp's founding-image input, so the Rust
runtime encrypts and publishes it as part of group creation; the compatibility
path applies the selected image after creating the group. Creating a group
without a photo does not require media access; the runtime requires the
extension's `blossom:media` permission when initial image bytes are supplied.
The compatibility path still uses the
wasm-backed engine for unported operations; authenticated inbound application rumors on that path
are strictly decoded and id-verified by an extension-owned adapter rather
than MarmotTS. Group details report the real encrypted-media policy and allow
admins to enable it. WASM group-photo
read, replace, and clear now use an extension adapter over the Rust image
component codec: browser code handles image encryption/decryption and uses
the scoped Blossom request permission for transfer. Newly created WASM groups seed an empty image
component so later updates have a negotiated slot. The populated-group photo
wire format now has regression coverage against MarmotTS's canonical
encoder/decoder and encryption helpers, including signed Blossom upload
authorization. MarmotApp-backed groups use MDK's Rust image upload, download,
and clear operations instead. The live MarmotApp group-image path is now
verified in a populated paired group; the compatibility/wasm image path still
needs live verification.
Group/admin/folder/poll/recovery dialogs now use named modal semantics, move
focus into the active dialog, contain keyboard tab movement, close on Escape,
and restore focus when dismissed.
The new-chat, group-options, and composer menus now share one keyboard handler:
focus enters the actions, arrow/Home/End keys move between them, Escape
restores focus, and Tab leaves the menu without trapping sidebar navigation.
MarmotApp chats keep invite
and contact actions available; media actions are shown only when the Rust
group-details projection enables encrypted media.
Chat-menu rename and leave now use the shared account operations facade for
both MarmotApp and compatibility sessions; the Rust rename reads and preserves
the current description. Focused session tests cover backend dispatch for both
actions. Member removal and the compatibility admin handoff now use that same
facade; tests cover those compatibility dispatches as well. This narrows
backend-specific behavior in the panel shell but does not complete the Phase 8
UI cutover.
The group editor now includes shared relay routing for admins. The MarmotApp
sidecar reuses the group's current Nostr transport id, validates the relay
component, and rejects the change unless the connected account is an active
group admin; the compatibility session delegates through the same UI facade.
Relay-input normalization, Rust component encoding, and backend dispatch have
focused tests. The optimized WASM build and validated `.nccx` package pass
with the locally cached `wasm-bindgen` and `wasm-opt` binaries. Live Rust
group-relay mutation is still unverified in Dev: the isolated Dev endpoint
currently reports no `browser://development` session grant and lists only
`example.com` tabs, so the extension panel is not available for live inspection.
The group editor now saves relay changes, photos, profile fields, and retention
through one session operation for either backend. The panel validates the form
once; the compatibility photo bytes are cleared after upload, and Rust send
dispositions remain visible to the UI. Focused facade tests cover both routes.
Group details also offer `Enable encrypted photos and files` to Rust-backed
admins when the policy is absent. The sidecar verifies active admin status and
encodes the HTTPS Blossom v2 policy with MDK's codec before the component
update; compatibility and Rust actions now share the same UI operation. The
codec test and backend-dispatch tests pass; live Rust policy mutation remains
unverified until the isolated Dev profile grants browser-development access
and exposes the extension panel.
Appearance now follows the pinned Android theme choices: System, Light, Dark,
and AMOLED black. The selected mode is saved locally and applies immediately;
theme variables cover both the prototype shell and the mobile UI layer. A
focused regression test covers accepted modes, invalid-value fallback, and
document-root application. Settings now opens Appearance as a separate page
with Back/Escape focus restoration, matching the mobile settings navigation
pattern. Chat network relays and invitation compatibility now live on their
own Chat settings page, with a page-scoped save action and the same focus-safe
Back/Escape navigation. Account onboarding and identity controls, plus chat
backup/restore, now also open dedicated settings destinations. Linked devices
is nested under Account and returns there with focus restored; connecting from
Account keeps the onboarding status in view. The desktop notification toggle
now persists immediately in its Notifications page instead of depending on a
save action in Chat settings; storage failures restore the prior toggle state.
The companion suite, TypeScript check, CSS parse, and optimized package build
pass. Live navigation, theme selection, and contrast review at the supported
sidebar width remain to be checked in Dev.
The legacy shell palette now uses the pinned semantic surface, outline,
on-surface-variant, primary-container, and AMOLED border roles as well, so
prototype components and the mobile layer no longer render different colors
for the same theme mode. System mode follows the same role values as explicit
Light or Dark according to the browser preference.
**Dev launch attempt (2026-12-02):** a fresh `/tmp` profile and
`NCC_AUTOMATION=1` were used for `npm run dev`; companion packaging, WASM codec
checks, Marmot sidecar build, and Electron main/preload compilation succeeded.
Electron then exited before creating a browser window because this managed host
selected Wayland and failed graphics/platform initialization. Forcing the X11
environment hint or unsetting `WAYLAND_DISPLAY` did not change that selection;
passing an Ozone switch through Electron Vite's post-entry argument list also
did not launch the app. No sidebar behavior or visual state was verified in
this attempt; live Phase 8 review remains open.
Account connection announces signer, WASM, storage, MLS-restore, relay, and
chat-loading stages through a polite status region instead of a single
indeterminate label. An initial clean profile verified package installation,
connection, invitation refresh, and restart at the supported 380 px sidebar
width, but had no group history. Populated group, conversation, file, poll,
reaction, and MarmotApp group-photo coverage was added in later paired-profile
follow-ups below. Compatibility image behavior, broader attachment types,
administration, invitation/Welcome, and relay recovery remain separate gates.

The WASM-backed invitation review now identifies the authenticated inviter
using their fetched profile name when available, with a formatted public-key
fallback. The group title remains generic because the current engine facade
does not expose a Welcome preview with group metadata.

Account settings now have an expandable identity comparison section showing
the full Nostr public key and the Rust engine's stable Marmot `self_id()` as
selectable public identifiers. This gives the required Android/browser
identity-parity check a direct, comparable value on the browser side; the
cross-device gate later passed (see §8). The compact chat header stays
unchanged until the user opens this secondary account detail.
Each displayed public identifier now has an accessible copy action, allowing
the value to be transferred directly into the other device's comparison
surface. Clipboard failures are reported in the panel status message, and
focused coverage checks exact-value copying and unavailable-value handling.

MarmotApp account onboarding now exposes each Rust-reported setup step and
status in Settings, and offers an explicit resume action when setup returns
pending or fails. Resuming uses the same account ref and active NCC signer,
then refreshes the account summary on success. This improves the browser host
for MarmotApp onboarding; it does not establish parity with Android or prove
cross-device account recognition.

Group details now use the same member identity hierarchy on both Rust-backed
and compatibility paths: profile name (or formatted-key fallback), public key,
avatar, and role. Sidebar spacing keeps identity readable beside administration
actions at narrow widths. Group details now open as an in-panel destination
with a Back affordance, Escape handling, and focus return, matching the mobile
navigation contract while preserving both data paths. Group profile, photo,
and retention editing also opens as a conversation destination, with Back and
Escape returning to group details; both MarmotApp and compatibility save paths
remain intact. The media library is now partially ported (see below).

The desktop Notifications settings now mirror the mobile parent-and-destination
hierarchy: a Notifications page contains the desktop alert preference and a
Muted chats destination. Muted chats lists conversations and unmutes through
the existing host operation, covering MarmotApp-backed and compatibility
chats while keeping mute state local to the current installation. Back and
Escape from Muted chats return to Notifications and restore focus to its
Manage muted chats control. Android-only OS permission, push-delivery, and
notification-sound controls remain platform-specific and are not exposed by
the desktop extension.

Linked-device and chat-history controls now open a dedicated Settings page
instead of expanding inline inside the Account card. The Rust MarmotApp link
snapshot, pairing-code confirmations, link preferences, and device-management
actions remain on the same sidecar path; Back and Escape return focus to the
Linked devices entry point.

The desktop MarmotApp sidebar now has a Shared media destination with Photos, Videos,
Audio, Files, and Links tabs. The desktop host asks the native Rust timeline
for each attachment category with a stable cursor, and continues loading pages
on demand. The Android-inspired library uses month sections and visual grids;
visual items download/decrypt through the Rust runtime and can jump to their
source message. URL links are projected from Rust timeline rows. The dedicated
gallery pages all timeline rows for links because MDK currently filters media
attachments rather than URL tags.
The gallery now opens as an in-panel destination instead of a modal, with Back
and Escape returning to the conversation. Its category tabs support arrow,
Home, and End keyboard navigation, and selecting a media item returns to its
source message. This matches the mobile page-navigation contract while keeping
MarmotApp's Rust timeline and encrypted download operations as the data layer.
At the time of this initial port, the gallery was MarmotApp-only because
compatibility history lacked a stable cursor and source-message paging
contract. The compatibility adapter has since gained composite cursor paging,
category filtering, older-source navigation, and attachment-index-aware
previews, as recorded below. New-chat, group-options, and composer menus now
share one keyboard-navigation handler
for arrow, Home, End, Escape, focus restoration, and Tab traversal; full
companion tests and the packaged build pass for this UI refactor.
Compatibility history now also has a session-owned composite `(created_at, id)`
cursor, deterministic tie ordering, and `has_more_before` paging. Conversation
history and shared media can use this normalized page contract on both
backends; compatibility gallery category filtering uses the extension-owned
attachment parser, source jumps page older messages, and previews select the
corresponding compatibility download result. Focused tests cover tied
timestamps and per-attachment preview selection. Live populated compatibility
gallery behavior remains part of the Dev verification gate.
Shared-media paging now projects image, video, audio, file, and link items in
the session facade for both normalized timeline sources. The panel consumes
the same gallery item shape and owns only pagination state and rendering.
Focused tests compare Rust and compatibility item projections; populated
gallery parity remains part of live Dev verification.
Gallery cards now use a separate preview control and source-message action
instead of nesting media controls inside a whole-card button. The Audio tab
downloads/decrypts through the selected backend facade and renders a native
audio player. Panel syntax and the full companion suite pass; a live gallery
playback check remains pending Dev access.

Preview downloads now capture the initiating account and group before the
asynchronous fetch starts. A late result is cached under that original
conversation key only while the initiating session is still current; if the
account disconnects or changes during the fetch, the returned bytes are
zeroed and discarded before creating an object URL. A preview is installed
only while the same session and gallery remain active, avoiding cross-account
cache contamination after a fast account or chat switch. Panel syntax,
whitespace checks, and the full companion suite pass; this race guard still
needs live Dev exercise alongside gallery playback.

The optimized extension package also builds successfully with this gallery
and session-race handling in place. The remaining gallery gate is live
populated compatibility browsing and playback in the Dev profile.

**Gallery playback lifecycle progress (2026-12-02):** audio and video previews
now pause and rewind when the gallery task closes or its category changes, so
hidden gallery content cannot continue playing behind the conversation or a
different category. Focused lifecycle tests cover both players and a missing
gallery root. This is an interaction parity improvement; live populated gallery
and playback verification remains required.

**Reduced-motion parity progress (2026-12-02):** jumping from a gallery item
to its source message now uses instant scrolling when the browser reports
`prefers-reduced-motion: reduce`, while retaining smooth scrolling otherwise.
Focused tests cover both preferences and unavailable media-query support. This
implements the pinned Android interaction guide's reduced-motion requirement
for this navigation action; live sidebar review remains part of the Phase 8
gate.

Poll creation now follows the same full-page conversation navigation pattern
instead of a modal. Back and Escape return to the conversation and restore
focus to the composer action button; submissions still route to MarmotApp's
Rust poll API for active accounts and the compatibility adapter otherwise.

Shared reaction and poll actions now go through the connection's UI operation
facade instead of branching on backend inside the panel event handlers. The
facade binds Rust calls to the active MarmotApp account, normalizes Rust poll
inputs, and preserves the compatibility client's existing arguments. Six
focused tests cover Rust and compatibility reaction add/remove and poll create
and vote dispatch. Timeline paging, paginated poll votes, and attachment
downloads now also go through the facade; it preserves the compatibility
history/download contract and binds Rust media reads to the account, source
epoch, and attachment tag. Two focused tests cover account-scoped timeline and
media arguments. The rebuilt workspace extension passed a live reaction
add/remove round trip in the paired NCC Browser profile. A small encrypted
text fixture was accepted by one relay, downloaded and decrypted in the
conversation, then found in the Files tab through Rust timeline paging. The
bounded renderer log showed only prior slow-refresh warnings and no new errors.
The paired NCC Browser dev build also posted a clearly labeled single-choice
Rust-backed poll, cast a vote, and showed the resulting `1 participant` tally
and selected option; no renderer errors were recorded. Other media types and
relay recovery still need live flows.

Timeline pages now normalize both runtimes to the same message id, timestamp,
retention, tag, and presentation fields inside the session facade. Conversation
paging, older-message cursors, and shared-media cards no longer branch on the
backend to interpret Rust rows or compatibility history. Facade tests verify
Rust projection and compatibility cursor behavior; live populated history and
gallery parity remain browser verification gates.

Reaction pills now open a filtered details dialog listing the people who
reacted, following the pinned Android reaction-details interaction; the
separate quick-reaction control still performs add/remove actions. Both the
MarmotApp and compatibility projections retain sorted, unique reactor keys,
and the current account can remove its reaction from the details view. Focused
projection tests cover reactor identity. The full companion suite, panel
syntax check, and optimized package build pass; live rendered detail behavior
remains part of the Dev UI review.

The composer menu now offers message selection mode. It shows a live selection
count, accessible per-message checkboxes, Copy for selected text, and Reply
when exactly one supported message is selected. Save is offered when every
selected message has an accepted attachment and downloads through the active
session operation. Late batch plaintext is zeroed if the user switches
conversations during download. The selection bar replaces the normal
conversation header and Escape or Cancel exits the mode. Populated selection
behavior remains part of the Dev UI review.

Message selection now also offers Info for one committed message and Forward
for an atomic selection of forwardable text chat messages. Mobile permits a
pending local text send to be copied or forwarded using its accepted content;
pending media is blocked until its source bytes are durable. Forward lets the user
choose multiple destination chats, preserves source order, omits sender and
source-chat attribution, and sends through the account-bound shared session
operation. Partial destination failures are reported, and the UI refreshes
after any saved sends. Non-message records are not forwardable. Media
selection captures accepted
attachments, materializes each source once through the session facade, and
sends fresh encrypted copies to selected chats with the original caption.
Pending, expired, malformed, view-once, and sticker messages are blocked.
Per-message media remains capped at 25 MiB, and retained plaintext across the
whole selected batch is capped at Android's 32 MiB forwarding limit.
Forwarding stops on account/chat changes and clears temporary plaintext byte
buffers after fan-out. Per-target outcomes preserve successful earlier sends
if a later send fails; the open forward sheet can retry from each destination's
first unsent message without duplicating completed sends. Retry state is held
only in the current sidebar session, rather than Android's durable retry queue.
The focused session test verifies one-time source materialization, partial
destination retry without duplicate completed sends, metadata preservation, and
plaintext-buffer clearing. The companion test suite and `.nccx` package build
pass. Live media forwarding and retry behavior remain Dev gates.
The shared timeline projection now carries the Rust sticker marker, and the
selection rules suppress Info, Reply, and Save for pending local sends while
blocking stickers and pending-media content from the forward path. Pending
local text sends remain forwardable, matching the pinned mobile eligibility
rules.

Destination validation, active-session checks, media materialization, backend
dispatch, ordered submission, and per-chat outcomes now live in
`forwardMessages` on the shared operations facade; the panel only gathers the
selection and presents results. Both the Rust-backed and compatibility send
implementations are reached through the facade's existing `sendMessage`
operation; the previous text-only forwarding implementation was removed.

The selection toolbar wraps at narrow widths to keep its actions reachable.
The full root `npm run build` now passes: NCC Search and Site Publisher build,
the WASM release is regenerated with `wasm-bindgen` installed under `/tmp`,
the WASM codec tests pass, the `.nccx` is packaged, the Marmot sidecar builds,
TypeScript checks pass, Electron main/preload/renderer bundles build, and the
packaged-module check passes. Live Dev installation and sidebar interaction
remain open: the disposable profile's Electron process exits during graphics
initialization before its automation endpoint becomes available, despite an
X11 launch and disabled GPU acceleration. The configured port refuses
connections, and the connected Dev MCP tools still return HTTP 401.

MarmotApp attachment downloads now keep per-item outcomes: if one Rust media
read fails, successfully downloaded siblings remain available and the UI can
report the unavailable item without discarding the rest of the batch. Audio
attachments now render an inline browser player after download and retain a
separate save link; video and image previews keep their existing renderers.
This is an implementation step only; audio/video/file transfer and rendering
still need live flow verification.

MarmotApp message-retention filtering and refresh scheduling now share a small
adapter over Rust's `retention_expires_at` projection. Expired rows are removed
at the expiry boundary, and the conversation schedules its next refresh from
the earliest future Rust-projected expiry. Focused tests cover boundary,
missing-value, and earliest-expiry behavior; live expiry still needs a
short-retention round trip in the paired account.

Text and attachment sends now share one session operation, as does the
post-failure history check. The Rust branch encodes bounded attachment files,
clears each temporary byte buffer, and retains MarmotApp's per-relay
disposition. The compatibility branch keeps its existing send helpers and
local-history save behavior behind the facade. Focused tests cover both
backends, reply tags, pre-publish ids, stored-message lookup, and byte clearing;
the sidebar no longer selects a backend in its primary send handler.

The first live `View votes` attempt found the UI requested 200 records while
`ncc-marmot` enforces a maximum page size of 100. The panel now requests 100,
matching the sidecar contract. After a dev reload, the poll vote page showed
`Option A: You` and `Option B: No votes`, with no renderer errors. Focused
adapter expectations were updated to the same page size.

Group details and chat actions now use the same connection operation facade.
Rust group-detail requests and actions (including chat options, read markers,
and invitation decisions) are bound to the active MarmotApp account, while the
compatibility path retains its existing call contract. Focused tests cover
account binding for details and actions. The live paired NCC Browser dev build
showed the populated Rust-backed group's details, members, admin role, linked
device count, relays, retention, and media policy; the renderer log was empty.
This verifies the detail read and UI projection. Chat mutations and invitation
decisions still need live flows.

The first current-source check exposed a navigation edge case: selecting
`Group details` from the chat-list menu filled the details subview inside the
still-hidden conversation. Both the MarmotApp and compatibility branches now
open the selected conversation context before showing details. After updating
the installed source, the 380 px dev sidebar opened details directly from the
chat-list menu and displayed the Rust-backed group's members, admin role,
relays, retention, media policy, and linked-device count. `Edit group details`
then opened the account-backed settings form with the current group name,
description, photo controls, and retention value; no save was submitted. The
renderer log was empty. This verifies group-detail navigation and settings
reads, not settings mutation or member administration.

The invitation screen's `Dismiss all` action now applies to both compatibility
and MarmotApp invitation lists. MarmotApp declines use the active connection's
account-scoped chat-action facade; the action stops if the account changes and
refreshes both lists after a partial failure. This closes a desktop UI gap
where the bulk action was hidden whenever only Rust-backed invitations were
present. Live mixed-source and MarmotApp-only bulk-dismiss checks remain open.

The chat-list `Chat options` control previously opened a menu that lived inside
the hidden conversation view, making the list menu invisible. The shared chat
menu now lives at the sidebar-shell level and opens relative to either the
chat-row or conversation-header trigger. Both triggers expose `aria-expanded`,
and the menu supports arrow, Home/End, Escape, and Tab behavior with focus
return on Escape. In the paired NCC Browser dev profile, the list menu opened
at 380 px, ArrowDown/End/Escape closed it cleanly, and pin then unpin both
completed through MarmotApp and restored the test chat's original state. No new
renderer errors appeared; the bounded log retained only a slow chat-list
refresh warning.

The sidebar’s `＋ New` menu now follows the same keyboard interaction pattern:
opening it focuses the first available menu item; ArrowUp/ArrowDown wrap, Home
and End move to the first/last item, Escape closes and restores focus to the
trigger, and Tab closes the menu. Selecting New group moves focus into the group
name field. Source syntax and repository diff checks pass. Live keyboard
verification in the NCC Browser dev profile now passes: at 380 px the menu
opened, ArrowDown focused New group, End focused Set up invitations, Escape
closed it, and Enter reopened it from the restored New trigger. The renderer
log contained no errors.

The conversation composer’s action menu now has an explicit accessible name,
and all dismissal paths share one state update for the menu and trigger. Escape
returns focus when the menu owned focus; outside clicks, Tab, and transitions
into the invite, attachment, and poll flows close it without stealing focus.
The companion suite passes (43 tests), as do `node --check` and `git diff
--check`. In the current-source 380 px Rust-backed conversation, ArrowDown and
End moved focus through the action menu and Escape closed it; the renderer log
contained no errors.

The facade now also owns shared group membership changes, group photo download
and update, profile and retention edits, direct/group creation, text/media
sends, and MarmotApp invitations. The panel passes group/session objects to
these operations rather than supplying the account reference at each call.
Focused adapter coverage verifies all Rust calls receive the connected account
and the correct group, peer, and payload arguments. The extension production
bundle builds and the full companion test suite passes. The latest live dev
profile started disconnected and its reconnect attempt reported onboarding
needs-input, so this expanded set of mutations has not yet been exercised
against the populated paired account. Live member, settings, invite, and
message-send flows remain open gates.

Group-photo reads and clears now also route through the shared operations
facade. MarmotApp reads fetch the account-scoped Rust detail and image data;
compatibility reads keep their scoped Blossom transport. Clearing uses the
same operation for Rust and compatibility groups. Focused tests cover both
dispatch paths, and compatibility image bytes are cleared after preview blob
creation. Live compatibility-image verification remains open.

Compatibility group enumeration, legacy timeline history reads, and legacy
invitation reads now also go through named session operations. The panel still
combines those compatibility results with the MarmotApp chat projection, while
backend-specific reads stay inside the adapter. Focused coverage verifies the
legacy dispatch and empty results for a Rust-only session.

Compatibility group and history event subscriptions now also live behind the
session facade. The panel retains only refresh, unread, and desktop-notification
behavior; it keeps the returned cleanup handles and removes all listeners when
disconnecting. Callbacks are scoped to the originating client so late events
cannot update another account's sidebar. Focused tests verify listener removal;
live reconnect and notification behavior remains part of the Dev gate.

Compatibility group-change watching and invitation refresh subscriptions now
also belong to the session facade. The panel receives one cleanup function and
guards refresh callbacks against a replaced connection; changing accounts
removes both the group watcher and compatibility invitation listeners. Focused
coverage verifies event forwarding and idempotent cleanup. Live relay and
invitation refresh behavior remains part of the Dev verification gate.

The compatibility relay-settings path now delegates group enumeration,
admin-eligibility planning, and per-group relay updates to the session facade.
The facade now also updates compatibility relay subscriptions, replacing direct
panel access to client relays, group subscriptions, and invitation listeners.
WASM refreshes its account-bound group watcher; MarmotTS refreshes group and
invitation subscriptions and reports per-group relay outcomes. Focused tests
verify the account key, group selection, relay payload, subscription cleanup,
and both backend routes. The panel now calls one `applyRelaySettings`
operation for MarmotApp, WASM, and MarmotTS and uses its normalized refresh
result, with no runtime-kind relay branch. Live relay recovery remains an
independent verification gate.

Local chat deletion, compatibility history clearing, and compatibility group
refresh after member removal now also live behind session operations. Rust
chat deletion routes through the account-scoped `delete_local` action. Focused
tests verify the local history and compatibility paths plus Rust account
binding; the panel no longer reaches into those group storage APIs directly.

The empty-state invitation setup action now calls one session operation that
publishes a key package through MarmotApp for Rust accounts or the
compatibility client otherwise. The operation normalizes key-package readiness,
relay acceptance, pending relays, failures, and inbox relay outcomes; the panel
renders its summary without selecting a backend. Focused tests verify both
dispatch paths and success, pending, failure, and empty-response outcomes;
live invitation setup remains part of the pending Dev verification.

Reaction summaries now also use one session operation: MarmotApp timeline
projections are mapped from Rust reaction state, while compatibility history
continues through its existing reaction adapter. The panel no longer selects
or imports a backend-specific reaction projection. Focused tests cover both
data shapes; the broader UI cutover remains incomplete.

Account backup and restore now also route through session operations. They
use the extension-owned lazy recovery module, bind both actions to the
connected account, and reject a restore request for a different account. The
panel captures the operation before disconnecting for restore; focused tests
cover account binding. A live Blossom/vault round trip remains unverified.

The chat list's compatibility and MarmotApp row mappings now live in a focused
projection adapter instead of separate inline object construction in the
panel. Both sources produce the shared card shape for title, latest-message
preview, member count, lifecycle state, ordering, and local display state.
Focused tests cover both source shapes and structured Rust titles. This is a
data-shape step toward the mobile UI cutover, not evidence of full screen or
interaction parity.

Conversation history and Shared media now consume one MarmotApp timeline-row
projection for message identity, content/tags, source epoch, expiry, deletion,
reaction, and poll state. Focused tests cover complete and optional row fields.
This prevents the two surfaces from silently losing different parts of the
Rust timeline record as their UIs evolve.

Poll rendering now consumes a shared view model for both Rust and
compatibility timelines. It normalizes options, vote totals, local selection,
participant count, open/closed state, and whether voter details need cursor
pagination. The panel renderer no longer branches on backend for poll content;
focused tests cover latest-vote compatibility behavior and MarmotApp summaries.
The next NIP-88 `endsAt` timestamp also schedules a transcript refresh even
when group message retention is disabled, so voting controls close without
waiting for an unrelated render. The timestamp boundary has focused coverage.

Linked-device snapshots and actions now pass through account-bound session
operations: start/cancel/confirm/link/decline, rename, device settings, and
removal. The panel retains confirmation, device label, and checkbox UI, while
the facade validates supported actions and supplies the active account
reference. Focused tests cover every operation and reject unknown actions;
the live paired-device flow remains an explicit verification gate.

The active MarmotApp session facade also owns account-overview refreshes, the
long-poll update stream, and inbox-relay health checks. Connected sidebar
handlers no longer call those sidecar APIs directly, and the inbox check
captures the initiating session so a late response cannot update a switched
account's UI. Onboarding and relay configuration remain connection setup
operations and are still wired at the panel boundary.

Account restore and first-run onboarding now run through a tested session
operation that selects the matching account, reattaches the active signer,
resumes onboarding, retries discovery-relay setup when that action is offered,
and reports snapshots back to the browser shell for rendering. The panel no
longer owns that onboarding protocol sequence. Focused tests cover new-account
discovery retry, staged snapshot updates, and rejection of a device-unlinked
account. The remaining onboarding editor and review actions now use an
immutable account-bound operation set for overview, device-link snapshot,
cancel, refresh, and proposal/retry actions. Panel handlers no longer pass the
account identifier separately for each onboarding operation; unscoped sidecar
calls are limited to relay-runtime setup and signer attachment during relay
changes. Focused tests verify account binding and the revision/recovery-epoch
arguments.

Saving Chat relays on an active MarmotApp session also dispatches through the
session facade. It retains the sidecar restart, signer reattachment,
account-identity check, and rollback to the previous relay set; panel code no
longer coordinates those runtime calls. Initial relay configuration still
belongs to browser connection setup before an account session exists.

Group details now use one sidebar renderer for MarmotApp and compatibility
groups. The operation facade projects compatibility snapshots into the same
group/member data shape returned by Rust, so member roles, media policy,
retention, relay summary, and admin controls share the mobile-style screen.
Backend-specific member mutations remain behind facade operations. Focused
projection coverage verifies both backend shapes; live rendered parity remains
part of the Dev-browser UI gate.

Group settings now open one common form for both backends. It loads the same
normalized group details, relay list, retention value, and shared image reader;
the existing save operation dispatches metadata, relays, retention, and photo
updates through the selected session backend. This removes the separate
MarmotApp settings screen setup and avoids depending on a compatibility group
instance to populate Rust-backed forms. The common form still needs a live
380-pixel sidebar review in Dev.
Changed group settings now prompt before leaving the editor, with a named
discard dialog and focus-safe Keep editing action on Back or Escape. Photo
removal is staged in the form and dispatched with the other settings on Save;
Rust and compatibility facade tests cover both clear-image routes. The full
companion suite, panel syntax check, and optimized package build pass. Live
discard/focus behavior remains part of the 380-pixel Dev review. When a group
has no current photo, the same control clears a newly selected file without
submitting a group mutation.

Member removal from that shared details screen now uses one handler for both
backends. It captures the active session, submits through `removeMember`,
refreshes the shared chat projection, and redraws the same details screen;
runtime delivery dispositions still distinguish pending and uncertain Rust
operations. The old split handlers and compatibility-only instance refresh
were removed.

Admin promotion/demotion now uses the same member-action handler and the
facade's capability-gated `updateGroupMember` operation. Rust account-backed
groups dispatch the role update to MarmotApp; the compatibility runtime
continues to expose removal but rejects unsupported role changes. Confirmation,
refresh, and delivery messaging are shared, while MDK remains authoritative
for admin policy such as last-active-admin rules.

Conversation loading now uses one normalized `timelinePage` operation for
both backends. The facade supplies compatibility history with projected
retention-expiry timestamps and marks MarmotApp pages for cursor handling; the
message renderer no longer reads the compatibility group's retention settings
or chooses a backend-specific history source. Both paths now share filtering,
expiry scheduling, search, sender grouping, and message-row rendering.

Saving Chat relays on an active MarmotApp session now also dispatches through
the session facade. It retains the sidecar restart, signer reattachment,
account-identity check, and rollback to the previous relay set; panel code no
longer coordinates those runtime calls. Initial connection now uses one
`connectMarmotAppAccount` session helper to configure relays, restore or onboard
the selected signer, and read account/device-link state before constructing the
UI session. It publishes the account-bound operation handle as soon as the
account id is known, so incomplete onboarding remains retryable after connect
reports that setup needs attention. The same handle is reused by every editor
and action and cleared on cancellation or disconnect; handlers do not rebuild
wrappers from a mutable global account id. Focused tests cover ordering,
account binding, pending onboarding, and returned state.

Focused verification for this addition: `node --check` and TypeScript checks
passed; `cargo fmt -p ncc-marmot -- --check` passed; all six native Marmot
sidecar tests and the release build passed; `npm test -- --run
test/extensions.test.ts test/extension-registry.test.ts` passed (32 tests); the
companion package build and WASM codec checks passed. A populated live Rust
timeline remains unverified. The Android/browser identity and one-group
history gate is verified in the dated Phase 6 evidence; remaining populated
flow gates are tracked there.

Device-link actions now refresh both the MarmotApp device-link snapshot and
linked-device/account overview after starting, confirming, cancelling,
accepting, declining, renaming, changing settings, or requesting removal. This
keeps the onboarding and linked-device cards in sync with the sidecar mutation
instead of relying on the next periodic refresh. The live paired-device flow
still requires verification in the NCC dev browser and Android emulator.

The account-backed sidebar can now finish connecting and render MarmotApp
chats, invitations, and timelines when the compatibility wasm engine fails to
initialize. Wasm group loading, invite loading, update subscriptions, and
unconfirmed-message state are conditional on the wasm client; MarmotApp-backed
operations continue through the Rust sidecar. This keeps wasm as a fallback for
unported compatibility flows instead of a startup dependency for the Rust
account path. Relay changes on this fallback-free session are saved locally
and require an NCC Browser restart to reconfigure the already-running sidecar.
Before falling back after a wasm startup error, the panel rechecks the active
signer key and aborts if the browser account changed during startup.

The conversation view now offers a floating “Latest messages” action whenever
the reader is away from the newest timeline entries. It preserves the mobile
chat affordance without taking height from the sidebar's scrollable timeline,
and stays hidden while searching. Media load events refresh its visibility as
message row heights change. Populated NCC Browser verification remains part of
the outstanding live-flow gate.

Conversation sender presentation now follows the pinned Android rules: sender
runs end after 180 seconds or a local calendar-day change; direct conversations
and the local user's messages omit sender labels; received group runs show the
sender name at the start and avatar at the end. MarmotApp chats use MDK's
`conversation_kind`, and fetch the stable roster count when a group needs the
two-member direct transcript treatment. This policy lives in the small
`timeline-presentation.js` browser adapter and is covered by focused boundary
tests. The companion packager includes the adapter in the `.nccx`; package,
codec, and TypeScript checks pass. Populated live rendering still needs browser
verification.

The first browser account connection now runs MarmotApp's pinned onboarding
checks immediately, until completion or a Rust-reported user decision. The
sidebar dispatches Rust-reported retry/reconnect, optional-step skip,
single-device acknowledgment, relay-repair preview, repair approval, and repair
cancellation actions through `ncc-marmot`, preserving the current revision and
recovery epoch where required. Single-device continuation, optional skips, and
repair approval require explicit confirmation. The host reloads MarmotApp's
current onboarding snapshot before each mutation and requires the submitted
revision, recovery epoch, target step, and offered action to match it.
The sidecar serializes onboarding mutations so concurrent IPC actions cannot
both validate against and act on the same snapshot.
The single-device acknowledgement compatibility bridge applies the same guard.
MarmotApp's proposal fields are
shown as text before approval, including the proposed profile fields, exact
follow-list public keys, relay role changes, and discovered device packages.
Profile fields, follow-list public keys, read/write or inbox relays, and device
discovery sources now have sidebar editors. The first three submit nonpublishing
proposals to MarmotApp; discovery sources use MarmotApp's separate retry API
and never alter the published relay list. Nothing is published until the user
approves the displayed revision. The live account onboarding flow still needs
verification in NCC Browser. The Rust host rejects actions that are stale,
unoffered, or target a different onboarding step; five focused unit tests cover
action mapping plus the profile/follow/discovery, relay, and single-device
action pairings, including stale revisions and recovery epochs.

Retrying the Profile onboarding check now also invalidates a cached missing
kind-0 result for the connected account and re-queries profile metadata after
the Rust retry. This lets an account whose profile event was published after
initial discovery recover its displayed profile without reconnecting. The
companion suite (43 tests), `node --check panel.js`, and root TypeScript checks
pass; live onboarding retry remains part of the pending NCC Browser flow gate.

Work items:
- Identify reusable screens, components, styles, assets, and the app-facing
  data contract from the pinned Android source. Current White Noise mobile UI
  lives in separate [Android (Jetpack Compose)](https://github.com/marmot-protocol/whitenoise-android)
  and [iOS (SwiftUI)](https://github.com/marmot-protocol/whitenoise-ios)
  repositories; the former shared Flutter app is archived. The source commit
  and UI guide are pinned above; the Compose source is the visual and
  interaction reference and is translated into browser-native components.
- Port the mobile chat list, conversation, incoming invitation review,
  group details/admin, poll/reaction, and media flows into the sidebar shell.
  Preserve the sidebar's narrow layout, scrolling, keyboard behavior, NCC
  account selection, and extension permission boundaries.
- Keep platform-specific behavior behind a small browser adapter for NCC
  signing, relay I/O, notifications, clipboard/file access, and account-bound
  IndexedDB storage. Active accounts consume the native MarmotApp sidecar
  facade; only sessions without a MarmotApp account use the wasm compatibility
  facade. Shared UI must not import or call `marmot-ts` directly.
- Remove the prototype-only control hiding and one-off display projections as
  each shared screen becomes complete. Keep account recovery and browser-only
  affordances in the adapter/shell where the mobile UI has no equivalent.
- Verify the resulting screen and flow parity against the pinned mobile
  implementation on a loaded extension in a real browser, including invite
  accept/dismiss, group membership changes, message/media rendering, and
  narrow-sidebar responsive behavior.

Exit criteria: the sidebar uses the mobile UI implementation for all shared
Marmot flows; browser-only behavior is confined to the adapter/shell; the
extension no longer has separate Marmot interaction logic or `marmot-ts`
protocol calls; and real-browser verification covers the shared flows at the
sidebar's supported widths.

---

## 3. Cross-cutting: encryption at rest

The browser mirror now encrypts account-scoped row values with AES-GCM. Each
account has a random 256-bit data key; the account signer wraps that key to
itself with NIP-44, and the wrapped value is stored in Chrome local storage.
The key is installed into the wasm storage handle before hydration. Existing
plaintext rows are rewritten during migration/hydration, and source rows are
removed only after the encrypted target has been read back and verified.
Ciphertexts authenticate the account namespace, store, and row key as
associated data, so records cannot be moved between rows undetected. The
browser test covers legacy-row migration, decrypt-and-hydrate, and namespace
isolation.

This is the selected browser threat-model boundary: copied profile data is
not directly readable without the account signer, while a running extension
with an unlocked signer can access plaintext in memory. IndexedDB store names
and row keys remain visible metadata. The same key-unavailable limitation
applies as to the account-bound private-state snapshot. Device-history HPKE
keys now use a dedicated zeroizing serialization path through the encrypted
mirror. Private KeyPackage bundles remain outside the general mirror and are
persisted inside the encrypted private-state snapshot. This resolves the previous
browser encryption decision for mirrored values; it does not claim parity
with the OS-backed SQLCipher boundary on mobile.

---

## 4. Cross-cutting: testing strategy

- **Native (`cargo test`):** keep using this as the primary correctness
  net for storage/engine logic — it's fast, and this session's bugs
  (hydration ordering, the `Box::leak` growth, the `RosterTagKeyStorage`
  prune/renew edge cases) were all caught here, not in a browser.
- **Node-executed wasm:** useful for proving the compiled artifact loads
  and runs without a browser's DOM, and for catching anything that only
  breaks post-compilation (link errors, ABI mismatches) — keep the
  `vite.config.marmot-wasm-smoketest.mjs` pattern, but treat it as a
  compile/link smoke test, not a substitute for real-browser testing.
- **Real browser (`wasm-bindgen-test`):** account mirror encryption and
  hydration now pass in headless Chrome with a real IndexedDB implementation.
- **NCC Browser dev-build integration:** the packaged extension loads in a
  visible dev build at 380 px and connects a disposable local identity. The
  account-backed empty-invitation flow has been rechecked after extension
  reload. Continue with persisted-state hydration and group-backed invite,
  message, administration, and media flows. Before cutover, run the Android
  emulator + NCC Browser identity-parity gate above with the same controlled
  test account.

---

## 5. Why packaging is a real blocker, with numbers

| Milestone | wasm size | bundle size (gzip) |
|---|---|---|
| Storage-only (`GroupStorage`+`MessageStorage`) | ~330KB | ~460KB (~155KB gzip) |
| Full `StorageProvider` (all required + optional traits) | ~1.1MB | ~1.4MB (~380KB gzip) |
| + real `cgka-engine` (OpenMLS ratchet tree, HPKE, ciphersuites) | ~6.7MB | ~9MB (~3.4MB gzip) |

**Build measurements (2026-11-30):** before Binaryen optimization,
`wasm-pack build --target web --release` produced a 10,546,963-byte `.wasm`
and the separate-asset `.nccx` was 3,858,834 bytes. With `wasm-opt` enabled,
the current `.wasm` is 7.4 MB and the `.nccx` is 3.7 MB. The package script
stages `marmot-wasm/marmot_wasm.js` and `marmot-wasm/marmot_wasm_bg.wasm`
separately; the live bootstrap loads the wasm asset. The remaining release
gate is real-browser verification, not wasm packaging integration.

The jump from storage-only to a real engine is structural, not
accidental: creating an MLS group needs the actual cryptographic machinery,
which is a large, fixed cost that doesn't shrink with more careful Rust —
`wasm-opt` reduces the current release artifact but does not change this by
an order of magnitude. Any plan that keeps assuming
"one more optimization pass and this fits in the existing single-file
bundle" is not going to get there; Phase 5 is not optional polish.

---

## 7. Known bug (2026-11-30): group creation fails on a real account against a real relay

**Found by a real end-to-end run, not a native/Node test.** Built the real
`.nccx` runtime fresh, launched the actual Electron app (NCC Browser itself)
headless under Xvfb with the companion extension loaded via
`NCC_EXTENSION_DIR` (staged to just the runtime files — the raw source dir's
`marmot-wasm/target/` trips the loader's size cap), a throwaway identity via
`NCC_IDENTITY_NSEC`, and `NCC_SIGNER_AUTO_APPROVE=1` so the headless run
could pass the real `nostr:sign` approval gate. Opened the side panel via
the same IPC the toolbar button uses (`window.ncc.extensionsAction`, since
the panel has no CDP target — and doesn't exist — until opened). Connected
for real to `wss://nos.lol` (approved for this one test; see this repo's
environment network policy for what's allowed). Got a real "Relay session
active" status. **Then `createGroupButton` failed** with:

```
missing required capabilities:
  required = app_components {32770, 32772, 32777, 32779}
  had      = app_components {32769, 32771, 32777, 32780}
```

### Root cause

Those ids, decoded against `cgka_traits::app_components::mod.rs`'s named
constants:

| decimal | hex | name | in `required` (what `createGroup` asks the group to need) | in `had` (what our own leaf advertises) |
|---|---|---|---|---|
| 32769 | `0x8001` | `GROUP_PROFILE_COMPONENT_ID` | | ✓ |
| 32770 | `0x8002` | `GROUP_BLOSSOM_IMAGE_COMPONENT_ID` | ✓ | |
| 32771 | `0x8003` | `GROUP_ADMIN_POLICY_COMPONENT_ID` | | ✓ |
| 32772 | `0x8004` | `NOSTR_ROUTING_COMPONENT_ID` | ✓ | |
| 32777 | `0x8009` | `ACCOUNT_IDENTITY_PROOF_COMPONENT_ID` | ✓ | ✓ |
| 32779 | `0x800b` | `GROUP_ENCRYPTED_MEDIA_V2_COMPONENT_ID` | ✓ | |
| 32780 | `0x800c` | `GROUP_LIFECYCLE_COMPONENT_ID` | | ✓ |

`had` is exactly `cgka_traits::app_components::default_group_components()`
(`GROUP_PROFILE` + `GROUP_ADMIN_POLICY` + `GROUP_LIFECYCLE`) plus the
identity-proof id the engine always adds. `required` is the three
components the companion's `createGroup` flow actually seeds into every new
group it makes — group photo (`GROUP_BLOSSOM_IMAGE`), Nostr routing
(`NOSTR_ROUTING`), and the encrypted-media v2 policy
(`GROUP_ENCRYPTED_MEDIA_V2`) — described earlier in this plan's "Basic UI
translation progress" note ("Group creation now seeds Nostr routing ... and
optional message retention in its initial engine request").

The account's own founding leaf may not advertise an optional component
requested by the group create call, causing MDK to reject creation before
staging. This is a compatibility-engine capability mismatch:

- `engine_session.rs` did not explicitly configure
  `supported_app_components`, while `marmot-entry.js` passes optional
  component state for image, routing, encrypted media, and optionally
  retention to `create_group_json`.
- MDK's `creation_key_package_capabilities` treats each requested initial
  component as required, and `do_create_group` checks the creator's advertised
  component set before staging the group.

### The fix (implemented)

In `marmot-wasm/src/engine_session.rs`, both the ephemeral and account-bound
constructors now advertise MDK's default components plus every optional
component ID requested by the browser adapter: Blossom group image, Nostr
routing, encrypted-media-v2, and message retention.

`marmot-entry.js` was checked: the group-creation request supplies image,
routing and encrypted-media-v2 state, plus message retention when enabled.
Invite and join paths do not create a `CreateGroupRequest`; their capability
negotiation is handled by MDK from each invitee's KeyPackage. The helper has a
regression test comparing its set with this explicit contract.

This closes the identified local capability mismatch. The focused native
create-group test and wasm32 target check pass. Real-browser group creation
and selected populated-group flows are recorded in Phase 6 and §8; remaining
flows there are still unverified.

**Current code-side verification (2026-12-01):** `npm run build` completed,
including the companion package and generated-WASM codec parity checks. The
full repository suite passed with local-browser/network fixture permissions:
120 files passed, 5 skipped; 1,140 tests passed, 5 skipped. The package-file
inventory test now includes the packaged WASM glue/binary and mobile UI CSS.
The isolated Agent Control profile still returns HTTP 401, so this does not
replace real NCC Browser flow verification or the Android/browser identity
gate.

### Reproduction

The native regression test asserts the advertised component set directly; a
real browser smoke still verifies the full JS-to-wasm request path. To
reproduce that path: build the
real wasm/bundle (`node build-wasm.mjs` — or `wasm-pack build --target web
--release --no-opt --out-dir pkg` directly if the Binaryen download is
blocked, then `npm run build` in `extensions/white-noise-prototype`), launch
the real Electron app with the companion extension staged (runtime files
only, not the raw source tree) via `NCC_EXTENSION_DIR`, a throwaway
`NCC_IDENTITY_NSEC`, and `NCC_SIGNER_AUTO_APPROVE=1`, open the side panel via
`window.ncc.extensionsAction(<extensionId>, {top, left})` (found via
`window.ncc.extensionsState()`), connect to any relay in the manifest's
`host_permissions` allowlist, and click "Create group." No second identity,
Welcome, or populated history is needed to hit this — it fails before a
group exists at all.

**Live verification (2026-12-01):** reproduced the full flow end to end in a
real NCC Browser dev build and confirmed the fix holds — `createGroup`
succeeds and produces a real, stable group. Getting there surfaced a second,
unrelated bug that had been masking this one: the extension bridge called
`bridge.invoke('marmot.list_accounts', ...)`, but the `ncc-marmot` sidecar's
dispatch table only matches bare method names, so every `ncc.marmot.*` call
failed immediately with `unknown Marmot host method` before `connect()`
could even reach `createGroup`. Fixed in `src/main/marmot/service.ts` by
stripping the `marmot.` prefix before forwarding to the sidecar (commit
`35213ee`).

With that fixed, account onboarding (Profile/Follows/Relays/InboxRelays/
SingleDevice/KeyPackage) completed and `createGroup` succeeded against both
`wss://relay.primal.net` and, on a second run, the dedicated
`wss://relay.eu.whitenoise.chat` / `wss://relay.us.whitenoise.chat` pair.
`wss://nos.lol` and `wss://relay.damus.io` were unreachable from the test
network throughout (confirmed independently with plain `curl`/`node`, not a
sandboxing artifact) — see the default-relay note below, since those two are
hardcoded as discovery fallbacks and onboarding's Profile/Relays/InboxRelays
steps all probe them regardless of the configured chat relay, failing the
step even when the account's real relay works fine.

**Default-relay change (2026-12-01):** the companion now selects only
`wss://relay.eu.whitenoise.chat` and `wss://relay.us.whitenoise.chat` by
default, and the wasm compatibility runtime uses the same pair when no relay
list is supplied. These purpose-built relays connected and published reliably
in live testing, while `relay.damus.io` returned HTTP 503 and `nos.lol` was
unreachable. General-purpose relays remain available as user-selected routes
and as additional inbox discovery sources. The old built-in selections are
recognized by the existing settings migration so they move to the new default.

New MarmotApp onboarding receives the user's selected relays as its default
chat relays and inbox relays. Profile and follow data are Nostr kind 0 and kind
3 events owned by the connected account's public key; discovery now uses the
responsive NCC configured read relays for those lookups, not just the
companion's chat relay selection. The companion probes those read relays for
the account's kind 0/3 records, then seeds MarmotApp with the sources that
answered. Onboarding makes that discovery set explicit and avoids adding the
unreliable generic indexers. Connecting an account with an incomplete setup
refreshes the sources and retries discovery automatically. It does not sign or
publish a repair without the existing user review step.

This also fixes an action-routing mismatch: MarmotApp offers
`EditDiscoveryRelays` on the step that reported a discovery problem, while the
sidecar previously accepted that action only when the step was
`SingleDevice`. The current snapshot and revision still gate the action; the
host now accepts the step MarmotApp actually reports.

**Clean-profile onboarding check (2026-12-01):** the rebuilt extension in a
fresh NCC Browser dev profile automatically started MarmotApp setup and
retried discovery with the NCC account's readable relays. The live snapshot
still reported `Profile: RetryableFailure · Discovery Incomplete`; Follows and
later steps remained pending, so this does not yet prove that kind-0 profile
and kind-3 follow records were imported. While investigating, Settings' five-
second device-link refresh repeatedly called account APIs that MarmotApp gates
until onboarding is ready, producing `account must complete interactive
onboarding` errors. The sidebar now skips that refresh while the onboarding
snapshot is incomplete; after reloading the updated panel and running the
five-second Settings refresh in the dev build, the sidecar emitted no further
onboarding-gate errors and the renderer log was empty. The cause of the profile
lookup failure and successful kind-0/kind-3 import remain live verification
items.

**Live retryable-profile and action-fence check (2026-12-02):** on the
physical `/tmp` Dev profile, the connected disposable account reported
`Profile: Needs Input · Missing` and offered both Retry and Set profile
metadata. Clicking Retry reran MarmotApp discovery and left the missing state
visible with both actions still available; no profile was published. An
immediate automation click on Set profile metadata during the retry was
rejected because that control had been disabled. The renderer console remained
empty. This verifies the sidebar's retry path and onboarding action fence, not
successful kind-0/kind-3 import or account-ready continuation.

**Relay-answer diagnosis (2026-12-01):** the saved checkpoint identified
`relay.damus.io` as unreachable. NCC's `nostr.requestEvents` uses the event-only
`RelayPool.query` API, which can return `[]` for both an answered empty relay
and an unreachable relay. The discovery probe therefore could not reliably
filter its sources. NCC now exposes a read-only `nostr.requestEventsReport`
bridge backed by `queryAuthReport`, and onboarding selects only relays that
reached EOSE (falling back to the companion chat relays if none answer). A fresh
dev-profile retry now reports `Profile: NeedsInput · Missing` instead of
`RetryableFailure · Discovery Incomplete`; its saved discovery set is Primal
and Ditto, both of which answered the read-only kind-0/kind-3 query with no
events for the disposable account. This confirms this test account has no
profile or follow-list record on those available sources; MarmotApp correctly
leaves Follows pending until Profile is resolved. Importing real existing
kind-0/kind-3 records remain outstanding; the cross-device gate is recorded
as passed below.

**Retryable missing profile (2026-12-01):** a newly connected npub may not yet
have published a Nostr kind-0 metadata event. In the pinned MarmotApp source,
`NeedsInput` and `RetryableFailure` both offer `Retry`; `retry_onboarding_step`
reruns the onboarding from that step, while the host validates the action
against the current revision, recovery epoch, step, and offered-action list.
The sidebar now labels this action `Retry profile discovery` and explains that
a newly connected npub may not have published kind 0 yet. After the user
publishes profile metadata from that account, retry reruns discovery. When
MarmotApp offers `EditProfile` for the missing record, the sidebar also labels
it `Set profile metadata` and explains that the proposed profile is reviewed
and published only after explicit approval. The retry path itself only imports
the discovered record; it does not publish or overwrite profile metadata.
When onboarding stops for a user decision, the sidebar now reports `Account
setup needs review` rather than `Connection failed`, keeping the actionable
profile state distinct from a transport or signer failure.
Verify both no-kind-0-at-first and kind-0-published-later cases in the NCC
Browser dev profile, including the subsequent kind-3 import.

**Profile retry UI follow-up (2026-12-01):** the source and package checks pass,
including the six Rust onboarding action tests, companion suite, generated-WASM
codec parity, and `.nccx` build. The panel now distinguishes `Reading browser
account…` from `Configuring MarmotApp relays…`, making stalls before Rust
onboarding diagnosable. The first automated run used the MCP auto-approval flag
but not the separate `NCC_SIGNER_AUTO_APPROVE` flag, so NIP-07 denied the
pubkey request and setup did not start. With both dev flags set, the isolated
NCC Browser connected the disposable account, loaded one conversation, and
reported two linked devices. Settings showed Profile and Follow list as
`Skipped`, Relays and Inbox relays as passed, device setup and encryption keys
as passed, and a usable Android KeyPackage in device discovery. This verifies
the active Rust account path in the dev build, but the saved checkpoint cannot
prove the missing-kind-0 or subsequent kind-3 import cases. Those still need a
fresh disposable Marmot account/profile; do not reset the paired-device test
account to obtain one.

**Profile retry race fix (2026-12-01):** a deliberate Profile retry now
invalidates both the cached metadata result and any in-flight profile request.
Superseded lookups cannot repopulate the cache when they finish late, and the
post-retry lookup therefore queries again after MarmotApp retries discovery.
The retry/invalidate/requery sequence is encapsulated in the profile adapter;
focused tests exercise a delayed old success, a delayed old failure,
account-scoped cache behavior, retry ordering, and the no-kind-0-then-published
kind-0 sequence. Five focused cache tests and the full companion suite pass (48
tests total), as does `node --check panel.js`.
The package build now completes with the wasm-bindgen and Binaryen tools
available: it regenerated the WASM assets, passed codec parity, and produced
the current `.nccx`. The no-kind-0, publish-kind-0, then retry scenario has
since been exercised in the isolated Dev browser against relay-published
metadata; kind-3 import is also recorded below. The separate linked-device
onboarding parity gate remains distinct.

**Dev-browser missing-profile recovery (2026-12-01):** on the isolated
`/tmp/ncc-marmot-agent-account` profile, the account initially had no readable
kind-0 event and MarmotApp reported `Profile: NeedsInput · Missing`. The
account-owned profile editor was used to review and publish disposable
metadata. A read-only relay query confirmed the resulting kind-0 event on
`wss://relay.ditto.pub`; retrying profile discovery then changed Profile to
Passed in the live onboarding snapshot. Follow list remains
`Needs Input · Missing` until the follow-list editor proposed the automation
agent's public key and the displayed change was explicitly approved. A
read-only query then found the resulting kind-3 event on
`wss://relay.ditto.pub` with exactly that `p` tag, and the live MarmotApp
snapshot advanced Follow list to Passed. This exercises actual profile and
follow metadata publication/discovery in the NCC Browser Dev build. It does
not verify importing pre-existing metadata from another Nostr client or
cross-device onboarding parity. Reviewed proposals display the fields beside
their explicit approval button and do not require a second generic browser
confirmation. Inconclusive relay proposals retain their separate risk prompt.

**Relay-repair Dev follow-up (2026-12-01):** on that same disposable profile,
the recommended repair preview proposed EU read/write relays. The approval
action did not return and the automation endpoint stopped responding, so the
relay mutation is not counted as applied. Inspection showed relay proposals
still triggered a redundant generic browser confirmation after the review
button; that second prompt is now removed for reviewed proposals, while the
inconclusive-relay risk prompt remains. Re-run the preview/approval and then
verify relay discovery and the later onboarding steps in Dev.

**Malformed-profile retry diagnostic (2026-12-01):** in the isolated
`/tmp/ncc-marmot-agent-account` dev profile, MarmotApp reported
`Profile: NeedsInput · Malformed` with later setup steps pending. Running
`Retry profile discovery` returned the account to a setup-ready state but left
the profile malformed. Opening `Set profile metadata` showed empty editable
fields; no metadata was published. The renderer log had no errors. This
confirms the retry action runs, but it is not evidence for the missing-kind-0
or publish-then-retry scenarios; those remain open.

**Installed package import regression and onboarding follow-up (2026-12-01):**
the packaged companion omitted `invite-input.js` and `invite-outcome.js`, even
though `panel.js` imports them directly. The packaged module therefore failed
before it registered panel action handlers, leaving the installed sidebar
inert. The package manifest now includes both helpers, and the package test
checks every direct local JavaScript import from `panel.js` is present in the
archive. The rebuilt package was installed into the isolated Dev profile; the
installed `panel.js` hash matched the workspace build and both modules were
present. In that profile, MarmotApp then advanced Profile and Follow list to
Passed, and the reviewed EU relay proposal advanced both Read/write relays and
Inbox relays to Passed. Device discovery reported no other installation and
offered single-device continuation; the continuation prompt was accepted, but
the subsequent sidecar operation did not produce a stable readable snapshot.
This is not evidence that device setup or Encryption keys completed. The
automation endpoint became unresponsive while the native dialog was open, so
Dev verification must be resumed after restarting the disposable profile.

**Automation and relay-settling regression checks (2026-12-01):** extension
panel automation now activates a fresh inspected ref through its DOM target,
avoiding stale screen coordinates when the panel moves or resizes; snapshots
also include disabled state and bounds. A focused automation test covers this
path. Relay fanout's early result now preserves unanswered relays as pending
with unknown acceptance rather than reporting them as rejected; its test
asserts the eventual response updates that pending result. The full root suite
passes (121 files, 1,148 tests; 5 skipped), and typecheck and companion package
build pass. Relay outage/recovery, and the post-single-device onboarding state,
remain live Dev verification items.

**Extension panel JavaScript dialog recovery (2026-12-01):** the automation
surface previously validated the panel URL by evaluating `location.href`
before it armed the dialog listener. A native `window.confirm` paused the
renderer, so this validation timed out and the regular-tab dialog tools could
not reach the panel. Panel automation now arms dialogs before page evaluation
and exposes direct dialog status and answer tools that do not evaluate the
blocked renderer. A focused test verifies a pending single-device confirm is
read and answered without a page evaluation; all 44 automation tests and
typecheck pass. Resume live onboarding using the new panel dialog tools; this
implementation does not itself verify the Rust device-setup result.

**Post-fix Dev onboarding recovery (2026-12-01):** the first retry appeared
stalled, but process and profile-lease inspection found two NCC Dev Electron
process groups using the same `/tmp/ncc-marmot-agent-account` profile. The older
group owned `.marmot-runtime.lock`; the newer sidecar emitted `RuntimeBusy` and
exited. Stopping the stale group released the lease, after which reconnect
returned the persisted snapshot promptly. The disposable test account was at
`SingleDevice: NeedsInput`, `single_device_acknowledged: false`, and KeyPackage
pending—the previous click had not completed. The already selected
ContinueAnyway action was run again through the new direct dialog tools. The
resulting Settings snapshot showed Profile, Follows, Relays, InboxRelays,
SingleDevice, and KeyPackage all passed; it reported no other installation and
no linked devices, as expected for this standalone test account. Reconnecting
after setup opened the Rust-backed session at 380 px, showed “Connected
account” and “No chats yet,” and produced an empty renderer log. A second local
agent identity in the profile independently remains at malformed kind-0
metadata; its setup was not changed.

The sidecar now also bounds automatic `run_onboarding` to 60 seconds, using
MarmotApp's documented cancel-and-retry-safe operation, and returns a Settings
retry message instead of waiting forever. Rust tests cover timeout and success.
The timeout did not fire in the recovered single-owner Dev run; root cause of
the original apparent stall was duplicate runtime ownership, not relay
discovery. Do not count this standalone onboarding run as cross-device parity:
the already-passed Android-paired identity gate remains separate.

**Rust-only active account session (2026-12-01):** when MarmotApp account setup
returns an account reference, the sidebar now selects a lightweight
`marmot-app` session with no MarmotTS/wasm client. The compatibility engine is
started only when no MarmotApp account reference is available. This avoids
opening the fallback engine and its group watcher for an account whose group
list, inbox, messages, and updates are already served by the native Rust
sidecar. The full companion test suite, panel syntax check, and packaged build
pass. In an isolated NCC Browser dev profile, the workspace extension was
installed through the development directory hook and connected to the existing
paired test account. The sidebar loaded its populated Rust-backed conversation
and Android smoke message; Settings reported one conversation, both linked
devices, and matching Nostr, MarmotApp account, and MarmotApp identity values.
The identity is labeled `MarmotApp identity ID`, and the renderer log was
empty. Opening that conversation loaded both saved messages. Its Group details
page showed the Rust-projected one-member roster, admin role and two-device
count, chat relays, retention state, and `Enabled · blossom-v1` encrypted-media
policy. The renderer log remained empty through the chat and details views.
The test added a heart reaction to the labeled Android smoke message; MDK's
timeline projection showed `❤️ 1`, then showed no reaction after the same
control removed it. Both mutations completed through the Rust-backed sidebar,
and the renderer log stayed empty. This confirms the selector, populated-group
views, and reaction add/remove without resetting the paired-device profile;
invite actions, membership/admin mutations, media transfer, and relay recovery
remain separate live gates.

---

## 8. Cross-device identity gate (2026-12-01): verified through pairing and history sync

The required same-account gate is now passed. The isolated NCC Browser profile
and White Noise Android emulator used the same disposable Nostr account. The
desktop Settings disclosure reports the Nostr key and MarmotApp account ID as
the same public-key value. Android initiated MarmotApp device linking; both
devices confirmed the same seven-emoji code, both rosters showed the linked
Android device, and the Android app received the selected populated chat and
its existing message history. Android does not expose a separate textual
Marmot identity value, so the matching link code, accepted account link,
rosters, and synchronized group/history are the runtime interoperability
evidence. This gate does not cover multi-member invitations, relay recovery,
administration, or the broader attachment-media matrix. A later paired-device
group-photo write/read/clear check is recorded below. `/dev/kvm` is absent, so
the emulator uses software emulation. To
inspect the mobile implementation and runtime pin, I cloned the
Phase 8 source revision
[`marmot-protocol/whitenoise-android`](https://github.com/marmot-protocol/whitenoise-android)
(`9429e6ab658f7cb5fe0a8dbe11aed9fc9c811b30`) and the full
[`marmot-protocol/mdk`](https://github.com/marmot-protocol/mdk) history and
did the equivalent check by reading real code on both sides.

### MarmotApp group-photo round trip across linked devices (2026-12-01)

Using the current bundled companion in `/tmp/ncc-marmot-parity-clean-03`, the
paired NCC Browser profile opened `NCC Rust refactor test 2026-12` at 380 px.
Group details reported one account member, two devices, and encrypted media
enabled. The settings form selected a generated 1×1 PNG specifically through
the `editGroupPhoto` file input, submitted it through MarmotApp, then reopened
the form. The Rust details/download path rendered the red image preview. On the
linked Android emulator, the group header showed the same red avatar and the
conversation recorded `You changed the group avatar`. The photo was then
removed through the same Rust settings flow; Android returned to the default
group initial. This verifies MarmotApp image upload, readback/decryption, clear,
and update propagation to the linked device. Renderer logs contained no errors;
only slow chat/invitation refresh warnings. It does not verify the separate
compatibility/wasm image path or other attachment types.

### Populated MarmotApp state after NCC Browser restart (2026-12-01)

Restarted the NCC Browser dev app against the same isolated profile after
rebuilding the current companion and sidecar. The account reconnected, the
Rust group `NCC Rust refactor test 2026-12` appeared in the chat list, and
opening it restored prior timeline content: the test message, the encrypted
text attachment entry, and the single-choice poll with its projected vote
count and selection. The renderer log was empty. This verifies restart and
non-empty MarmotApp timeline hydration for this populated profile; it does not
cover relay interruption/recovery or the compatibility/wasm encrypted-state
vault.

### MarmotApp relay-set restart and account recovery (2026-12-01)

In the updated installed companion, changed Chat relays from
`wss://relay.eu.whitenoise.chat` plus `wss://relay.us.whitenoise.chat` to the
EU relay alone. Settings reported that MarmotApp reconnected. Restored the
original pair, which also reconnected successfully, then reopened the Rust
group and verified its prior message, encrypted text attachment entry, and
poll vote projection. In the final installed build, the old update-stream
completion was suppressed by the generation fence; logs contained only slow
invitation/chat refresh warnings. The successful change/restore verifies
sidecar relay-set reconfiguration and account/group recovery across a runtime
restart. It does not simulate an unreachable relay or prove per-relay
publication outcomes, so relay interruption/recovery remains open.

### MDK pins: compatibility engine is close; production runtime differs

The pinned Android UI source at
`whitenoise-android@9429e6ab658f7cb5fe0a8dbe11aed9fc9c811b30` pins MDK via
`app/src/main/marmotkit/MARMOT_VERSION`:
`mdk-sha=1b5dbc47111a046752daa1cfa20da724768af63b` (`marmotkit-v0.20.0-rc.5`,
branch `canary`). The compatibility `marmot-wasm/Cargo.toml` pin
`b2037171456ae...` is **3 commits ahead** on the same history. Those commits
only add a lifecycle query and an unused transport trait; the identity-proof,
KeyPackage, and app-component code did not change:

```
$ git diff --stat 1b5dbc47...b203717 -- crates/cgka-engine crates/traits crates/transport-nostr-peeler
 crates/cgka-engine/src/group_lifecycle.rs      |  30 +++++
 crates/traits/src/transport_adapter.rs         | 129 +++++++++++++++++++++
 3 files changed (162 insertions, 0 deletions — nothing removed or modified)
```

The `group_lifecycle.rs` change is a pure addition
(`has_retryable_rejoin_offers`), and `transport_adapter.rs` is a new, unused
trait. This comparison only covers the compatibility wasm path.

The active NCC `ncc-marmot` sidecar and the native MarmotApp in the
compatibility check are now pinned to Android's exact `1b5dbc47` MDK revision.
`cargo check --offline -p ncc-marmot` passes at that pin. This removes the
nine-commit MDK version gap previously found in the sidecar and aligns the
browser's active onboarding/device-link runtime with the pinned Android app.
The compatibility `marmot-wasm` engine remains three commits ahead; those
commits only add an unused transport trait and a lifecycle query. Matching
source revisions reduce one variable but still do not replace the live
Android + NCC Browser pairing and history-sync test.

### Checked and looks correct: the browser's own identity-proof round trip

The compatibility wasm path traces `marmot-entry.js` →
`account-bound-signer.js` → `engine_session.rs`: it passes the NIP-07 x-only
Nostr public key into the identity-proof request, signs the returned event
with the account signer, checks the event key, and verifies the schnorr
signature before retaining the proof. That path remains only for sessions
without an available MarmotApp account.

The production browser path and Android both use MarmotApp onboarding and
device-link APIs. `ncc-marmot` attaches an external signer to the imported
account; its `HostSigner` forwards event-signing and NIP-04/NIP-44 requests to
the NCC account signer. The paired-device run confirms runtime acceptance of
the account and synchronization of the selected group/history. Remaining
protocol and UI parity gates are listed in Phase 6.

### Proposed path, in order of what's actually runnable here

1. **Partial native compatibility check, runnable here:** a native-only test
   opens `MarmotApp` against an in-process relay and independently builds the
   compatibility `engine_session` account engine from the same Nostr keypair,
   then verifies that both sides produce an MLS KeyPackage. It passed with
   local-network permission. The active browser path is MarmotApp too, so
   this only covers the compatibility fallback; it does not exchange a
   device-link code or verify a paired-device roster.
2. **The gate as originally written** (same account literally open in a
   White Noise Android emulator and NCC Browser side by side) passed with the
   repo-local software-emulated AVD and isolated NCC dev profile. Pairing,
   linked rosters, and selected group-history sync are recorded in Phase 6.
3. **Production account path implemented:** NCC now runs `marmot-app` in the
   native `ncc-marmot` sidecar and routes account onboarding, device linking,
   linked-device settings, and Marmot conversations through its runtime, as
   Android does. The direct `cgka-engine` path remains only as a compatibility
   fallback for sessions without a MarmotApp account. Remaining work is to
   retire compatibility operations as their individual behavior gates pass;
   identity-proof parity in the wasm `engine_session` is not a replacement for
   the already-passed MarmotApp device-link test.

---

## 6. Open questions this plan deliberately leaves open

**Shared UI group capability progress (2026-12-01):** Rust-account group
classification now comes from the normalized session operations using the
projected chat's explicit `marmotApp` capability. The panel no longer scans a
possibly stale account overview's group id list to decide which runtime owns a
conversation. Compatibility chat projections remain unmarked and continue to
use compatibility operations. This removes a panel-level dependency on
account overview freshness; the remaining UI port and live regression gates
are still required before Phase 8 is complete.

**Folder rule parity correction (2026-12-02):** Rust's presented chat row
already carries mention counts and draft/delivery previews, and MarmotApp has a
bounded identifier-only group-roster page. The NCC bridge now exposes these
signals for folder rules and requests roster pages only for participant-based
folders. The base account overview remains roster-free. The Rust chat row can
lag a just-accepted send while its persisted projection refreshes. This
handoff gap is now covered for accepted Rust sends: the sidecar's
`accepted_pending` and `completion_unknown` dispositions stay in an
account-scoped sidebar overlay until the next Rust chat projection reports
pending state or includes the submitted message. Published sends do not enter
the overlay. Focused projection and session tests cover the handoff; live Dev
verification of the folder during this brief projection window remains open.
The rule editor now supports Android's `ANY_OF`, `ALL_OF`, and
`EXCLUDES` participant modes plus an inversion toggle, with legacy rules
defaulting to `ANY_OF`. The sidebar now also validates Android's bounded v1
recursive smart-filter tree (AND/OR groups, negation, and all condition
shapes) and evaluates supported conditions against its chat projection;
invalid trees fail closed, and edits through the legacy editor preserve an
existing advanced tree. The tree codec and evaluator have focused unit tests.
The sidebar now includes a recursive editor for the mobile v1 tree, including
group logic, negation, all condition types, per-condition modes, and participant
inputs. The editor validates against the Android codec limits, requests Rust
roster pages when a participant condition is present, and summarizes advanced
rules in the folder list. In the isolated NCC Dev build, the 0.1.25 staged
extension rendered the advanced mode and root group at the 380 px sidebar
width; adding a condition rendered its field and mode controls, and the panel
renderer logged no errors. Supported advanced conditions now delegate folder
membership to MarmotKit's SQL select-all query across active and archived
views. Title and participant conditions still use loaded presentation and
roster evidence because their Android semantics are not represented by the
native query conditions. Folder-manager counts now use the complete native ID
set for eligible filters and projected rows for title/participant fallback;
that fallback can still undercount chats outside the loaded projection. Live
Dev verification of the SQL-backed path remains open.

**Account overview facade progress (2026-12-02):** chat and invitation refresh
now ask the session facade for an account overview when that runtime provides
one. The panel no longer branches on the onboarding account reference for
these refreshes; compatibility sessions receive `null`, which clears stale
MarmotApp device and pending-invite projections. Focused session coverage
verifies both backend results. This is one cutover slice and does not complete
the remaining panel/runtime separation.

**Shared unread-state operation progress (2026-12-01):** opening a conversation,
marking it read or unread from the menu, and marking a compatibility chat
unread on incoming messages now pass through `operations.updateUnread`. The
session operation maps Rust account chats to native account actions and maps
compatibility chats to their existing account-scoped local UI state. The panel
no longer constructs a Rust `mark_read` call or writes compatibility unread
state directly in its listener. Focused session coverage verifies both
storage paths; live cross-device unread synchronization remains part of the
paired-account Dev verification.

**Shared editor discard behavior progress (2026-12-01):** group editing and
Chat settings now use one accessible discard-confirmation surface. Chat settings
capture relay and invitation-encoding values on entry and ask before Back or
Escape discards changed values; choosing Discard preserves the established
return page and focus behavior. Group editing retains its existing draft
comparison and return-to-details behavior through the same guard. This matches
the pinned Android editor contract for dismissing changed forms; field-specific
save and network validation remain owned by the existing forms.

**Shared dialog keyboard behavior extraction (2026-12-02):** focusable-control
discovery and Tab/Shift+Tab trapping now live beside the mobile dialog markup
in `mobile-dialogs.js`; the panel delegates to that component while retaining
modal lifecycle and dialog-specific Escape actions. Focused tests cover hidden
controls, both wrap directions, and dialogs with no focusable controls. The
companion typecheck passes. This moves dialog keyboard behavior into the shared
UI component but does not close the broader Phase 8 screen and flow parity gate.

**Account onboarding editor discard progress (2026-12-02):** profile, follows,
discovery-relay, and read/write-relay edits now snapshot their initial fields.
Cancel and leaving Account settings ask before discarding a changed draft, and
the editor clears its snapshot when dismissed after discard or successful
proposal preparation. Focused tests cover dirty detection, hidden editors, and
snapshot cleanup. This applies the pinned mobile editor interaction to account
setup; it does not complete Phase 8 screen or flow parity.

**Linked-device settings component extraction (2026-12-02):** linked-device
card presentation now lives in `mobile-account-settings.js`, including device
labels, linked/inactive/removal status, rename and settings controls, and the
remove affordance. The sidebar still owns MarmotApp requests and action
dispatch; the component preserves the existing action and slot metadata for
that boundary. Focused tests cover the three preference values and suppressing
removal for this device or a pending removal. Companion tests and TypeScript
typecheck pass; live sidebar regression remains part of the Phase 8 flow gate.

**Device-link review component extraction (2026-12-02):** the mobile account
settings module now renders the seven-emoji comparison cards, waiting and
completed states, incoming device prompts, and stalled-device-group status.
Confirmation, cancellation, link, and decline buttons retain the action and
prompt metadata consumed by the sidebar's existing account-bound Rust
dispatcher. Focused tests and the full companion suite pass; live device-link
regression remains part of the Phase 8 flow gate.

**Account device-summary projection (2026-12-02):** account settings now
delegate the linked-device and conversation summary text to the mobile account
component. The sidebar passes the Rust account reference, error, and device
snapshot as display inputs; focused coverage checks disconnected, unavailable,
and populated-device states. Rust state acquisition and all settings actions
remain in the sidebar. This completes presentation extraction for the summary
line, not the broader account screen or Phase 8 parity gate.

**Contact picker review-state extraction (2026-12-02):** the mobile contact
picker module now owns the browse-versus-review presentation: page title and
back label, search/list visibility, direct-address form visibility, selected
review surface, and singular/plural action copy. The shell still owns contact
and relay search, invite eligibility, selected keys, profile loading, and the
callbacks that render or submit the selected members. Focused tests cover
direct-chat and multi-member review states; the package module collector will
include the imported UI module automatically.

**Contact results presentation extraction (2026-12-02):** contact and relay
profile candidate merging, case-insensitive matching, result cap, invite-empty
copy, and accessible row construction now live in `mobile-contact-picker.js`.
The panel passes Rust/relay-derived eligible keys, current selection, display
formatters, lazy-avatar observation, and chat/invite callbacks. Tests cover
deduplication, filtering, selected state, and both no-results explanations.
Contact refresh, profile discovery, roster eligibility, and selection mutation
remain shell/session responsibilities.
Contact loading, refreshing, and failure states now use that same module's
mobile empty-state component; the shell retains the asynchronous contact read
and refresh fallback. Focused coverage checks the three picker states.

**Muted-chat settings component extraction (2026-12-02):** the chat settings
module now owns muted-chat sorting, empty copy, and row/button construction.
The shell supplies the connection state and an unmute callback that invokes
the existing account operation and refreshes the list. Focused coverage checks
sorting, empty states, and callback routing.

**Chat-list composition extraction (2026-12-02):** the mobile chat-home module
now owns assembling the projected chat list, choosing between the mobile empty
state and row renderer. Folder matching, archive scope, search, row data, and
account/photo/navigation callbacks remain supplied by the sidebar. Focused
tests verify list replacement, callback-built rows, empty-state copy, and its
injected action.

**Reaction-details dialog body extraction (2026-12-02):** the mobile reaction
module now renders emoji filters, reactor identity rows, and the remove-own-
reaction action. The panel supplies cached/profile-formatted names, account-
fenced profile completion, and the MarmotApp reaction mutation. Focused tests
cover selected filters, reactor rows, profile hooks, removal callbacks, and
clearing an unavailable selection.

**Selected-message info projection (2026-12-02):** message-details field
rendering now belongs to `mobile-message-selection-toolbar.js`. The shell
passes a safe display model containing visible text, sender label, local time,
event ID, and an optional retention-expiry label, then opens the dialog. Tests
cover empty content fallback and showing/hiding expiry; selected-message
eligibility and formatting inputs remain shell responsibilities.

**Shared-media view-state extraction (2026-12-02):** mobile shared-media UI now
owns category-tab ARIA selection and arrow/Home/End keyboard navigation,
loading and failure copy, and load-more button state. The sidebar retains
category/page state, account-fenced queries, and media downloads. Focused tests
cover keyboard selection, accessible tab state, loading, failure, and
pagination visibility.

**Home folder-bar extraction (2026-12-02):** the folder UI module now renders
the All/folder chips and Manage action, including selected styling and archived
visibility. The sidebar still determines which folders are visible, corrects a
stale selected folder, and handles navigation. Focused tests cover selection,
manage dispatch, selected styling, and hiding the bar in Archived.

**Shared-contact message card extraction (2026-12-02):** verified kind-14
contact cards now render through `mobile-contact-card.js`, including the
partially masked npub and copy action. The shell still validates that the
embedded npub matches the signed `p` tag and owns clipboard access. Focused
coverage checks the rendered address and copy callback.

**Group member roster search progress (2026-12-01):** group details now provide
a searchable member roster, matching resolved profile names, Rust-provided
display names, and public keys. Profile lookups refresh visible rows as results
arrive for both Rust and compatibility groups; existing role and admin actions
remain attached to the filtered rows. The filter predicate has focused tests.
This is a browser translation of the Android roster search interaction, not yet
the Android multi-member picker and selection-review flow.

**Group-details component extraction (2026-12-02):** member search, filtered
list rendering, and accessible empty-state copy now live in the mobile
group-details component. The sidebar injects profile resolution, member rows,
role/removal callbacks, and avatar rendering; it no longer builds the search
input and roster container itself. The mobile component now owns the delivery
status region mount as well, and one test guards against duplicate Members
headings. Focused tests cover accessible labels, search filtering, no-results,
and delivery-region semantics. The complete companion suite, typecheck, WASM
codec tests, and `.nccx` package validation pass. This is a screen-component
slice; real-browser role/removal regression remains part of the Phase 8 flow
gate.

**Multi-member invitation selection progress (2026-12-01):** the existing
followed-contact picker now supports selecting multiple recipients for a group
invitation, shows selected state accessibly, and transfers the chosen keys into
the invitation form for review before submission. The single-contact direct
chat path is unchanged. Selection merging preserves typed addresses and
deduplicates keys case-insensitively; focused tests cover that handoff. Relay
profile search now adds non-followed candidates when configured relays support
NIP-50; initial-admin selection is described separately below.

**Sidebar contact and member review destinations (2026-12-01):** contact
selection now opens as a full sidebar page, including when it is launched from
an active conversation. Group invitation selection has a second review step
that lists each selected member, allows removal, and lets MarmotApp group admins
choose invitees who should receive initial admin status before transferring
the selection back into the invitation draft. Back and Escape return from the
review step to candidate selection, then return to the originating page with
focus restored. The companion suite and optimized package build pass; live
380-pixel review remains pending Dev access.

**Invitation outcome review progress (2026-12-01):** the group invite route now
stays open after submission and renders one result row per Rust recipient or
compatibility delivery attempt. Rust device selection is labeled as selection
only; the UI explicitly says this does not confirm Welcome delivery, recipient
receipt, or joining. Compatibility relay acceptance and failure detail is also
shown per contact. Focused projection tests cover selected, skipped, and
failed outcomes. MarmotApp's persisted invitation-delivery records now exclude
recipients with a waiting, sending, or relay-accepted Welcome from both the
contact picker and the final submission check; cancelled or undeliverable
records remain eligible for a fresh invitation. Recipient acceptance remains
a separate status from relay delivery. Both reads now use the account-bound
`inviteRoster` session operation; focused tests cover its Rust and compatibility
projections plus the delivery-state filtering. The Rust-backed path excludes
recipients with waiting, sending, or relay-accepted Welcome deliveries from
selection and the final submit check. The older compatibility path still
cannot exclude outgoing pending invitations because its runtime does not expose
those records.

**Initial admin invitation review (2026-12-01):** the invite form now shows a
review list for valid invitees in MarmotApp groups and lets the sender select
which should receive admin status in the same group epoch as joining. The
selection is intersected with the final invite list after existing-member and
self filtering. The sidecar now calls the pinned runtime's
`invite_members_with_initial_admins` API and forwards the selected IDs through
the preload bridge; the UI facade rejects admin IDs outside the invite list.
Focused session coverage verifies the Rust arguments and invalid selection
guard.

**Relay profile candidate search (2026-12-01):** the contacts picker now has a
best-effort NIP-50 search against the account's configured relays. Valid kind-0
metadata results merge with followed contacts, deduplicate by public key, keep
the newest event, and exclude the active account and current group members
before selection. Malformed events are ignored, relay failures are shown in
the picker, and manual npub entry remains available when relays do not support
search. The search projection has focused tests, the companion suite passes,
and the generated `.nccx` includes the runtime module. Live Dev relay-search
behavior remains to be verified; relay support varies.

**Forward-message task navigation (2026-12-01):** the sidebar forward flow now
uses a dedicated in-conversation destination instead of a modal, following the
pinned Android full-screen task pattern. It provides recipient search, a
separate close action, a distinct staged Forward action, and retains completed
destination results so retries do not duplicate already-saved messages. Escape
closes the task before leaving selection mode and restores focus to the toolbar
action. The full companion suite and root desktop/package build pass; live
380-pixel interaction review remains pending Dev access.

**New Group destination (2026-12-01):** group creation now opens as a dedicated
sidebar page, matching the mobile flow's separate task destination. The page
groups name, optional description, photo, and retention fields, validates the
required name, and retains the draft when Back or Escape returns to the chat
list. The full companion suite and root desktop/package build pass; live
380-pixel form and creation verification remains pending Dev access.

**Shared attachment budget progress (2026-12-01):** attachment selection and
the session send operation now enforce the same limits for Rust and
compatibility chats: at most ten non-empty files, 25 MB per file, and 25 MB
total per message. The panel rejects overflow as files are selected, and the
facade validates again before dispatch so alternate callers cannot trigger the
Rust-only late rejection or send larger batches through WASM. Focused tests
cover selection budgeting and both backend send boundaries.

**Companion regression suite coverage (2026-12-01):** the package's standard
`npm test` command now includes the focused member-search, multi-recipient
selection, relay profile-search, and shared attachment-budget tests added
during the sidebar port.
These refactor regressions will run with the existing companion session,
projection, protocol, and relay suite rather than requiring a separate manual
command.

**Existing-member invite filtering (2026-12-01):** the followed-contact picker
loads the selected group's normalized roster and excludes existing members
and the connected account before selection. Typed addresses receive the same
filter immediately before invite dispatch, with duplicate keys removed. A
session/group identity check fences roster reads and contact-sharing operations
across account or conversation changes. Focused tests cover self, existing,
and duplicate candidates. Rust-backed invite selection also excludes active
outgoing Welcome deliveries through MarmotApp's persisted invite-delivery
projection. The compatibility path still cannot exclude outstanding
invitations because that runtime does not expose them.

**Forwarded attachment budget (2026-12-01):** forwarding now imports the
shared attachment count and per-file/message byte limits rather than duplicating
numeric policy in the session facade. In addition to enforcing the same 25 MB
per-message limit as normal sends and clears downloaded buffers when a batch is
rejected. The existing multi-message forwarding buffer cap remains 32 MB. The
session suite covers a 26 MB forwarded message and verifies
plaintext buffers are zeroed; the full companion suite passes.

**Fresh missing-profile editor follow-up (2026-12-01):** on a newly generated
local test identity, discovery-relay search changed Profile from
`RetryableFailure · Discovery Incomplete` to `NeedsInput · Missing`, as
intended. The sidebar offered `Set profile metadata`; the editor is now clearer
when the kind-0 record is genuinely missing: it explains that a name is
required, other fields are optional, and the record will only publish after the
proposal is reviewed and approved. The name field is required by the form.
This small UI change passes `node --check` and the focused profile-cache test.
The first missing-state detector was too narrow: the live editor still omitted
the hint even though the status line showed `Needs Input · Missing`. It now
applies the required-name guidance to any MarmotApp Profile editor. After
rebuilding with the authorized network, replacing the bundled package in Dev,
and reloading the extension, the fresh 380 px sidebar displayed the hint. The
empty form remained open after Preview changes, and no metadata was published.
This verifies the visible guidance and that no publication occurred; profile
proposal review/approval and invite acceptance for this second recipient remain
open.

**Second-recipient onboarding continuation (2026-12-01):** after replacing
the staged companion package, a fresh 380 px panel showed the required-name
guidance and the profile proposal. Entered `White Noise Test Recipient 2`,
reviewed the exact name, and approved it; MarmotApp advanced Profile to Passed.
The follow editor accepted the Dev agent public key
`926644ec5071e28153003b14129bda8c2daefcd46a1d197a7a4d1e3f457fb122`; its
review proposal showed exactly one followed key and advanced Follows to Passed
after approval. An additive relay repair proposed and then applied
`wss://relay.eu.whitenoise.chat` as the read and write relay; Relays advanced
to `Passed · Inspection Completed`.

The next InboxRelays step first reported `Needs Input · Missing` and showed
`Edit relay list`, but clicking that Rust-offered action returned
`onboarding action is unavailable or stale`. After rebuilding and restarting
the isolated Dev profile, a persisted MarmotApp proposal became visible to the
review UI: add `wss://relay.eu.whitenoise.chat` for Inbox. That exact proposal
was approved, and a subsequent snapshot showed all six steps Passed (Profile,
Follows, Relays, Inbox relays, Device setup, Encryption keys). The user
explicitly accepted the single-device confirmation; the account then connected
in the sidebar. This establishes successful one-device onboarding for this
recipient, but does not explain the earlier stale response.

On the populated inviter account, submitted an invitation to this recipient
from `Rust retention mutation test 2026-12`. MarmotApp returned an operation
with one selected member and one selected device. The extension status wording
only reports that selection/submission result; it does not establish Welcome
delivery. Switching back to the recipient and reconnecting it still showed no
incoming invitation. Therefore no recipient acceptance, linked roster, or
cross-device parity was claimed at that point.

**Invite delivery observability follow-up (2026-12-01):** the sidecar now
exposes MarmotApp's durable per-account/per-device `invite_deliveries`, pending
Welcome retry handles, and `redeliver_welcome` operation. The sidebar checks
delivery after inviting and shows the delivery record in group details, with a
retry button when MarmotApp reports a Welcome still queued. The copy explicitly
states that relay acceptance does not prove recipient receipt or joining. The
focused invitation-summary/session tests, Rust compile check, TypeScript
checks, WASM companion package, and package validation pass.

On the live inviter account, group details now show the recipient in the
two-member roster and `Inbox relay accepted a Welcome for 1 of 1 device`. After
switching back, reconnecting the recipient account, and refreshing its overview,
the sidebar still shows no chat or incoming invitation. The relay acknowledgement
does not close the gate: investigate why the recipient MarmotApp account has no
pending-confirmation group after the Welcome reached its inbox relay, then verify
receipt, explicit acceptance, and the corresponding linked roster before closing
the multi-device identity/invitation gate.

**Invitation status resilience update (2026-12-02):** the sidebar now loads
delivery history and queued-Welcome retry state independently, so a failure in
one query does not hide results from the other. Retry actions retain the
initiating MarmotApp session and group, ignore stale completion after an
account or group switch, and avoid showing an error in a newly selected
conversation. This improves status/retry behavior but does not close the live
Welcome receipt and acceptance gate below.

The receive-side UI loop was checked: while connected, the sidebar long-polls
MarmotApp runtime updates and refreshes both chat rows and pending invitations;
it also refreshes both lists every 60 seconds as a fallback. This rules out a
missing panel refresh loop as the cause, but does not establish that the inbox
relay subscription received the Welcome or that the account worker processed
it. The remaining investigation needs an inbox-delivery/runtime diagnostic on
the recipient side.

**Recipient inbox diagnostics (2026-12-01):** `wait_for_update` now returns a
content-free event category and account id for join, group-state, projection,
message, and account-error notifications; the panel only logs matching-account
join/state/error categories. The companion Settings page also exposes
MarmotApp's inbox check, which queries each configured inbox relay for kind-1059
events addressed to the account without retaining event payloads. On the live
recipient account, `relay.eu.whitenoise.chat` answered and reported `Healthy`
with a `SingleInboxRelay` notice. This confirms relay query reachability only;
at that time the recipient had no pending invitation. The later Inbox
declaration repair, Welcome receipt, and acceptance are recorded in the
2026-12-02 desktop-to-desktop gate in §6.

**Recipient inbox check refresh (2026-12-01):** the Settings inbox check now
refreshes the account overview alongside relay health and updates the pending
MarmotApp invitation list. Its result distinguishes a relay that answered
from an invitation the runtime has recorded, and explicitly says that a check
cannot recover a Welcome the runtime has not received. The native runtime
owns inbox reconciliation; no duplicate browser-side kind-1059 ingestion was
added. The second-recipient delivery/acceptance gate still requires live Dev
verification and remains open.

**Addressed inbox query follow-up (2026-12-02):** the Settings check now also
queries configured Inbox relays for up to 100 recent kind-1059 events per relay
addressed to the active public key, limited to the previous 30 days. NCC's per-relay EOSE
report preserves partial answers and distinguishes answering relays from
unanswered relays; on older NCC versions the diagnostic labels answer status as
unavailable. It reports only a count and newest timestamp; encrypted event
contents are not inspected, logged, or persisted, and MarmotApp remains the only
Welcome ingestion path. This establishes whether answering relays return
addressed gift wraps, not whether a particular Welcome was present, processed,
or accepted. Focused tests verify recipient/kind/timestamp filtering, partial
relay reporting, fallback behavior, and that no payload data leaves the summary.
Live verification of this query on the Dev profile remains open.

**Inbox-check onboarding guard (2026-12-02):** a live retry-profile run showed
that the relay-check button could be enabled while MarmotApp onboarding had an
account reference but the sidebar had no connected session; clicking it then
returned silently. The button is now disabled until the account session is
connected and no connection attempt is active, with a short explanation during
setup. A focused availability test covers those states. The recipient account
still has malformed profile metadata, so the live addressed-wrap query itself
remains unverified.

**Raw recipient-relay query (2026-12-02):** independently queried the
disposable recipient's configured `relay.eu.whitenoise.chat` and
`relay.us.whitenoise.chat` Inbox relays for kind-1059 events tagged to that
account's public key, from the previous 30 days. Both relays reached EOSE and
returned zero matching events. The query did not inspect or retain encrypted
event contents. This confirms those two relays answered and currently expose
no recent addressed gift wraps for this recipient; it does not establish
whether the specific Welcome was never accepted, expired, or routed to other
relays. It also does not verify the sidebar's `requestEventsReport` integration
or MarmotApp's inbox processing path. The recipient Welcome/acceptance gate
therefore remains open.

**Dev package and control-bridge retry (2026-12-02):** rebuilt the host,
sidecar, and companion package successfully and relaunched the isolated
`/tmp/ncc-marmot-parity-clean-03` profile with automation and the disposable
signer enabled. The current extension panel opened at 380 px. The local
profile's MCP endpoint authenticated with the registered disposable agent, but
`extension_panel_click` reported success without changing the panel for either
Settings or Connect account; the result was unchanged when targeting the
visible Connect control by coordinates and activating it with Enter. The
renderer console was empty. This run verifies build, package, profile, and
panel-open state only; it does not verify onboarding or the inbox query. The
panel-control mismatch needs to be resolved (including checking the other
installed companion instance) before continuing live Welcome diagnosis.

**Dev stage dependency-graph fix (2026-12-02):** comparing the two installed
instances showed that the refreshed `e66e98…` panel script matched the source
but its staged folder omitted newly imported local modules, so its ES module
failed before registering UI handlers. The bundled `518486…` instance still
responded, confirming the control bridge itself worked. The companion packager
now parses the panel's local import graph and includes its transitive source
modules in the `.nccx`, while continuing to copy Vite's generated chunks from
the bundle manifest. A rebuilt package passed the WASM codec parity check; a
separate graph check found 23 reachable modules and no missing imports. After
reinstalling that package via `NCC_EXTENSION_DIR`, the same test extension ID
restored the account, connected its relay session, loaded the populated chat,
and responded to Settings at 380 px. This resolves the earlier panel-control
no-op and confirms the current panel source is executing in Dev.

**Inbox report path discrepancy (2026-12-02):** with the refreshed panel
connected, MarmotApp reports `relay.us.whitenoise.chat` Healthy as the sole
Inbox relay, but the sidebar's `requestEventsReport` check reports 0 of 1
relays answered and no matching events. A separate raw WebSocket subscription
using the same recipient public key and kind-1059 `#p` filter reached EOSE on
both `relay.eu.whitenoise.chat` and `relay.us.whitenoise.chat`, returning 12
addressed gift wraps from each during the 30-day window. The payloads were not
inspected or retained. A local reproduction using `nostr-tools` `SimplePool`
also reached EOSE on the US relay and counted 12, so the relay itself and
nostr-tools query behavior are reachable; the discrepancy appears specific to
the NCC `RelayPool`/extension report path. None of these results identifies
the specific Welcome or proves MarmotApp processed it. Diagnose the NCC report
path before interpreting a zero-result sidebar check; Welcome receipt and
acceptance remain open. This later query supersedes the earlier zero-event raw
query recorded above; the difference between those raw-query runs is
unexplained and should be treated as transient until reproduced.

**Inbox report diagnosis (2026-12-02):** the apparent NCC `RelayPool` EOSE
first surfaced a live-test defect: its reachability probe queried kind `30078`,
which `relay.us.whitenoise.chat` rejects with `kind not allowed`. The live test
now uses the relay-accepted kind `1059`; both the mixed-relay reachability test
and a 30-day recipient-addressed `#p` query passed against the US Inbox relay.
The sidebar's 0/1 result was then reproduced in the actual Dev app, so the
invalid test filter did not explain the in-app discrepancy. The host report now
returns coarse, payload-free failure categories (timeout, relay rejection,
connection failure, TLS pin mismatch/expiry, or close) alongside unanswered
relays. Local relay tests verify timeout and TLS pin mismatch classification.
The first refreshed-profile run exposed an orphaned `ncc-marmot` process holding
`.marmot-runtime.lock`; stopping the stale Dev owner cleared `RuntimeBusy`.
With one Dev owner and the registered disposable automation agent, the fresh
sidebar check reports `connection timed out`. Automation-only logs identify
Node `AggregateError: ETIMEDOUT` (with a nested `ENETUNREACH`) while connecting
to both Inbox relays. The same recipient-addressed `#p` query through the live
Node `RelayPool` test reaches EOSE on the US relay. This establishes a failure
in the Electron host's connect path for this Dev run, but does not yet identify
why its socket routing differs from the direct Node test. MarmotApp's separate
Rust relay-health result is not evidence that the browser host socket can
connect. Neither direct EOSE nor a successful relay report identifies a
specific Welcome or proves MarmotApp processed/accepted it; delivery and
acceptance remain open.

**Live RelayPool reachability check (2026-12-02):** reran the repository's
opt-in `test/relay-pool-live.test.ts` against
`wss://relay.us.whitenoise.chat` from the current checkout. The relay-accepted
kind-1059 `queryAuthReport` reachability test passed. The recipient-addressed
case was skipped because no `NCC_SYNC_PUBKEY` was supplied. This confirms the
RelayPool can reach the relay from the test runner; it does not reproduce the
Electron app's timeout or verify addressed events, Welcome processing, or
acceptance.

**Dev sidebar inspection retry (2026-12-02):** rebuilt and relaunched the
isolated clean profile with `NCC_AUTOMATION`, browser-control auto-approval,
the registered disposable agent, and the refreshed local extension directory.
The automation endpoint authenticated and `tabs_list` returned one blank tab.
Requests to inspect the extension panel did not return before the Dev process
terminated. A second launch set Electron's X11 extra-argument hint, but the
process still logged the Wayland/Vulkan incompatibility and terminated. The
global NCC Browser connector still returns HTTP 401 for its separate configured
credential. This run verifies local package/build and endpoint authentication,
but not panel rendering, inbox diagnostics, onboarding, or relay connectivity;
the live UI and Welcome gates remain open.

**Dev profile and sidebar flow (2026-12-02; supersedes the earlier launch
retry):** the Dev process had been quitting because `XDG_CONFIG_HOME` alone did
not select its app data directory; `NCC_DEV_USER_DATA_DIR` is required to use a
clean profile alongside the real browser. With that explicit `/tmp` profile,
Dev stays running and the automation endpoint lists the browser window. The
source-folder `NCC_EXTENSION_DIR` install first attempted to copy Rust's
`marmot-wasm/target` build artifacts, so the registry now skips directories
named `target`; its registry suite passes 22/22. A subsequent source-folder
install reached the required 7.6 MB WASM file but failed with filesystem error
`-122` copying into the managed `/tmp` profile. For UI verification, the
validated `.nccx` was extracted and copied into the existing disposable profile
install. The White Noise side panel then loaded at 380 px with the chat-home
screen and no renderer errors.

That live load exposed a startup exception: `panel.js` looked up a
`gestureSettingsMount` that the settings template did not provide. The sidebar
now mounts the gesture subview directly under the settings root, and the
component owns its stable subview ID. The rebuilt package opened without the
exception; the Chat gestures destination rendered both directions as Off.
Focused swipe tests (4/4), repository typecheck, and the companion package's
WASM codec tests (5/5) pass. A separate throwaway browser identity was created
in the temporary profile, distinct from the MCP agent identity. MarmotApp
onboarding then showed Profile `NeedsInput · Missing` with retry and metadata
editing offered. Retrying discovery left the missing profile state and those
actions available; no profile was published. The inbox check remains disabled
until a session is connected. Electron logged `ETIMEDOUT`/`ENETUNREACH` for
both White Noise relay sockets, while the direct Node RelayPool reachability
test passed. The Dev-side inbox query, connected-session onboarding completion,
Welcome receipt/acceptance, swipe execution on populated chats, and further
Phase 8 flow parity remain open.

The NCC host validator explicitly allows `EditRelays` for `InboxRelays`, and
its six focused onboarding-action tests pass when run with
`ODIN=/tmp/odin-dev-2026-10/odin`. The live error uses the same
`OnboardingActionUnavailable` text for wrapper and MarmotApp rejection, so it
does not yet identify which validation layer refused the action. A local
diagnostic change now returns a distinct host-side error if the NCC snapshot
validator itself rejects an action; keep or revert it after the next live
reproduction identifies the rejecting layer.

**Dev relay and retry verification after Electron socket fix (2026-12-02):**
the patched Dev build was launched with the isolated Marmot profile and
automation endpoint. Connecting its disposable browser identity entered
MarmotApp onboarding; Profile passed, while Follows initially showed
`RetryableFailure · Discovery Incomplete`. No renderer errors were reported.
Using the offered `Retry this setup check` action changed Follows to
`Needs Input · Missing`, and exposed `Edit follow list`; no profile or follow
proposal was approved or published. This confirms retry recovers an incomplete
discovery result into the expected missing-kind-3 user decision for this test
account. It does not verify importing a real kind-3 event or completing account
setup. The main process did not log the prior Electron `ETIMEDOUT` /
`ENETUNREACH` socket errors after disabling Node's address-family race; this is
consistent with the relay socket fix, but the run did not independently prove
which discovery relays answered. MarmotApp onboarding semantics and profile /
follow proposal handling are already Rust-bound; NCC still selects reachable
Nostr relays and queries kind-0/kind-3 events through its authorized host
bridge. Cross-device verification remains covered by §8, and Phase 8 UI/flow
parity remains open.

**Missing follow-list guidance (2026-12-02):** when MarmotApp reports a
missing kind-3 follow event, the mobile account-setup surface now explains
that Retry searches the account's discovery relays and that the user can enter
keys for a reviewed proposal if no published list exists. It states that
nothing is published until approval, matching the existing profile guidance
and Rust proposal boundary. Focused tests cover the missing-kind-3 state and
the companion regression suite passes. The rebuilt extension was reloaded in
the isolated Dev profile at 380 px; Account settings showed the guidance with
Retry and Edit follow list, and the renderer log was empty. The main process
logged a connection failure for `relay.damus.io`; the UI check did not depend
on that relay's result. No proposal was submitted. This improves one onboarding
state; it does not close the Phase 8 screen/flow parity gate.

**Incomplete discovery explanation (2026-12-02):** Profile and Follow setup
now distinguish `DiscoveryIncomplete` from a confirmed `Missing` event. The
mobile-derived status view explains that an incomplete relay query is not
evidence that profile/follow metadata is absent, offers retry and relay-source
editing when MarmotApp exposes those actions, and clarifies that retry does not
change or publish account metadata. Component tests cover both Profile and
Follows, alongside the separate confirmed-missing kind-3 guidance. The complete
companion regression suite passes; packaging regenerated the `.nccx` and the
five generated-WASM codec tests passed. The prior live Dev observation covered
the confirmed-missing state; this distinct incomplete-search wording has not
yet been exercised in the browser.

**Dev profile I/O diagnostic correction (2026-12-02):** an earlier read-only
sidecar check passed the profile parent instead of its `marmot-app` directory
and incorrectly reported zero accounts. Repeating the check against the
correct copied MarmotApp root enumerated four accounts; an onboarding snapshot
also returned all six steps without a storage error. This disproves the earlier
zero-account inference and shows that the copied account store can be opened.
The Dev launch still logged OS error `-122` while Electron wrote user-data
history/session/cache files under `/tmp`, so the original panel's `disk I/O
error` is not yet isolated to MarmotApp storage. The Dev MCP endpoint was not
available during this retry, and no live onboarding or invitation action was
performed. The package build succeeded when its temporary staging directory
was placed under workspace `.tmp`; all five generated-WASM codec checks passed.

**Pending-send folder refresh (2026-12-02):** the chat list previously
recomputed its local outbox signal only on an unrelated refresh, so the
pending-send smart-folder membership could stay stale while the user remained
in a conversation. Submitting a send now refreshes the coalesced chat list;
completion and failure refresh it again, as do moving a pending message back to
the composer and discarding it. This keeps the projected folder state aligned
with the outbox lifecycle while avoiding stale-session refreshes. Repository
typecheck passed, the full suite passed (1,156 passed, 6 skipped), and the
rebuilt companion package passed all five generated-WASM codec checks. Live
pending-send membership in the Dev sidebar remains to be checked once the
isolated profile can write reliably; the latest launch still encountered OS
error `-122` for `/tmp` user-data writes.

**Linked-device polling now uses the scoped Rust binding (2026-12-02):** the
Settings refresh used to request a full `accountOverview` every five seconds
to update the linked-device list, even though `ncc-marmot` already exposes the
dedicated `linkedDevices` projection. The account session now fetches that
projection alongside the device-link snapshot and updates only the device
roster, retaining the last roster if the scoped query reports unavailable.
This avoids rebuilding account chat projections on each device poll. The
session and mobile account-settings tests verify device polling uses the
linked-device binding and preserves the prior account projection after an
unavailable or malformed response. The full companion suite (52 tests),
repository typecheck, production package, and five generated-WASM codec checks
pass. Live Dev polling remains
unverified. In a fresh 380×932 Dev sidebar using the supplied throwaway
automation identity, MarmotApp rendered `Profile: Needs Input · Malformed`
with retry, metadata, and discovery-relay actions; later steps remained
pending. Invoking profile discovery retry kept the step recoverable, updated
the account summary, and produced no extension renderer logs. This verifies the
Rust onboarding UI path, but the account had no linked-device group yet, so it
does not exercise periodic linked-device polling. Its identity also did not
match the already-connected Android emulator account, so this run does not
exercise the paired-device gate in §8. The CUA host itself had no X11 or Wayland
session; the app's local automation API provided the live UI checks.

**Rust account recovery UI path (2026-12-01):** chat backup and restore now
live in `recovery-backup.js`, an extension-owned module wired directly into
the shared panel runtime. It opens the existing account-encrypted IndexedDB
mirror using the signer-wrapped account key and uses the existing NCC Blossom
and vault APIs. The panel no longer sends these operations through the lazy
MarmotTS compatibility proxy, and backup authorization is bound to the active
account through `bindSignerToAccount`. The panel runtime loads the recovery
module only when backup or restore is requested, in its own 20 KB package
chunk; the 633 KB `marmot-entry` compatibility chunk remains behind its
separate dynamic import. Recovery functions now enter the UI facade as an
explicit lazy extension-owned dependency rather than through the compatibility
proxy, so active-account backup/restore cannot accidentally load MarmotTS.
Focused tests verify the account binding and fail closed when only compatibility
helpers are provided. Companion tests and the optimized package build pass;
the backup/restore round trip against a populated MarmotApp account and the
live Blossom/vault bridge remains an open Dev-browser verification gate.

**Dev profile authorization check (2026-12-01):** the latest package loaded in
the isolated `/tmp/ncc-marmot-agent-account` desktop Dev profile at the
supported 380 px sidebar width. The panel remained at “Reading browser
account”; the main-process log reported that the NIP-07 public-key request was
denied, while extension renderer logs were empty. No account-backed group
action was attempted in that run, so it provides package-load evidence only.
Restore the profile's signer permission before using it for live group or
recovery verification.

- Can upstream provide a browser-compatible `marmot-app`/`marmot-session`
  storage and transport boundary for wasm32? (Phase 0 ruled out the current
  SQLCipher/Tokio dependency graph; this is a possible future simplification,
  not a prerequisite for the native `ncc-marmot` sidecar.)
- Where does the account's real signing key live relative to the wasm
  boundary, and does the browser extension's existing key-management code
  need to change to support being called from Rust instead of only from
  JS? (Phase 1.)
- Is encryption-at-rest for the browser's IndexedDB mirror a hard
  requirement, or an accepted gap for this platform? (§3 — needs a
  decision-maker, not an engineering default.)
- Does this browser's extension platform allow a `'wasm-unsafe-eval'`-class
  CSP relaxation at all, and does the review process for that browser's
  extension store treat a 6-7MB wasm binary differently from the current
  all-JS bundle? (Phase 5 — worth checking before architecting around it.)
- Full linked-device group synchronization and account-device management
  beyond the paired-device roster and selected one-group history/photo checks
  remain separate upstream work; the Phase 6 identity/roster/history gate has
  passed.

**Group-menu capability projection (2026-12-02):** the “Delete local chat”
visibility rule moved out of the backend-specific stylesheet and into the
shared mobile group-menu component. The component now shows deletion only for
MarmotApp sessions, where the Rust account facade implements the local delete
operation; the WASM compatibility runtime continues to omit the unsupported
action. This removes one backend-specific display projection from the sidebar
shell. The remaining `settings-subview-open` rules are structural navigation
styles used by the mobile-style settings pages, not backend-specific controls.

**Profile avatar presentation component (2026-12-02):** moved the shared
initial/photo rendering behavior from `panel.js` into
`mobile-profile-avatar.js`. The account header, chat row, timeline, contacts,
and message cards now share the same mobile avatar renderer through the shell's
callback boundary. Focused tests cover initials, fallback symbols, photo
rendering, and clearing stale photo state. This extracts presentation only;
profile discovery and object URL/cache ownership remain in the browser shell.

**Direct-chat reuse ownership (2026-12-02):** removed the panel's local scan of
compatibility-only `group.instance.snapshot.members` before opening a direct
chat. Both session implementations already own create-or-reuse semantics: the
MarmotApp `start_direct_conversation` Rust operation converges on a canonical
account group, while the compatibility facade uses its own direct-chat reuse
path. The UI now always delegates creation/reuse through the active session,
then refreshes and opens the returned canonical group id. This keeps backend
group membership inspection out of the mobile interaction shell.

**Shared group-photo editor cleanup (2026-12-02):** removed the stale
`data-wasm-feature="group-image"` marker and its panel-side class toggle from
the mobile group settings form. The photo editor is shared by MarmotApp and
compatibility sessions, and there was no selector hiding the control for either
backend; the old backend label was a no-op display projection. Backend-specific
photo loading, upload, and caching remain behind their session operations.

**Group-settings form projection (2026-12-02):** relay and disappearing-message
fields are now part of the shared mobile group form's normal visible structure.
The shell no longer unhides them after loading group details; the entire
settings subview remains closed until the authorized Rust or compatibility
projection has loaded and the current account is confirmed as an admin. This
removes two more presentation mutations from `panel.js` without changing the
backend-owned data fill or save boundary.

**Group recovery ownership (2026-12-02):** the sidebar now asks the active
session for the recovery-required status and retry operation instead of reading
the compatibility group's instance state or invoking its hydration method
directly. Recovery metadata and retry behavior stay behind the session facade,
and the UI reports a backend-neutral failure message. Focused coverage checks
compatibility quarantine metadata, retry dispatch, and unavailable recovery.

**Packaged Dev build after recovery and retention changes (2026-12-02):**
`npm run companion:package` completed, including all five WASM codec tests, and
`npm run marmot:build` staged the release sidecar. The clean source Dev process
built its Electron main/preload and started the renderer server, but
`cua-driver list_windows` returned no NCC Browser windows after launch (the
process also reported a Wayland/Vulkan compatibility warning). This attempt
provides build/package evidence only, not live UI verification. Its temporary
profile and the Odin archive/compiler were removed afterward.

**Native recovery RPC verification (2026-12-02):** downloaded the official
Odin `dev-2026-10` Linux archive required by the pinned MDK, verified its
published SHA-256, then ran `cargo test -p ncc-marmot --lib` (11 passed) and
`cargo check -p ncc-marmot --bin ncc-marmot` successfully. The compiler was
removed from `/tmp` after the checks. The native dispatch now compiles; the
remaining recovery gate is exercising a quarantined group in the NCC Browser
Dev UI.

**Chat-list preview timeline boundary (2026-12-02):** chat-list preview loading
now uses the session timeline operation for compatibility conversations rather
than reading history and retention policy separately from the panel. The shared
projection carries the facade-returned retention duration, so notification
retention checks no longer inspect a compatibility group snapshot. Companion
tests cover retention metadata on the shared compatibility projection; the full
companion suite passes.

The compatibility incoming-message watcher also consumes the timeline
operation's retention duration directly when deciding whether a just-received
message can mark the chat unread or trigger a notification. A focused helper
test covers retained, expired, and unlimited-policy cases.

**MarmotApp group-recovery bridge (2026-12-02):** exposed the pinned Rust
runtime's `quarantined_groups` and `retry_hydrate_quarantined_group` operations
through the desktop host, extension SDK, preload, and runtime allowlist. The
sidebar now projects quarantined Rust groups as recovery-only rows and routes
retries through the selected account session; rewind-restore failures retain
the reconnect guidance. Compatibility recovery remains on its existing path.
Focused session/row tests, the full companion test suite, and TypeScript checks
pass. Native `ncc-marmot` library tests (11/11) and the sidecar binary check
also pass using the official Odin `dev-2026-10:84bc3fc` release; its published
SHA-256 was verified before use, and the temporary compiler was removed after
testing. Live Dev recovery verification remains open.

**Mobile invitation inbox extraction (2026-12-02):** invitation section
composition, empty-state visibility, header, and card rendering now live in
`mobile-invite-inbox.js`. The sidebar supplies projected compatibility and
MarmotApp invitation rows plus injected review/dismiss callbacks; it retains
asynchronous inviter profile discovery and account operations. Tests cover
mixed-backend cards, callback routing, and clearing the empty inbox. This moves
the shared invitation list UI into the mobile component layer; NCC Browser Dev
has verified acceptance for the linked desktop account, with membership on its
Android device recorded in §6. Live dismissal and populated inbox-card
presentation across distinct invitee accounts remain open Phase 8 gates.

**Clean Dev onboarding check (2026-12-02):** launched NCC Browser Dev with a
physical clean profile under `/tmp`, `NCC_AUTOMATION=1`, and the current
companion source install. The browser opened the 380 px panel and loaded the
account settings with no extension renderer errors. A newly generated
disposable browser identity had no kind-0 event; MarmotApp displayed `Needs
Input · Missing` and offered `Retry profile discovery`. Retrying left the step
recoverable and did not publish metadata. This confirms the missing-profile
retry UX in the real Dev build, but the account has no linked group or incoming
invitation, so it does not verify populated inbox cards, invite review, or
acceptance. The run used Odin `dev-2026-10:84bc3fc` required by the pinned MDK
build.

**Dev profile-proposal review (2026-12-02):** in a second clean Dev profile,
connected a newly generated disposable browser identity and opened Account
settings. The missing kind-0 profile state offered `Set profile metadata`;
entering a test name and choosing `Preview changes` produced the Rust-backed
review screen with the proposal rendered as text and explicit Approve and
Discard actions. Discard returned the step to `Needs Input · Missing`; the test
did not approve or publish the profile. The renderer console stayed empty. This
verifies proposal preparation and discard in Dev, but not public approval or
completion of the remaining onboarding steps.

**Invitation review presentation extraction (2026-12-02):** `panel.js` now
passes invitation data and injected formatting helpers into
`projectMobileInviteReview`; the mobile review component owns the title, relay
summary, notice, and accept/dismiss labels for compatibility and MarmotApp
invitations. The shell retains active-invitation state, focus, navigation, and
response operations. Component tests cover joinable, unavailable, and
authenticated invitation copy. Live review/acceptance still needs a populated
invitation in Dev.

The mobile review component now also owns the view transition: it hides the
inbox, exposes and focuses the review page, then hides that page on close. The
sidebar still controls the selected invitation and restores focus to its
trigger after refreshing the inbox. A component test covers both visibility
states and initial focus.

**Settings-page navigation extraction (2026-12-02):** settings subpage opening
and closing now live in `mobile-settings-navigation.js`. The component owns
page visibility, nested return-page behavior, launcher focus, and focus
restoration; `panel.js` retains unsaved-edit confirmation and onboarding
editor dismissal before delegating the close transition. The same component
now owns the top-level transition between chat home, conversation, and
settings, including clearing stale settings subpages. Focused tests cover
opening, focus, top-level close, nested page return, and the top-level view
stack. The companion suite and `panel.js` syntax check pass. This removes
another group of mobile-view mutations from the sidebar shell, while remaining
conversation subviews and Phase 8 live flow gates stay open.

**Conversation and chat-home subview navigation (2026-12-02):** extracted the
shared mobile subview transition into `mobile-view-navigation.js`. It now owns
page visibility, return-target bookkeeping, container state, and launcher focus
for conversation and chat-home pages. The shell keeps the shared-media playback
cleanup hook and other page-specific operations. Tests cover opening, closing,
state cleanup, visible focus restoration, and hidden launchers; the companion
suite, source syntax checks, and `git diff --check` pass. Live sidebar checks
and remaining screen/flow parity are still open.

Settings subpages now use the same mobile subview component, including nested
account-to-device/settings returns. `mobile-settings-navigation.js` retains
only the account/session-fenced top-level origin and view-stack behavior; the
shell still confirms unsaved edits before delegating page close. Companion
tests cover nested parent restoration through the shared component.

**Packaged Dev navigation check (2026-12-02):** rebuilt the companion package
with the pinned MDK/WASM toolchain and its five generated codec tests passing.
In a physically clean `/tmp` NCC Browser Dev profile, the packaged sidebar
loaded at 380 px with an empty renderer console. Live navigation passed from
chat home to Settings, Appearance, back to Settings, Account, Linked devices,
back to Account, back to Settings, and finally back to chat home. No account
was connected and no account state was changed. This validates the latest
mobile view stack in the Dev build; authenticated account pages, populated
conversation subviews, and the broader Phase 8 screen/flow parity remain open.

**Mobile dialog transition extraction (2026-12-02):** `mobile-dialogs.js` now
owns modal open/close visibility and nested return-focus handling in addition
to mounting accessible dialog structure and trapping Tab. `panel.js` delegates
modal transitions to that controller while retaining each confirmation's
business decision. Tests cover stacked-dialog focus restoration and closing a
modal back to its launcher; the full companion suite, syntax checks, and diff
whitespace check pass. Rebuilt the package with the pinned MDK/WASM toolchain
and five codec tests passing. In a fresh Dev profile, changed an unsaved chat
relay draft, verified the mobile discard dialog appeared, chose Keep editing
and confirmed the draft remained, then discarded it and returned to Settings.
The 380 px panel's renderer console stayed empty. This verifies the live dialog
transition and discard flow; confirmation dialogs tied to populated account
and conversation actions remain part of broader flow parity.

**Mobile popup-menu keyboard interaction (2026-12-02):** arrow/Home/End
navigation, Escape return behavior, and Tab close behavior for the group, new
chat, and composer menus now live in `mobile-menus.js`; panel-specific menu
positioning, action callbacks, and Escape propagation remain at the host
boundary. Focused tests cover wrapping over visible enabled actions and each
keyboard close path. The companion suite, syntax checks, and diff whitespace
check pass.

The same module now owns menu opening and closing: it synchronizes visibility,
`aria-expanded`, first-item focus, and optional focus restoration. The panel
still performs geometry placement for the group menu and decides each menu's
business actions. Focused tests cover this open/close lifecycle; the companion
suite passes after the integration.

Rebuilt the 0.1.25 package with all five WASM codec tests passing, then opened
the New menu in a fresh NCC Browser Dev profile at 380 px. Its three actions
were visible; Escape closed the menu and restored chat home. The renderer
console remained empty. Group and composer menu execution still require a
connected populated conversation for live coverage.

Outside-click dismissal for the same three menus now also lives in
`mobile-menus.js`; the panel supplies each menu's allowed trigger/content
region and close callback. Tests check that clicks inside one menu preserve it
while closing unrelated menus, and verify that the listener can be removed.
The full companion suite and syntax/whitespace checks pass.

The follow-up package build passed all five WASM codec tests. In a fresh
NCC Browser Dev profile, opening New and then clicking Settings closed the New
menu and displayed the settings list at 380 px; the renderer console remained
empty. This verifies the new outside-click dismissal alongside the top-level
settings transition.

Modal Escape and Tab routing now also lives in `mobile-dialogs.js`; the shell
passes the current dialog's cancellation action so confirmation-specific state
remains owned by the host. The full companion suite, source syntax checks, and
diff whitespace check pass, including nested-dialog focus and modal keyboard
coverage.

The latest 0.1.25 package again passed all five WASM codec tests. In a clean
Dev profile, Escape closed the unsaved chat-relay discard dialog while keeping
the draft and Chat settings page open; the renderer console was empty. This
checks the extracted modal keyboard contract in the actual packaged sidebar.

Folder-assignment option rendering now also lives in `mobile-folder-manager.js`;
the panel supplies the active folder collection and current chat selection.
Focused coverage verifies the no-folder option, dynamic folder choices, and
resetting the selection when folders are empty. This removes another piece of
mobile UI construction from the shell without changing assignment persistence
or menu/modal ownership.

Group-settings retention selection is now part of `mobile-group-settings.js`.
The component preserves the five standard choices and adds a readable option
for a duration returned by Rust that is not in the preset list; the shell only
passes the account-backed value. Focused coverage checks standard, custom, and
unset durations.

**Folder editor component completion (2026-12-02):** the mobile folder manager
now owns folder-form field projection, advanced/basic visibility and state,
and form open/close presentation. The panel still owns account/session fencing,
confirmation before replacing filter modes, validation, persistence, and save
behavior. Focused editor tests, the full companion suite, root TypeScript checks,
and the companion Vite production build pass. The rebuilt Dev UI still needs a
visible-window run to verify the form at sidebar width.

**Mobile attachment component coverage (2026-12-02):** focused tests now cover
video playback controls, image previews, and generic-file download links in
addition to audio. The five attachment-component tests pass. This verifies the
browser presentation branches only; live Rust-backed sends and downloads for
the remaining attachment types stay open under Phase 7.

**Poll voter presentation aligned to Android (2026-12-02):** the sidebar poll
card now has a separate “View votes” action and opens a conversation-level
accessible dialog, matching the pinned Android poll interaction. The dialog
reads MarmotApp's Rust-backed per-voter cursor pages for account sessions and
uses projected compatibility votes only for fallback sessions. It preserves
retry, load-more, voter profile/avatar discovery, and stale-session fencing.
Focused automated coverage exercises paging, duplicate voters, retry, disposal,
and rendering. The live multi-voter Dev poll gate remains open.

**Current package and Dev check (2026-12-02):** the full companion suite and
sidebar production build pass. Root TypeScript checks pass. A fresh
`companion:package` run rebuilt the pinned Rust/WASM asset using an isolated
Cargo cache under `/tmp`, passed all five generated WASM codec tests, and
produced companion 0.1.25. A clean source Dev launch reached the Vite renderer
server, but no native NCC Browser window was observable through CUA, so it
provides no live UI evidence. The temporary profile and Cargo cache were
removed; the live Dev flow gates remain open.

**Rust attachment type contract coverage (2026-12-02):** the account-bound
`sendMessage` session test now submits image, video, audio, and generic-file
attachments through one Rust `uploadMedia` batch. It asserts filenames, MIME
types, encoded bytes, send disposition, and that source plaintext buffers are
zeroed after submission. The focused session suite passes (63 tests). This
verifies the sidebar-to-binding contract for those MIME types; live Rust-backed
send/download checks for the remaining attachment types are still required.

**Next-minor release gate (2026-12-02):** the integrated root `npm run build`
passes, including NCC Search and Site Publisher builds, White Noise 0.1.25
package generation with five WASM codec tests, optimized Linux MarmotApp
sidecar staging, TypeScript checks, Electron main/preload/renderer builds, and
packaged-module validation. Repository `npm test` passes (1,156 passed, 6
skipped); the extension-registry test regenerates the tracked runtime chunks,
which are included in the current working release artifact. At that time the
NCC Search development dependency audit reported two critical and one moderate
Vitest advisory; that dev-only toolchain issue was later resolved by upgrading
to Vitest 5.1.2 as recorded below. Live Dev UI smoke testing remained open
because this run exposed no NCC Browser window through the available window
automation.

**Distinct invitee account onboarding retry (2026-12-03):** a second fresh
isolated Dev profile completed the reviewed-input Profile and Follows paths,
read/write relay configuration, inbox relay configuration, and explicit
single-device setup. Its final KeyPackage signer request was visibly a
kind-30443 event with “Always allow” unchecked. The Dev process exited before
the one-time approval could be submitted; persisted onboarding state now
reports `KeyPackage: RetryableFailure` with `PublicationFailed` and an unknown
endpoint/outcome. Restarting the same Dev profile was blocked because this
execution environment denied binding the local Vite server (`listen EPERM` on
127.0.0.1:5173). This does not verify a completed second recipient, multi-
recipient invitation, Welcome acceptance, or message fanout. Continue by
relaunching the isolated Dev profile in an environment where its local server
can bind, retry the KeyPackage publication, then onboard another distinct
account and exercise the batch invitation and acceptance flow.

**Recipient profile runtime retry diagnosis (2026-12-03):** with authorized
elevated local access, the same profile launched successfully on renderer port
5174 and its existing local identity was confirmed in Identity & signer
settings. Reconnecting the companion produced a `getPublicKey` prompt for that
recipient identity; the one-time request was reviewed and approved with
“Always allow” unchecked. The sidecar then returned `RuntimeBusy` twice and
exited. Its profile contained an empty `.marmot-runtime.lock` dated from the
earlier run, with no live `ncc-marmot` process; removing only that confirmed
stale lock did not revive the exited sidecar. The Dev process subsequently
terminated, so no KeyPackage retry could be completed. This narrows the blocker
to stale MarmotApp runtime ownership/startup for this persisted profile; it
does not change the failed second-account or multi-recipient gate. The live
code already exposes the multi-member selector and routes account-backed
`inviteMembers` through MarmotApp, but batch Welcome acceptance and message
fanout still require live verification with healthy independent recipient
profiles.

**Correction and batch-invite route diagnosis (2026-12-03):** the empty
`.marmot-runtime.lock` file observed during the earlier `RuntimeBusy` incident
is the advisory-lock file itself, not evidence that a lock is stale. Never
remove or replace that file: doing so can split advisory locks across inodes.
A later direct sidecar launch returned `ready`, so the earlier transient
ownership failure is not currently reproducible.

Two isolated desktop Dev profiles now have distinct browser signer identities
and MarmotApp onboarding snapshots with all six steps passed and `ready: true`.
The second recipient's Profile and Follows were completed through reviewed
kind-0/kind-3 inputs; its relay, inbox, single-device, and KeyPackage steps
also completed. A fresh sender group accepted both distinct recipients in one
batch-invite submission, but MarmotApp returned `missing inbox route` for each;
no Welcome was submitted. Direct public queries found a kind-10050 event for
each account on `relay.ditto.pub` (and for one account also
`relay.damus.io`), despite both local onboarding snapshots recording
`wss://relay.us.whitenoise.chat` as the recommended Inbox relay. This does not
yet prove an NCC UI or binding defect. Pinned Rust source confirms member
resolution requires a safe kind-10050 route obtained from a completed
directory lookup, using configured discovery relays and, after a confirmed
kind-10002 list, the account's advertised outboxes. The exact signed kind-10050
`relay` tags and which completed lookup source served each event have not yet
been captured. Next, inspect only those tags and compare them with each
recipient's signed kind-10002 outboxes and sender discovery sources; retry the
same invitation only after Rust can resolve a safe route. Do not count local
`InboxRelays: Passed` or finding an event on an arbitrary relay as proof of
invitation readiness.

**Public relay record detail (2026-12-03):** narrow, read-only queries of the
five configured public relays found each recipient's signed kind-10050 event
on `relay.ditto.pub`; one was also returned by `relay.damus.io`. Both events'
only `relay` tag is `wss://relay.us.whitenoise.chat`. Each account's signed
kind-10002 event, found on Ditto and Damus, advertises the configured read/write
relays including Ditto, Damus, EU, and US. Thus the inbox target itself is
present and the account's NIP-65 outboxes include the relays that served its
metadata. The remaining mismatch is that MarmotApp's sender-side completed
directory resolution still produced no usable inbox endpoint. Inspect the
runtime's directory-source set, exact event verification/freshness, and cached
relay-list state before changing event tags or bypassing Rust's route checks.
This query did not request or expose any signing keys.

The desktop batch-invite release gate remains open: no acceptance or
post-invite message fanout has been verified. The earlier stale-lock diagnosis
above is superseded by this correction.

**Directory lookup relay configuration fix (2026-12-03):** the pinned Rust
`nostr-directory` member resolver reads kind-10002/kind-10050 using
`Directory::directory_source_relays()`. With the NCC sidecar's default
`MarmotAppConfig`, that set fell back to only the configured operational
relays; the deployment's discovery indexers were separate and were not
included. This explains why the public records found on Ditto were invisible
to the sender's Rust invitation lookup. The NCC host now configures the
directory read set as operational relays plus the White Noise deployment's
discovery indexers, using MarmotApp's `with_directory_relay_urls` API. It
leaves account/group transport on the operational relay set. `cargo check
-p ncc-marmot --locked` and the complete `npm run build` pass with pinned Odin
dev-2026-10. A focused Rust regression test verifies the host config includes
all operational and deployment discovery relays without duplicates. The full
`cargo test -p ncc-marmot --locked` suite passes (15 library and 3 dispatcher
tests on the current checkout). Live batch-invite
verification remains open. The user denied the
Dev browser-development access prompt, and the automation service explicitly
instructed the agent not to retry or seek an alternate access path. The Dev
process was stopped and the three disposable `/tmp/ncc-release-*` profiles
were removed; the preexisting workspace `.tmp/` was left untouched. The code
fix is therefore build-verified but not live-verified. Resume only if the user
re-enables browser-development access, then use fresh disposable accounts to
retry the two-recipient invite and verify both Welcome acceptance and
post-invite message fanout.

**Actionable invitation readiness results (2026-12-03):** per-recipient Rust
member-resolution failures now include status-specific next steps in the invite
review: missing inbox route, missing/outdated/invalid KeyPackage, incompatible
device, or incomplete relay discovery. Unknown statuses retain the generic
no-invite explanation; selected members still state that selection does not
confirm Welcome delivery or joining. The focused invite-outcome test passes.
This improves failure recovery copy without changing Rust outcomes or
submitting an invitation for an unready account. Live sidebar review remains
unverified because Dev browser-development access was denied.

**Companion artifact pipeline failure (2026-12-03, superseded):** an earlier
`npm run companion:package` attempt passed the companion Vite production build
and WASM compilation but could not fetch pinned MDK revision
`b2037171456ae5725de69a65aac5491040287f5d` because network DNS was unavailable.
At that point package validation/packing and WASM codec checks had not run.
This failure was superseded later the same day by the **Full desktop production
build and companion artifact** entry below, which records successful pinned
WASM packaging, all five codec checks, sidecar staging, TypeScript, and full
root `npm run build`. Do not treat the earlier network failure as a current
build blocker.

**Full desktop production build and companion artifact (2026-12-03):** with
network access and the pinned Odin dev-2026-10 toolchain available,
`npm run companion:package` completed: the MDK WASM release build passed, all
5 WASM codec tests passed, and package validation produced
`resources/extensions/white-noise-companion.nccx` at version 0.1.25. The full
root `npm run build` then passed, including ncc-search and site-publisher
builds, companion package and codec checks, release MarmotApp sidecar
compilation/staging, node and web TypeScript checks, Electron main/preload/
renderer builds, and the packaged-module check. The ncc-search clean install
at that time reported three npm audit advisories in its dev-only Vitest tree
(two critical `tinypool`, one moderate `@vitest/mocker`); the later clean audit
and fixed toolchain are recorded immediately below. Live distinct-account
invite acceptance/fanout, relay recovery/convergence, remaining media and
poll-voter cases, and the broader Phase 8 live sidebar review remain open as
listed above.

**NCC Search test-runner advisories resolved (2026-12-03):** the pinned
`ncc-server` submodule's ncc-search UI dev dependency upgraded from Vitest
3.2.7 to npm's patched 5.1.2 in commit `0517994` on
`codex/ncc-search-vitest5-security`. The regenerated lockfile retains all 16
Rolldown platform bindings and every optional dependency reference. The UI
test suite passes (49 tests), `build:nsite` passes, the root `nccsearch:build`
passes, and `npm audit` reports zero vulnerabilities. A full root `npm run
build` after the submodule update also passes with the same package, WASM,
sidecar, typecheck, Electron, and packaged-module checks. This removes the
NCC Search dev-tool advisory from the current desktop build; it does not close
the live account invite, relay recovery, or sidebar release gates.

**Root test suite (2026-12-03):** the first sandboxed `npm test` run could not
open local test listeners or spawn the companion packager (`EPERM`), causing
network/local-service tests to time out. Re-running with the already approved
local execution and network permissions completed cleanly: 122 test files
passed, 5 skipped; 1,156 tests passed, 6 skipped. This covers the full current
root Vitest suite; it does not replace the live desktop Dev release gates above.
The successful package build also refreshed the checked-in compatibility chunk
manifest and runtime bundles; these generated outputs are included with this
update so the repository's runtime asset graph matches the validated package.

**MarmotApp account-reference fence (2026-12-03):** the account-backed panel
always completes Rust onboarding before creating its runtime, but malformed
onboarding data could previously leave the account reference empty or point it
at another signer; `createMarmotAppSession` would then return `null`, allowing
the panel to enter its WASM compatibility fallback. `ensureMarmotAppAccount`
now requires the Rust account reference to exactly match the active browser
signer's public key (case-insensitive, with no surrounding whitespace) and
checks every initial, restored, resumed, and edited onboarding snapshot against
that same signer before exposing it. The pinned Rust `OnboardingSnapshot` type
requires `account_id_hex`, matching this check. Regression coverage rejects a
missing, mismatched, or whitespace-padded initial reference and wrong-account
restore, resume, and onboarding-action responses. The compatibility client
remains available for intentionally compatibility-backed sessions. Focused
session tests, the full companion suite, root TypeScript checks, and packaged
build all pass; an archive read confirms the validated `.nccx` contains the
guard. This closes the
malformed-reference cutover leak but does not replace the open live Dev
invitation and cross-device gates above.

**WASM durable-send publication settlement (2026-12-03):** extracted the
regenerated application-message publish/settle path into a deterministic
helper. Regression tests prove that partial relay success confirms the durable
MDK intent, while zero acknowledgements re-arm it for a later reconnect. The
focused outbox tests, full companion suite, root TypeScript checks, companion
package validation, and all five WASM codec checks pass. The packaged archive
contains the helper and all 18 generated bundle-manifest entries. This verifies
the local outcome decisions; offline-to-online delivery, retry after reload,
and visible relay-convergence status still require live Dev verification.

**Truthful text-send feedback (2026-12-03):** the sidebar previously showed
“Message sent” for plain-text MarmotApp sends even when Rust returned
`accepted_pending` or `completion_unknown`. Send confirmation copy now reports
pending relay delivery or asks the user to check the chat before retrying an
unknown outcome; attachment feedback uses the same shared policy. Four focused
copy tests and the full companion test suite pass. This fixes the local UI
status contract but does not replace live relay-convergence and recovery
verification.

**Retryable poll-voter refresh (2026-12-03):** if the Rust voter page refresh
failed after rows had already loaded, the sidebar kept the stale rows without
showing the error or offering retry. It now preserves the last successful page
and renders a refresh-specific failure with a retry action. The poll-vote UI
suite covers retained rows and retry; the full companion suite passes. Live
multi-voter relay verification remains open.

**Late contact-profile discovery (2026-12-03):** missing kind-0 lookups for
contacts previously stayed cached until reconnect or explicit invalidation.
Negative profile results now expire after 60 seconds, while positive metadata
remains cached for the session and concurrent lookups still coalesce. A focused
cache test verifies that a profile published after an initial miss becomes
visible after the expiry. Live relay discovery remains part of the onboarding
and profile verification gates.

**Serialized failed-send recovery (2026-12-03):** the sidebar's per-chat outbox
now awaits its asynchronous failure callback before allowing the next queued
send to start. This prevents draft restoration and failed-send state updates
from racing a subsequent message in the same conversation. Focused outbox tests
cover callback ordering and discarding a queued send before delivery.

**Strict multi-recipient invite inputs (2026-12-03):** the session facade now
requires a non-empty array of distinct 64-character account public keys and
validates the initial-admin subset before either backend is called. The Rust
sidecar dispatcher now rejects a missing recipient array and any non-string
array member instead of silently filtering it into a partial invite. The
focused session tests pass. The sidecar parser test now passes with the pinned
Odin `dev-2026-10-nightly:84bc3fc` restored under `/tmp`:
`ODIN=/tmp/odin-dev-2026-10/odin cargo test -p ncc-marmot --locked` passed all
15 library and dispatcher tests. The temporary compiler and archive were
removed after verification.

**Retryable shared-media paging (2026-12-03):** a failed first shared-media
request previously left no visible retry control, and a failed later page
replaced media already loaded with the error. The failed category now retains
its cursor and remains retryable through the existing Load more action; later
page failures append an accessible status while preserving previously loaded
items. Focused component tests and the full companion test suite pass. Live
relay pagination and media rendering remain part of the open Phase 7/8 gates.

**Partial group-settings outcome feedback (2026-12-03):** group settings are
separate mutations in both the Rust account runtime and compatibility fallback,
so an error in a later step can follow successful relay or photo submissions.
The session facade now explains when earlier changes may already have been
submitted, names the step that stopped, and asks the user to review the group
before retrying. Regression tests cover both backends; the focused session
suite passes. Live multi-field group-settings review remains part of the Phase
8 gate.

**Disconnect media cleanup (2026-12-03):** disconnect now pauses and rewinds
audio/video elements across both timeline and shared-media views before
revoking the account's cached object URLs. A lifecycle regression test covers
document-wide cleanup; the focused test, full companion suite, and production
companion build pass. Live playback and account-switch behavior remain part of
the sidebar verification gate.

**Rust pending-send timeline status (2026-12-03):** the MarmotApp chat-list
projection already reports the latest message's `delivery_state`, but the
sidebar discarded it before building the conversation timeline. The adapter
now retains the state, maps Rust's current pending message IDs into timeline
delivery markers, and refreshes the open Rust conversation when its latest
message or pending state changes. The status follows current Rust projections
instead of a permanent local warning. Projection tests and the full companion
suite pass, as does the production companion build; live offline-to-online
status transitions remain part of the release verification gate.

**Poll voter pagination retry (2026-12-03):** the vote dialog's retry action
now retries the failed next-page cursor after pagination errors, preserving
already loaded voter rows and pages. Initial-load and background-refresh
failures still retry from the first page. Pager tests cover initial and later
page recovery; the focused test, full companion suite, and production companion
build pass. Live paginated voter verification remains part of the Phase 7/8
release gates.

**Stale media result cleanup (2026-12-03):** attachment downloads now keep
plaintext buffers only through preview creation and wipe every returned buffer,
including stale or failed view results. Downloads are fenced to the captured
account and open group before rendering or caching, preventing an account
switch from placing old-account media under a new-account cache key. Group-photo
loads use the same session fence, account-scoped cache keys, and byte cleanup;
disconnect revokes cached Rust-backed group-photo URLs. Lifecycle regression
tests cover buffer wiping and stale-result suppression. Follow-up sequencing
also gives each photo target a latest-request-wins token, so a slower prior
group/photo load cannot overwrite a newer choice on the same connected account.
Cached photo URL replacement and invalidation now revoke old URLs, and changing
an editor/avatar target from one cached group photo to another revokes its prior
target URL while retaining the URL owned by the cache. The seven lifecycle
checks, full companion suite, and production build pass; live account-switch
and photo-refresh behavior remains part of sidebar verification.

**Cached chat-avatar URL ownership (2026-12-03):** chat-list rerenders revoked
every avatar URL, including URLs still owned and reused by the Rust-backed
group-photo cache. A later rerender could therefore reuse an already-revoked
URL. Avatar teardown now detaches the URL and revokes it only when no cache
owns it; assigning a new photo follows the same ownership rule. The focused
lifecycle suite now covers cache-owned and temporary target URLs, cache
replacement and clearing, and latest-request sequencing. All nine focused
checks, the full companion suite, and production build pass. Live Rust-backed
photo rerender and account-switch review remains part of the desktop gate.

**Device-link account-switch fencing (2026-12-03):** start-link, pending-link,
and linked-device controls now capture the connected runtime and its Rust
account reference before mutation. After each asynchronous operation, they
refresh account/device state or show feedback only while both still identify
the same account; stale errors are suppressed and detached controls are not
updated. The cancel-onboarding control is disabled during a setup mutation and
its completion/error handling checks that the captured account still owns the
onboarding state, preventing cancellation from racing a pending setup action.
Source syntax, the full companion suite, and production build pass. Live linking
between the Android and NCC Browser clients remains an open cross-device release
check.

**Core action stale-result fencing (2026-12-03):** poll creation, batch invite
submission, and KeyPackage publication now retain their starting account (and
chat where relevant) and only update the active sidebar when that same context
still owns the result. Stale failures no longer appear as errors for the newly
selected account. Source syntax, the full companion suite, and production
build pass; live poll, invitation, and KeyPackage publication results remain
part of the Dev release checks.

**Timeline, menu, and contact session fencing (2026-12-03):** group opening,
poll votes, reactions, bulk deletion, chat-menu mutations, member changes,
encrypted-media actions, direct-chat creation, and group details/settings now
stay bound to the initiating account/chat across asynchronous Rust calls and
refreshes. Stale results no longer reopen an old group or report completion in
a newly selected account. Syntax checks, the full companion suite, and
production build pass. Live timeline, contact, and menu interaction review
remains open in the desktop release gate.

**Recovery UI account binding (2026-12-03):** backup now uses the captured
session and suppresses status/errors if that account disconnects while the
vault operation is running. Restore retains the initiating account operations
through its deliberate disconnect, checks the active signer before describing
the result, and identifies when restored chat data belongs to the previously
active account. It still reconnects whichever account is currently active.
Source syntax, the full companion suite, and production build pass. Live vault
restore across signer changes remains part of desktop recovery verification.

**Relay-restart signer serialization (2026-12-03):** saving relay settings now
holds the connection-attempt guard while the singleton Marmot runtime restarts
and while the new preferences persist, preventing periodic signer detection
from attaching a different account mid-restart. It checks the active signer
immediately after releasing the guard and applies the returned subscriptions
and watcher state only to the runtime that initiated the change. If the signer
changed, the saved relay list is used by the account reconnect and the old
runtime result is discarded. Syntax checks, the full companion suite, and
production build pass; live relay-change recovery remains part of the desktop
release gate.

**Group-management stale-result fencing (2026-12-03):** group creation and
settings saves now capture their Rust-backed session before reading files or
calling the sidecar. They stop before mutation if the account/editor changed,
and avoid navigating to or refreshing stale chat state after completion. A
photo cache is still invalidated after a successful same-account save even if
the editor was closed while it ran; completion and partial-failure feedback
remain visible for that account. Leave and admin-handoff errors/results also
stop updating the sidebar after an account switch. Syntax checks, the full
companion suite, and production build pass. Live group mutation and outcome
verification remain open in the desktop release gate.

**Timeline and chat-action session fencing (2026-12-03):** opening a group now
keeps timeline and unread mutations on its captured runtime and stops if the
account or selected chat changes during rendering. Poll votes, reactions,
bulk deletion, Rust-backed and compatibility chat-menu mutations, group-member
changes, encrypted-media enablement, and group details now apply the same stale
result checks before refreshing or reporting completion. Syntax checks, the
full companion suite, and production build pass; live timeline and menu review
remains part of the open desktop gate.

**Clean-profile Dev launch retry (2026-12-03):** with the current source
extension and `NCC_AUTOMATION=1`, companion packaging completed and all five
WASM codec checks passed. The first `npm run dev` attempt stopped in the
MarmotApp sidecar build because the pinned Odin executable previously kept at
`/tmp/odin-dev-2026-10/odin` had been removed during temporary-file cleanup.
Starting Electron separately with the already staged sidecar kept the Dev
process alive, but the host selected Wayland with a Vulkan incompatibility and
exposed no window through the available CUA window service. The new physical
`/tmp/ncc-refactor-next-minor` profile wrote `automation.json` with zero
registered agents, so it cannot authenticate an MCP client. No sidebar or
account flow was verified. The empty profile was removed after stopping the
Dev process. Restore the pinned Odin toolchain and a registered disposable
Agent Control identity before another live release check; do not count this
attempt as UI or onboarding evidence.

**Pinned-toolchain Dev smoke follow-up (2026-12-03):** restored the official
Linux `dev-2026-10` Odin archive in `/tmp` and verified the compiler reports
`dev-2026-10-nightly:84bc3fc`. With that `ODIN` path, MarmotApp sidecar
staging succeeds and the full root `npm run build` passes, including the
White Noise 0.1.25 package, five WASM codec checks, TypeScript checks, Electron
main/preload/renderer builds, and packaged-module validation. The source-folder
extension installed in a fresh physical Dev profile. Using the previously
authorized disposable Agent Control identity, local MCP opened the companion
at 380 px and read the disconnected “Connect account” state; its renderer
console was empty. This verifies Dev startup and the empty sidebar only. The
profile had no browser signer, so account onboarding, relays, and populated
Rust flows were not exercised. The profile and restored toolchain were removed
after verification; do not count this as closing the remaining live release
gates.

**Throwaway-account profile discovery retry (2026-12-03):** repeated the clean
Dev run with the supplied throwaway signer and an isolated profile. Clicking
Connect account entered MarmotApp onboarding; the account snapshot reported
`Profile: NeedsInput · Follows: Pending · Relays: Pending · InboxRelays:
Pending · SingleDevice: Pending · KeyPackage: Pending`. The Account page showed
an enabled **Retry profile discovery** action for `Profile: Needs Input ·
Malformed`. Invoking it returned a discovery-relay failure, kept retry and
discovery-relay editing enabled, and explicitly stated that the failure does
not prove the kind-0 event is missing and that no account metadata was changed
or published. The panel console remained empty. This verifies retryable UI and
non-mutating failure handling for discovery failure; it does not establish
whether this identity has a kind-0 event, or complete account onboarding.
The Dev profile was stopped and removed after the check.

**Fresh-key missing-profile Dev attempt (2026-12-03):** generated a new
throwaway signer in a clean Dev profile with no prior profile metadata write.
The Connect account action did not complete: the sidebar remained disconnected,
while Account setup retained `Profile: RetryableFailure · Discovery Incomplete`
and the other MarmotApp steps as Pending. The page explicitly explained that
the relay lookup failure does not establish that kind-0 is missing and left
Retry profile discovery and discovery-relay editing available. Renderer logs
were empty. No metadata was published. This run cannot verify the confirmed
missing-kind-0 case or subsequent discovery after publishing kind-0; those
remain open live release checks.

**Directory lookup regression scope (2026-12-03):** strengthened the
`ncc-marmot` regression from checking only the host config fields to building
the pinned `MarmotApp` with that host config and asserting the effective
`Directory::directory_source_relays()` result contains every operational and
deployment discovery relay with no duplicates. This directly covers the
lookup source set used by member resolution. The targeted Rust test passes
with Odin `dev-2026-10-nightly:84bc3fc`; it does not replace the still-open
multi-recipient Welcome and message-fanout Dev gate.

**Onboarding retry account-switch fencing (2026-12-03):** a Profile discovery
retry now checks that the initiating account reference and Rust operation set
still own the result both after MarmotApp discovery and after the follow-up
kind-0 lookup. If the account changes, it invalidates any old-account cache
entry and suppresses the stale profile, onboarding snapshot, and error. The
same operation-identity fence now protects other onboarding actions and their
post-completion overview refresh. Pending MarmotApp onboarding now retains a
temporary read-only profile lookup context, so Retry performs the fresh kind-0
query even though the chat session is not connected yet. The context is
cleared on cancel, successful session connection, disconnect, and signer
mismatch. Eleven focused profile-cache tests pass, including account changes
during both asynchronous stages; `panel.js` passes syntax checking. Companion
0.1.25 packaging and all five WASM codec checks pass. This protects account
switching locally; live onboarding remains part of the Dev release gate.

**Bounded live-relay event deduplication (2026-12-03):** long-lived sidebar
relay subscriptions previously retained every observed event ID for the entire
subscription lifetime. `relay-live.js` now keeps only the most recent 16,384
IDs, matching the pinned MarmotApp's persisted seen-event window, while still
deduplicating recent events received from multiple relays. A focused regression
checks suppression within the window and eviction of the oldest ID. All five
live-relay tests pass. The full root production build also passes, including
companion 0.1.25 packaging and five WASM codec checks, MarmotApp sidecar
compilation/staging, TypeScript checks, Electron main/preload/renderer builds,
and packaged-module validation. Generated hashed compatibility chunks and
their asset manifest are refreshed for the package. This is local
recovery/lifecycle coverage and does not replace live relay outage and
publication-convergence verification.

**Poll voter pager stale-read recovery (2026-12-03):** a page request that
finished after its dialog/session became stale could leave the pager's shared
busy flag set. Read ownership is now tied to the request generation, so a
stale completion releases only its own busy state and cannot unlock a newer
request. A regression invalidates a pending read, restores the view, and
confirms that a fresh voter page loads. The focused pager test passes; live
multi-voter Rust-backed verification remains open.

**Poll voter bridge response validation (2026-12-03):** the sidebar now checks
Rust voter pages for the expected page flags and typed voter fields before
updating its cursor or rows. Invalid bridge responses enter the existing
retryable initial, next-page, or refresh error states, preserving any rows
already loaded. The focused poll-voter suite passes all nine tests; live
multi-voter Rust-backed verification remains open.

**MarmotTS UI boundary regression guard (2026-12-03):** audited the current
sidebar source and confirmed direct `marmot-ts` imports remain isolated in
`marmot-entry.js`, the lazy compatibility client. Added a companion test that
fails if a root-level sidebar/UI module imports that package directly, and
included it in the standard companion suite. The full companion suite passes;
this protects the Rust operation-facade boundary but does not replace live
flow verification or remove the supported compatibility fallback.

**Fail-closed Rust send confirmation (2026-12-03):** the pinned MarmotApp
contract serializes send dispositions as `published`, `accepted_pending`, or
`completion_unknown`. The sidebar already handled the latter two, but an
absent or future disposition could fall through to “sent.” Rust-backed text
and attachment sends now show an error and ask the user to check the chat for
an unrecognized result; compatibility copy is unchanged. Six focused delivery
copy tests pass. Live relay convergence remains open.

**Fail-closed Rust mutation outcomes (2026-12-03):** the same missing/future
disposition could make group leave, admin/member changes, encrypted-media
enablement, and combined group settings appear complete. A shared normalizer
now maps anything outside the three pinned Rust values to `completion_unknown`;
the UI presents its existing check-before-retry message for those outcomes.
Compatibility behavior stays separate. The MarmotApp session suite passes all
72 tests, including missing and future mutation statuses, and the full
companion suite passes with the normalizer contract test included. Live
mutation and relay-convergence checks remain open.

**Onboarding editor operation fencing (2026-12-03):** reviewed-input editor
submissions now retain the reviewed revision and recovery epoch, and only
apply the returned snapshot or failure-refresh if both the account reference
and operation object still match. This closes a race where a stale editor
request could overwrite onboarding state after a same-account runtime swap.
Focused races cover the exact request payload and operation replacement; the
full companion suite passes with the check wired into `npm test`. Live Dev
onboarding remains a release gate.

**Fail-closed member invite summaries (2026-12-03):** an invite operation with
no confirmed selected recipient could previously produce a successful
“submitted for 0 members” summary. The summary now requires at least one
confirmed selection and otherwise reports an error with a check-delivery
prompt. Unknown Rust recipient statuses no longer claim the invite was not
submitted; their detail directs the user to inspect delivery status. All ten
focused invite-outcome tests pass. Distinct-account Welcome acceptance and
message fanout remain live release gates.

**Latest invite-delivery refresh fencing (2026-12-03):** delivery history can
refresh from invite submission, group details, and Welcome retry. Overlapping
reads against the same panel target could complete out of order and let an
older delivery snapshot replace a newer one. The sidebar now keeps a per-target
request generation and also checks the captured account operation object
before rendering. The full companion suite passes with two focused generation
tests; live Welcome delivery checks remain open.

**Respect Rust send disposition without a message ID (2026-12-03):** the pinned
Rust contract explicitly says an empty `message_ids` list cannot be used to
infer whether a send was accepted. The sidebar previously checked the message
ID before `accepted_pending` and `completion_unknown`, so either disposition
could be mislabeled unsaved when the ID list was empty. Rust send copy now
honors the disposition first; a published result without an ID asks for a chat
refresh before retrying. Seven focused delivery-copy tests and the full
companion suite pass. Live relay convergence remains open.

**Fresh-key profile recovery Dev check (2026-12-03):** in a clean physical
`/tmp` Dev profile with the supplied throwaway automation identity, Connect
account entered MarmotApp onboarding and showed Profile `NeedsInput · Missing`
with Retry profile discovery and reviewed profile metadata entry available.
Retry kept the step recoverable and did not publish metadata. The explicit
metadata proposal was previewed and approved, but the signer handoff remained
`Waiting For Signer · Signer Unavailable`; retrying opened the kind-0 signing
prompt again without completing onboarding. This confirms the missing-profile
recovery UI and no-publish-on-retry behavior only. Successful signer completion,
kind-0 discovery, follow completion, and connected-session startup remain
next-minor release gates. The temporary profile and Dev process were stopped;
no key material or profile data was retained in the repository.

**Fresh-account onboarding completion in Dev (2026-12-03):** resumed the clean
physical profile with the supplied throwaway automation identity and the
separate local browser identity. MarmotApp showed Profile `Passed` after the
earlier reviewed kind-0 proposal. Follow discovery was `NeedsInput · Missing`;
entered the automation account's public key as a reviewed kind-3 proposal,
approved the exact event once, and MarmotApp advanced Follow list to `Passed`.
Reviewed and approved the configured White Noise read/write relay list (kind
10002) and the EU inbox relay declaration (kind 10050); both steps advanced to
`Passed · Inspection Completed`. The unpaired profile selected Continue with
single-device setup; after approving the displayed kind-450 account identity
proof, Device setup passed. KeyPackage initially reported a retryable
publication failure while its kind-30443 signer prompt awaited approval.
Retrying and approving that exact KeyPackage event advanced Encryption keys to
`Passed`. All six onboarding steps then showed Passed, the sidebar connected to
the Rust runtime, and the account showed 0 conversations with no linked devices,
as expected for this fresh single-device profile. Signer approvals were
one-time; `Always allow` stayed unchecked. This verifies the actual Dev UI path
through onboarding and connection, but not successful relay delivery/fanout,
restart recovery of this fresh profile, or the two-distinct-account invite
gate.

**Legacy `website` profile incompatibility found in Dev (2026-12-03):** a second isolated desktop Dev profile using the supplied automation identity was marked Profile `Malformed` because its existing kind-0 contains an `nsite://` website URI. The profile editor initially opened with blank fields because the malformed record has no editable profile proposal; entering the account's existing name and leaving Website URL blank created a reviewed proposal. Inspection of the pinned Rust code corrected the initial diagnosis: `website` is retained as a flattened extra field, and an explicit null is accepted by the validator, so a MarmotApp API change is not required. The NCC host validates and maps string/null website edits into that extra field; typed profile fields now use explicit empty strings because MarmotApp interprets null as preserve. The review card displays each proposed clear before approval. When MarmotApp has no editable profile proposal, the editor now uses a fenced read-only Nostr profile lookup as its initial values, preserving the discovered name and links so the user can clear just the invalid URL. All 18 `ncc-marmot` Rust tests and 13 focused editor tests pass. The updated companion package builds as White Noise 0.1.25 and passes all five WASM codec checks; the full root `npm run build` also passes with the patched NCC Search test runner. The isolated Dev profile produced a reviewed repair proposal, but it was never approved or published. After the Dev restart, the automation service refused browser-development access and explicitly said not to retry; the Dev process and temporary profile were then stopped and removed. Publishing/clearing the profile and advancing Profile remain unverified.

## Next minor release focus

Prioritize release blockers over the remaining compatibility/WASM parity work:

**Half-open relay recovery regression (2026-12-03):** the local relay-live test
now drives a socket that stays open but stops responding through its heartbeat
timeout, initial retry backoff, socket recreation, and resumed subscription.
This covers the client recovery path deterministically; the live outage,
reconnect, and per-relay publication-convergence gate remains open in Dev.

**Strict relay acceptance results (2026-12-03):** Nostr publication paths now
count a relay as accepting an event only when its `ok` value is the boolean
`true`. Malformed truthy values can no longer confirm durable outbound intents,
group commits, Welcomes, inbox relay lists, KeyPackages, or proposals. Focused
relay and outbox tests cover acceptance and retry behavior; live relay
convergence remains open.

**Release-path regression check (2026-12-03):** the complete prescribed
companion suite (`npm test`, including onboarding-operation and latest-request
fences) passes. Focused checks also passed for account/session fencing,
invite outcome summaries, outbox recovery, onboarding status and editor review,
and retryable profile discovery. A current run of
`ODIN=/tmp/odin-dev-2026-10/odin cargo test -p ncc-marmot --locked` also passes
all 15 library and 3 dispatcher tests, including operational plus deployment
directory-relay coverage. This confirms local regression coverage; it does not
close the live Dev gates for publishing a reviewed malformed-profile repair,
restart verification, two-distinct-account Welcome acceptance and message
fanout, or relay outage/reconnect convergence.

**Session-level self-invite rejection (2026-12-03):** the shared invitation
facade now rejects a recipient matching the active account's 64-character
public key before dispatching to either the Rust account route or compatibility
runtime. This preserves the existing contract that same-account additional
devices must use device linking rather than group invitations. The 72-test
Marmot session suite and the complete companion `npm test` suite pass. This
local invariant does not replace live two-account Welcome acceptance or
message-fanout verification; that live gate is now verified separately below.

**Fail-closed selected invite counts (2026-12-03):** a MarmotApp member result
now counts as selected only when it reports a positive integer device count.
Zero or malformed counts produce an explicit delivery-check error and an
invalid-selection row instead of a submitted-invitation claim. Welcome relay
acceptance labels also suppress malformed device totals while retaining the
fact that relay acknowledgement is not recipient receipt. Focused invite
outcome coverage also treats empty compatibility results as a delivery-check
error. Live Welcome acceptance and message fanout remain separate release
gates.

**Rust invite-boundary validation (2026-12-03):** the native IPC host now
revalidates invitation recipients before calling MarmotApp: nonempty valid
hex public keys, no duplicate or self recipients, and unique initial admins
selected from the recipient batch. This mirrors the renderer's fail-closed
invariants at the Rust boundary, so malformed direct IPC requests cannot reach
the runtime. Five focused Rust tests and all 23 `ncc-marmot` library/dispatcher
tests pass. Independent two-account Welcome receipt and fanout remain separate
live release gates.

**Populated metadata adapter path (2026-12-03):** added a positive-path test for
the sidebar-to-MarmotApp onboarding contract. It asserts messaging, Inbox, and
discovery relay sets are passed separately, and that Rust's ready
`Profile: Passed` / `Follows: Passed` result is retained without opening an
editor or retry action. The focused session test, full companion suite, and
companion package build pass. This verifies the NCC adapter's handling of a
successful import result; it does not verify MarmotApp's live kind-0/kind-3
relay discovery or cached values, which remains open for the Dev release gate.

1. **Do not require profile metadata for first-run login.** Verified on
   2026-12-03 in the original isolated Dev profile: the fresh account started
   at Profile `NeedsInput` with Follows pending and no kind-0/kind-3 events,
   then connected with Profile/Follows `Skipped` and Relays, InboxRelays,
   SingleDevice, and KeyPackage `Passed`. The same account restored as ready
   after restarting that profile. The sidebar showed only the generic secure
   account progress line while setup ran. Automated coverage now asserts
   `ContinueWithout` for both missing optional steps without profile/follow
   publication. The pinned MarmotApp regression seeds kind-0 and kind-3 events
   and verifies Profile/Follows pass; the NCC adapter regression preserves that
   ready result without opening a repair editor. Together these cover both
   missing-metadata login and populated-metadata discovery at the Rust and
   adapter boundaries.
2. **Two distinct accounts work end to end on desktop Dev builds.** Verified
   on 2026-12-03 in separate NCC Browser Dev profiles: one account invited the
   other, the recipient accepted the Welcome, both sides projected the same
   two-member group, and both test messages appeared in both timelines. The
   exact events and correction of the earlier Chats-versus-Groups view
   confusion are recorded at the end of §6.
3. **Keep the shipped Rust account route fail-closed and restart-safe.** Retain
   coverage for invite outcomes, Rust send/mutation dispositions, account and
   operation fencing, populated-profile restart, and relay recovery. Existing
   local fixes do not substitute for live relay interruption/reconnect and
   publication-convergence evidence.
4. **Continue the shared mobile-to-sidebar UI refactor only where it closes a
   release flow or incompatibility.** The mobile-derived destinations and
   components already cover much of settings, group management, invites,
   polls, and shared media, but the live Dev screenshots exposed substantial
   hierarchy drift in Settings and the chat home. Port the mobile Settings
   profile header and list hierarchy, and the home profile/search strip,
   Chats/Archived/Groups tabs, chat rows, and floating compose action. Remove
   prototype-framed cards and controls from these shared surfaces. Verify both
   at the supported narrow sidebar width before treating this phase as done.
   Defer broad compatibility/WASM feature parity that is not needed by the
   desktop release path.

Do not call the next minor release ready until the remaining relay
outage/reconnect and publication-convergence, reliable Welcome receipt/retry,
media boundary/preview, multi-voter poll, and populated direct-chat visual
gates recorded in the Next-minor reconciliation below are verified. First-run
and populated-metadata onboarding, distinct desktop accounts, one two-recipient
batch invitation, basic Rust-backed media transfer, and the supplied Settings
and chat-home layouts have passed their recorded runs. Other populated UI and
recovery cases remain open. The Android/NCC same-account identity and selected
history gate is already recorded as passed above; Android implementation work
is not part of this desktop release focus.

**Settings and chat-home UI correction (2026-12-03):** comparison with the
user-provided Android screenshots showed that the existing browser translation
had retained prototype structure despite sharing some mobile components: a
warning-card Settings hub with a separate account card, plus an older account
header and Archived/New controls on chat home. The Settings hub now presents a
profile entry and grouped mobile-style rows, and chat home now presents the
profile/search strip, Chats/Archived/Groups tabs, folder entry, and floating
compose action. Shell tokens and chat rows no longer use the bordered card
defaults. Existing Account, Notifications, Chats, Appearance, and folder
destinations remain wired; unsupported mobile-only settings entries are
disabled. Focused UI/navigation tests and the companion package build pass.
The source-folder extension was reinstalled in a clean Dev profile and both
screens were captured at 380 px. Visual review found and fixed stylesheet
cascade and wrapper-selector errors; it also verified tap-to-expand search and
a 32 px input target. A transient test query rendered through the chat list.
The wider phase remains open for populated chats, live account setup, invite
acceptance and fanout, relay outage recovery, and the other mobile-derived
destinations.

**Current Dev account setup after restart (2026-12-03):** after closing and
relaunching the source-installed Dev build on the same physical disposable
profile, the companion attached the active browser signer to MarmotApp. The
rendered setup snapshot reports Profile Passed, Follow list Skipped, Relays
Passed, Inbox relays Passed, Device setup Passed, and Encryption keys Passed;
the runtime reports zero conversations. This verifies current-profile
restore, optional follows skip, required setup completion, and reconnection
after an app restart for the existing-metadata test account. It does not prove
profile-less onboarding, two-account invitations, or message fanout.

**Flat chat-home folder chooser (2026-12-03):** the mobile screenshot has one
Chats/Archived/Groups row and a folder icon; it does not show a second row of
outlined All/custom-folder/Manage buttons. The sidebar now opens folder
selection and folder management from that icon in an unboxed dark menu, keeping
folder filtering available without adding persistent controls absent from the
mobile home. Focused folder-manager and chat-home tests pass, and the complete
prescribed companion `npm test` suite passes with the menu change included.
The root `npm run build` also passes through NCC Search and site-publisher
builds, companion packaging plus five WASM codec checks, Marmot sidecar staging,
TypeScript checks, Electron bundles, and packaged-module verification. The
source-folder UI still needs a fresh isolated Dev screenshot at supported
narrow width as part of the remaining visual parity review. Folder choices are
radio menu items, and the shared keyboard handler now includes them in
Arrow/Home/End navigation; Escape returns focus to the folder trigger and Tab
closes the popup without consuming normal focus movement. A regression test
covers radio-item keyboard navigation. A chat-home markup regression check
also asserts exactly three view tabs, the icon-triggered folder menu, and no
persistent folder chips. Both focused UI tests pass; the full companion
`npm test` and root `npm run build` pass after the keyboard fix.
The folder trigger now uses a stroke-based folder/edit SVG in place of the
Unicode placeholder, retaining its accessible name and unboxed button styling;
the chat-home markup regression test asserts the decorative icon is hidden
from assistive technology. The full companion suite and packaged root build
pass with this update.

**Mobile surface treatment and Settings search (2026-12-03):** the supplied
screenshots also clarify the shape language: Settings uses dark filled rows
with rounded outer edges and separators, while chat home uses unboxed tabs and
icon actions with a raised compose surface. Avoid adding bounded white boxes,
outlined button rows, or card borders to these shared screens; preserve the
mobile grouping and dark surface hierarchy. The Settings search icon was
previously decorative; it now expands to an inline search field, filters
settings rows by label, hides empty groups, announces no matches, and supports
Escape to clear then close. Search resets when leaving Settings. Focused
search/navigation tests, the full companion suite, and the root desktop build
pass. The live Dev screenshot check remains open.

**Chat-home search control parity (2026-12-03):** the mobile reference shows a
single unboxed search icon in the profile row. The sidebar now uses a native
button for that icon and opens the existing chat filter inline on activation;
Escape clears a query first and closes on the next press, and moving focus out
closes an empty search. The visible keyboard-shortcut pill and nested
clickable-container/input pattern were removed. The root production build
passes, including companion packaging and its five existing WASM codec checks.
Live Dev visual and keyboard review remain open.

**Optional profile onboarding clarity (2026-12-03):** the MarmotApp flow already
offers `ContinueWithout` for missing Profile and Follows discovery, but the
sidebar's explanatory copy focused on publishing or manually entering profile
data and did not clearly say those steps were optional for sign-in. The
onboarding screen now states that Profile and the follow list are optional and
labels their skip actions explicitly, while retaining retryable discovery and
reviewed metadata editing. The explicit skip is presented as the primary
action, so missing optional metadata does not visually block forward progress.
This is a presentation correction; it does not change MarmotApp's required
relay, device, or encryption-key steps. The local Dev automation gate remains
open pending explicit re-enablement.

**Search icon fidelity (2026-12-03):** replaced the nonstandard Unicode search
glyph on chat home and Settings with the same decorative stroke magnifier used
by the mobile reference. Both controls keep their accessible button labels and
unboxed surface treatment.

**Settings profile switching (2026-12-03):** the mobile-derived Switch Profile
row previously clicked the hidden Connect account action, which immediately
returned for an active connection and did nothing. It now opens NCC Browser's
native identity settings so the user can select an existing browser identity;
the sidebar's signer watcher reconnects when the panel regains focus. The host
bridge accepts calls only from this extension's normal-window side panel. Focused
tests cover the browser action and reject content-script, private-window, and
non-side-panel callers; a preload test confirms the extension shim forwards the
action to the host bridge. The desktop build and companion suite pass. Verify
the handoff in the isolated Dev UI before closing the remaining live visual gate.

**Switch-profile live check attempt (2026-12-03):** relaunched the Dev build
with the isolated throwaway-agent profile, but the process exited before its
side panel was available; the automation service reported no open panel. No
identity was changed and the profile-switch UI handoff remains unverified.

**Dark home and Settings surface contrast (2026-12-03):** the supplied mobile
screens use a `#171717` canvas, black settings/chat surfaces, and a raised
`#262626` selection/compose surface. The sidebar's explicit Dark and
system-dark palettes now use those same roles; AMOLED remains pure black. A
theme regression test locks the three palettes. The full companion suite and
root desktop build pass with the updated CSS. Fresh Dev screenshot comparison
remains open with the other live sidebar checks.

**Quiet account onboarding and relay defaults (2026-12-03):** account
connection now presents one generic progress state while MarmotApp handles
setup. Profile and follow-list discovery are opportunistic and automatically
skipped when no usable event is available; profile discovery remains retryable
after connection. The resolver verifies the account's kind-10002 messaging
relay list and kind-10050 inbox list when available, preserving read/write
roles. Each missing messaging role independently uses the default White Noise
relays, and a missing or unusable inbox list uses those defaults as well. Saved
extension relays remain query sources but do not substitute for
account-published preferences. The selected
lists are passed separately into MarmotApp onboarding. Step details, repair
proposals, and setup actions remain hidden while connecting. An interrupted
pending setup is resumed on startup with the same progress-only UI. Focused
tests cover relay event verification/fallback, automatic optional skips and relay setup,
and progress-only rendering; the companion suite and root `npm run build`
pass. An isolated disposable Dev run against a profile with no published
kind-0/kind-3 completed optional skips, messaging/inbox relay setup, device
setup, and KeyPackage setup, and showed only the generic progress line while
pending. Fresh Dev screenshot verification of the final package and a restart
of that exact profile remain to be repeated because the automation endpoint
from that run is no longer available. The two-distinct-account invitation and
fanout gate remains open as recorded above.

**Retry missing Inbox declaration after sign-in (2026-12-03):** if MarmotApp
cannot republish the default kind-10050 Inbox declaration after onboarding,
sign-in still completes, but the sidebar no longer claims the invitation inbox
is ready. It shows one generic syncing message and retries the declaration in
the background with capped backoff; disconnecting or switching accounts
cancels the retry. Account settings retains its explicit republish action.
Session regressions distinguish successful and failed publication without
making Inbox relay trouble a profile-login requirement. Full companion tests
and the root desktop build pass. The live retry and Welcome-receipt gates remain
open.

**One-sided NIP-65 relay roles (2026-12-03):** onboarding now preserves an
account's explicit read-only or write-only messaging relay selection. If the
kind-10002 event omits one role, only that role uses the White Noise defaults;
unknown role markers are ignored and do not count as a known account relay
preference. Declared relays are not incorrectly promoted into a missing role. The
shared runtime relay set retains up to eight relays for each role, including
fallback relays. Focused relay-resolution tests cover both one-sided cases and
unknown markers and the combined role limit. Live Dev relay verification
remains open.

**Inconclusive relay recovery on resume (2026-12-03):** the isolated Dev profile
reproduced an existing recipient checkpoint with an inconclusive kind-10002
lookup: the selected White Noise EU/US relays answered, while
`relay.damus.io` failed. MarmotApp retained a repair proposal and did not expose
`EditDiscoveryRelays` until that unpublished proposal was canceled. The
extension now cancels the stale proposal, retries with the verified reachable
discovery source set, and only chooses this retry when lookup findings are
incomplete. If discovery confirms the relay list is missing, it then proposes
the configured/default White Noise messaging relays and lets the existing
non-inconclusive approval path publish them. Regression tests cover both the
incomplete and confirmed-missing branches. On the real Dev build, the
recipient advanced from `DiscoveryIncomplete` to ready: Profile/Follows were
Skipped, and Relays, InboxRelays, SingleDevice, and KeyPackage Passed. The
panel showed the account connected with no onboarding details. The companion
suite and package rebuild pass; the live two-account invitation/fanout gate is
still open.

**Live two-account invitation gate remains open (2026-12-03):** on the
disposable desktop Dev profile, a sender invited the second account to both an
existing and a freshly created group. MarmotApp recorded each Welcome as
`relay_accepted` on one relay, but the recipient account still had no chats or
pending invitations. Its inbox check reported one recent addressed encrypted
message, without a pending invitation. The recipient's published kind-10050
list contained `relay.eu.whitenoise.chat`; the sender's delivery record showed
one accepted relay, while a public kind-1059 query found the matching delivery
event on `relay.us.whitenoise.chat` and not EU. Follow-up exact-ID reads on
both White Noise relays found both Welcome IDs on both EU and US; each event is
kind 1059 and has the recipient's `p` tag. This supersedes the earlier relay
location observation: the EU absence was specific to the `#p` query, not proof
that EU lacked the events. For the fresh group, the matching event's timestamp
also predated the delivery record by nearly a day. This is insufficient
evidence to claim the invitation reached or was processed by the recipient.
Investigate the query/index discrepancy and the actual inbox subscription,
then repeat acceptance, membership, and message-fanout checks. Do not treat
relay acknowledgement or an inbox diagnostic count as a successful invite.

**Final sidebar screenshot review completed at 380px (2026-12-03):** the
supplied mobile Settings and chat-home references drove the dark canvas/surface
colors, filled grouped Settings rows, unboxed search/profile controls, chat
tabs/rows, and floating compose treatment. The rebuilt unpacked extension was
inspected live at the supported narrow sidebar width: Settings matched the
supplied reference, Groups showed flat rows and readable system previews, and
empty Chats had no white pill action. A populated direct conversation was
unavailable in the disposable account, so that screenshot remains unverified.

**Narrow-sidebar chat-row parity (2026-12-03):** the live 380px Dev screenshot
showed that the shared mobile chat-row component was still wrapped in a black
rounded surface, and a Marmot group-system event appeared as raw JSON in the
preview. The swipe wrapper now preserves the flat row with a separator, and
both Rust-account and compatibility projections display a recognized system
event's text (for example, “Member added”) rather than its wire envelope. The
empty Chats state no longer uses a high-contrast filled white action; its
optional invitation action is text-only. Focused projection and style tests and
the full companion suite pass. After restarting Dev with the rebuilt unpacked
extension, the populated Groups screen showed flat rows and human-readable
previews. The Settings screenshot showed the filled grouped hierarchy matching
the supplied mobile reference. Settings, the populated Groups view, and the
empty Chats view were inspected live at 380px; this disposable profile has no
direct conversation for a populated Chats screenshot.
The focused projection/style tests, full companion suite, and root
`npm run build` pass; the root build includes the packaged extension, five
WASM codec checks, MarmotApp sidecar, typechecks, and production desktop bundle.

**Relay query discrepancy remains under investigation (2026-12-03):** the
recipient's kind-10002 list names EU and US, and kind-10050 names EU. The
sender's persisted directory cache agrees. The original `#p` query found the
Welcome events on US but not EU; a later exact-ID query retrieved both kind
1059 Welcome events from both relays, with the recipient's `p` tag. This points
to a relay query/index discrepancy or query-shape issue, rather than missing
EU storage. MarmotApp recorded each Welcome as accepted on one relay, while
the recipient still showed no chats or pending invitations. Receipt and
processing remain unproven. The NIP-59 gift-wrap timestamp is randomized, so
its age relative to the delivery record alone does not establish stale reuse.
Repeat controlled `#p` and exact-ID queries, inspect the recipient inbox
subscription, then verify acceptance, membership, and message fanout.

**Fresh two-account Welcome retry (2026-12-03):** the isolated Dev profile
contains two distinct local identities. The sender's Nostr, MarmotApp account,
and Marmot identity IDs match `5983525a…`; the recipient's three IDs match
`c5492ac…`. From the sender, created `Codex onboarding retry 2026-12-03` and
submitted an invite to the recipient through the panel. MarmotApp reported one
member across one device and showed delivery pending. On the recipient, the
inbox check returned three recent addressed encrypted messages, up from two
before the retry, on its declared EU Inbox relay; MarmotApp still reported zero
encrypted conversations and no pending invitation. Public `#p` and exact-ID
queries on EU and US then both returned the same three Welcome IDs, including
the new `6be71bce…`. Its randomized timestamp was older than the diagnostic's
previous newest timestamp, so the displayed newest time did not advance.
Thus the new Welcome is stored on the declared recipient inbox relay, while the
account runtime does not expose it as an invitation. Receipt, decryption,
MarmotApp ingestion, acceptance, and chat fanout remain unverified. Continue
from the new event through the host-unseal and `ingest_unsealed` path; do not
infer receipt or joining from the relay query/count or sender delivery status.

**Compatibility Welcome decode fix and remaining Rust receive gate
(2026-12-03):** the recipient worker was confirmed running. Using the recipient's
own account signer, the fresh kind-1059 event decrypted to a valid kind-13 seal
and kind-444 rumor with two `e` tags and three `relays` tags; the encrypted
Welcome payload was not inspected. Despite this, MarmotApp still exposed no
pending invitation. Separately, review found two undefined references in the
legacy WASM compatibility Welcome decoder (`recoveryBytes` and `relayTags`).
They are fixed by a small tested decoder helper that uses the already validated
rumor relay metadata. This repairs only the legacy compatibility path; it does
not fix the active MarmotApp/Rust account receive path or close the live
two-account gate. The focused regression and full companion suite pass, and
the root `npm run build` passed with the packaged extension, WASM codec checks,
MarmotApp sidecar, typechecks, and desktop bundle. Continue tracing the Rust
account inbox receive/ingestion path before claiming invitation receipt.

**Rust account inbox boundary audit (2026-12-03):** the pinned MarmotApp
dependency activates a `kind:1059`/`#p:<account>` subscription for the account's
Inbox endpoints, widened by the NIP-59 two-day timestamp randomization window.
Its account worker claims adapter deliveries through
`receive_next_delivery()`, processes them via `ingest_received_delivery()`,
then projects the result to runtime events. The current NCC sidecar exposes
only coarse MarmotApp runtime events; it does not expose a per-event inbox
claim/ingest result. MDK has useful aggregate account-subscription EOSE/input
snapshots on its private account adapter, but its public MarmotApp runtime
does not expose that adapter or those snapshots. Relay-health checks report
relay liveness and query reachability, not whether this worker received a
specific gift wrap. The Dev profile was restarted on 2026-12-03 in its existing
isolated `/tmp` directory; the recipient account still reports zero encrypted
conversations and its existing invite inbox is empty. No new invite was sent
during this inspection. Next live work must correlate a fresh unique Welcome
with the Rust receive/ingest boundary, using an upstream-safe diagnostic or
targeted MarmotApp test; do not infer worker receipt from exact-ID retrieval,
successful host-side decryption, or aggregate relay health.

**Additional fresh Welcome retry (2026-12-03):** a newly created group,
`Codex Rust receive trace 2026-12-03`, was used for another two-account invite
on the isolated Dev profile. The sender reported submission to MarmotApp for
one member across one device. The recipient's Inbox relay diagnostic count
increased from three to four addressed encrypted messages, while MarmotApp
still showed no pending invitation and zero encrypted conversations. A
payload-free public query returned four kind-1059 events addressed to the
recipient from both White Noise relays. The Dev browser exited before the
candidate newest event could be correlated to its decrypted outer seal/rumor
metadata or to the MarmotApp worker. This strengthens the repro that relay
queries can see an additional addressed event while the UI remains empty; it
does not establish that this event is the just-submitted Welcome or that Rust
received, unsealed, or ingested it. Keep the Rust receive/ingest boundary as a
release gate and add targeted instrumentation or a MarmotApp-level regression
test that records event ID and stage without logging ciphertext or Welcome
plaintext.

**Separate-profile group and message check (2026-12-03):** the earlier
two-account runs used two identities inside one browser process. That is not a
valid independent-device receive check because the NCC signer bridge only
services a Marmot operation for the currently active browser identity. The
test was repeated with cloned disposable data in two independent Dev browser
profiles and one active identity per process. The sender created
`Codex separate-profile invite 2026-12-03` and invited the recipient. The
recipient saw the new invitation, accepted it, and both profiles projected the
same two-member group with the expected admin/member roles and EU/US group
relays. A sender-to-recipient text message appeared in the recipient chat.
The recipient then sent a reply and saw “Message sent,” but the sender UI did
not show that reply and no corresponding sender-side message-received event
was observed before the Dev profiles were restarted. Thus independent-profile
Welcome receipt, acceptance, roster projection, and one-way fanout passed; the
reverse fanout remains open. The Rust timelines were not captured after the
restart, so it is not yet known whether the missing reply was absent from the
sender's Rust timeline or only from the rendered UI. Repeat with timeline
snapshots on both sides and trace the recipient's send result through relay
publication and sender inbox ingestion before closing the multi-device/account
release gate. This independent-process test supersedes earlier same-process
claims about two-account delivery, but does not supersede the separate-device
Android/NCC identity gate.

**Separate-profile reverse fanout recheck (2026-12-03):** after restarting the
same two isolated profiles, the group appeared in the Groups view rather than
the default Chats view. Opening it on both sides showed both
`Codex separate-profile fanout check 2026-12-03` and
`Codex reverse fanout check 2026-12-03`, in the same order and with matching
timestamps. The sender's earlier apparent missing reply was a view-selection
observation, not a delivery failure. Bidirectional text fanout is verified for
this separate-profile group. This closes that test's message-fanout gap. The
Android/NCC same-account identity and selected-history gate had already passed
in §8; it remains distinct from this two-account fanout test.
The persisted MarmotApp onboarding snapshots in both profiles also report
Profile and Follows as Skipped, Relays, InboxRelays, SingleDevice, and
KeyPackage as Passed, and `ready: true`; both browser panels report the account
connected. This confirms onboarding can reach a connected state without those
metadata steps for these disposable accounts. The original first-run account
run and restart follow below.

**Fresh npub-only onboarding and restart (2026-12-03):** resumed the isolated
first-run profile whose active account snapshot had Profile `NeedsInput` and
Follows pending. MarmotApp completed setup automatically without a profile or
follow event: persisted state now reports Profile/Follows `Skipped`,
Relays/InboxRelays/SingleDevice/KeyPackage `Passed`, and `ready: true`. The
sidebar displayed only “Setting up your secure account…” during setup, then
showed the connected chat home. Restarting that exact Dev profile restored the
ready onboarding state and connected chat home again. The focused account
session suite passes 76 tests, including a regression asserting automatic
ContinueWithout for both absent optional steps. The full companion `npm test`
suite passes as well. First-run without metadata is verified; populated
follow-list import remains open.

**Group relay update API gap (2026-12-03):** the two-account Dev group was
opened as its admin and its shared relays were temporarily changed in the
unsaved editor to prepare an outage/convergence check. Saving failed with
`invalid app component: component id 0x8004 is protocol space; applications
allocate at or above 0xf000`. The NCC sidecar's `update_group_relays` passes
the protocol-owned `NOSTR_ROUTING_COMPONENT_ID` to MarmotApp's
`update_app_component`, which intentionally accepts only application-owned
component IDs. The pinned MDK and its current upstream tip expose no dedicated
public MarmotApp protocol-routing mutation. The unsaved edit was discarded and
the group still reports its original EU/US relay set. Do not map routing data
to an app-owned ID: that would not update the protocol routing component.
Live relay outage/reconnect and publication-convergence verification remains
open until a supported MarmotApp routing-update API is available.

**Mobile icon parity pass (2026-12-03):** the Settings hub's text-glyph
substitutes have been replaced with consistent stroke-based SVG icons for the
profile row, settings categories, chevrons, and back action. The floating
compose control and its new-chat menu use the same outline treatment. This
keeps the mobile screenshot's list hierarchy and flat chat-home surfaces while
removing a visible source of visual drift. Focused Settings/chat-home tests and
the full companion `npm test` suite pass. The mobile-derived destination
coverage listed above remains open.

**Optional metadata onboarding behavior (2026-12-03):** inspection of the
pinned MarmotApp onboarding implementation confirms that it queries the
account's kind-0 profile and kind-3 follow list on configured discovery
relays, validates available events, and allows absent optional records to be
skipped. The sidebar displays only its generic setup progress and automatically
chooses `ContinueWithout` when either optional step has no usable record. It
does not ask the user to enter profile details to sign in. This matches the
requested onboarding behavior. The current Dev evidence verifies the no-record
case; a fresh account with valid kind-0 and kind-3 records still needs live
verification to prove both records pass through MarmotApp.

**Optional metadata retry after sign-in (2026-12-03):** MarmotApp retains a
revision-checked Retry action on skipped optional Profile/Follows steps, but the
sidebar hid all setup actions once `ready` became true. Added one
`Refresh profile and follow info` action under Account settings. It retries
only skipped optional records; if they remain absent or unusable it continues
without them and returns to ready, keeping setup complexity out of sign-in.
Focused session and progress tests cover populated metadata, missing records,
retryable discovery failure, and re-skip paths; a fresh Dev visual check remains
open.

**Progress-only onboarding and flat settings surfaces (2026-12-03):** the
sidebar status now collapses internal account, relay, and chat-loading stages
into one `Connecting…` progress label. Account NIP-65 messaging relays and
NIP-17 inbox relays continue to be used when found; missing declarations fall
back to White Noise defaults for both operations. Settings subpage controls now
use the mobile dark theme's grouped flat surfaces rather than bordered cards.
This is a local implementation update; live Dev visual review remains open.

**Relay fallback correction (2026-12-03):** extension-configured relays remain
available as lookup sources for the active account's signed relay declarations,
but no longer masquerade as the account's preferred routes when declarations
are absent or relay discovery is unavailable. In those cases both messaging
and Inbox use the White Noise EU/US defaults. Regression coverage verifies the
custom-settings/no-declaration and discovery-error cases; the complete
companion suite and companion package build pass. Live Dev relay onboarding
verification remains open.

**Single onboarding progress indicator (2026-12-03):** the Account screen
previously showed the generic onboarding spinner in both its device summary
and the onboarding status region. The device summary now yields to the single
accessible progress region while MarmotApp setup is pending, and still shows
the generic connection spinner before the first setup snapshot arrives. Focused
Account component coverage and the full companion suite pass; visual review in
the isolated Dev build remains open.

**Retryable onboarding failure copy (2026-12-03):** when the account signer is
available but MarmotApp setup fails, the sidebar now gives a generic retry step
instead of showing internal Rust onboarding stage/error names. The diagnostic
detail remains in the local console log for debugging. A component-level
regression checks generic onboarding copy and preserves signer-connection
errors. Focused account tests, the full companion suite, and companion package
build pass; live Dev failure-state review remains open.

**Settings hub density follow-up (2026-12-03):** moved the extension-only
`Chat swipe actions` and `Chat recovery` destinations from beneath the Settings
hub into the Chats settings destination. The hub now contains only the mobile
profile and category rows visible in the supplied screenshot, without the
experimental engine card or extra bounded controls. Focused component tests
cover the new location and confirm those extension-specific controls are not
rendered on the hub. The companion suite and Dev package build pass. A fresh
Dev launch with `NCC_AUTOMATION=1` created a local MCP endpoint but registered
zero Agent Control agents, and no NCC Browser window appeared in the desktop
surface inventory. The run was stopped without claiming a live screenshot
check. A later browser-automation attempt was explicitly denied; do not retry
or seek alternate access. The Dev visual review remains open and needs an
authorized session.

**Hide unsupported Rust group-relay editing (2026-12-03):** the live two-account
relay update exposed that MarmotApp's generic `update_app_component` rejects the
protocol-owned Nostr routing component. Until MarmotApp provides a supported
routing mutation, Rust-backed group settings now hide that editor so a failed
relay write cannot block supported profile, photo, or retention updates. The
legacy compatibility editor remains available. Focused group-settings tests
pass; a Rust-backed live save and the broader Dev UI review remain open.

**Invalid Inbox declaration fallback coverage (2026-12-03):** account relay
resolution now has a focused regression for a correctly signed kind-10050 event
whose relay URL contains credentials. The unusable declaration is ignored and
Inbox setup uses the White Noise defaults, even when extension-specific relays
are configured. All nine focused account-onboarding relay tests pass; live relay
onboarding verification remains open.

**Offline account-relay lookup fallback (2026-12-03):** added a regression for
all per-relay kind-10002/kind-10050 requests timing out after relay discovery
sources are available. Onboarding still receives White Noise messaging and
Inbox defaults and records both account declarations as unknown. All ten
focused relay-resolution tests pass; live relay onboarding remains open.

**Progress-only connection status regression (2026-12-03):** moved the
onboarding-stage label collapse into a tested UI helper. Every current browser,
relay, MarmotApp, and chat-loading stage renders as `Connecting…`; explicit
connection failure and completed-session labels remain visible. Focused status
tests, the full companion suite, and companion build pass. Live Dev presentation
review remains open.

**Clean Dev chat-home visual check (2026-12-03):** after the browser granted
`browser://development` access, opened the source-installed companion in the
fresh 380×932 sidebar. The screenshot shows the profile/search strip,
Chats/Archived/Groups tabs, flat empty state, and floating compose action; the
renderer console is empty. This verifies only the disconnected chat-home state.
Account connection is not yet verified: the clean browser profile first lacked
a local signer, then a disposable identity was created, and a subsequent
connect attempt returned `The user denied the NIP-07 request`. Do not retry the
signer request automatically; continue after a fresh signer approval. Settings
and populated-chat visual checks remain open.

**Single-announcement onboarding progress (2026-12-03):** the Account screen
still exposes one generic progress message while MarmotApp performs its
multi-step work. Marked that live region atomic and disabled announcements on
the hidden action region so fine-grained internal updates do not create a noisy
screen-reader experience. The focused onboarding status test and full
companion suite pass; live Dev accessibility review remains open.

**Connection status during page refresh (2026-12-03):** `connect()` refreshes
the page while its connection-attempt flag is already set. That refresh used to
overwrite the generic setup status with “Not connected” (or the previous relay
session status). The page now preserves one “Setting up your secure account…”
label until setup completes or fails. This keeps relay discovery and Rust
onboarding stages out of the user-facing sign-in flow.

**Clear stale failure copy on retry (2026-12-03):** the clean Dev identity
setup exercise first attempted Connect without a configured signer, then
generated a local test identity and retried. The previous signer error remained
visible next to the new setup progress until connection finished. A retry now
clears the prior message as it starts, so an old failure cannot contradict the
current progress. The Dev package build and companion suite pass; live retry
confirmation remains open because the subsequent NIP-07 request was denied.

**Stale chat-list refresh fencing (2026-12-03):** account switching during a
Rust-backed `loadGroups()` refresh could let a late account overview overwrite
the shared device state before the final session check discarded its chat rows.
The refresh now checks its originating session after each account-bound async
read, avoids registering compatibility watchers for stale results, and publishes
shared folder-match state only after the final check. `node --check panel.js`,
the full companion suite, and companion build pass. Live rapid-switch verification
in the Dev sidebar remains open.

**Fail-closed chat-action IPC booleans (2026-12-03):** the sidecar dispatcher
previously treated missing or non-boolean `enabled` values as `false`, which
could silently clear pin, mute, or archive state for a malformed request. It
now requires an actual boolean for `mark_unread`, `pin`, `mute`, and `archive`
before calling MarmotApp. Dispatcher tests cover true, false, missing, string,
and null values. All 20 library tests and 4 dispatcher tests pass, and Rust
formatting is clean.

**Fail-closed timeline and poll pagination IPC (2026-12-03):** malformed
optional `before`, `before_message_id`, `attachment_type`, poll cursor, or
`limit` fields previously disappeared during JSON decoding, potentially changing
an older-page or filtered query into a latest-page or unfiltered query. The
sidecar now rejects wrong types, treats only missing/null optional fields as
absent, requires poll cursor fields as a pair, and clamps valid limits to the
supported 1–200 range. Dispatcher tests cover valid, absent, oversized, and
malformed values. All 20 library tests and 5 dispatcher tests pass; rustfmt is
clean. The desktop package rebuild follows.

**Strict device-link and message IPC inputs (2026-12-03):** device linking now
requires explicit booleans for chat sharing and history transfer; malformed
partial device-setting booleans are rejected. Targeted read IDs, reply IDs,
message tags, media captions/tags, and optional media dimension/hash strings
also reject wrong types rather than silently broadening or altering the action.
Optional group description, retention, and image metadata preserve defaults only
when absent or null. All 20 library tests and 6 dispatcher tests pass; rustfmt
is clean. The desktop package rebuild follows.

**Explicit group-image media type IPC (2026-12-03):** missing or non-string
`media_type` values no longer collapse to an empty string, which is reserved for
the explicit photo-clear action. Both group creation with an image and image
updates now require a string; the clear sentinel remains supported. A native
regression covers valid, empty, missing, and wrong-type values. All 20 library
and 7 dispatcher tests pass, and rustfmt is clean. Desktop rebuild follows.

**Strict onboarding recovery-epoch IPC (2026-12-03):** onboarding completion
and action requests now reject a non-string `recovery_epoch` instead of silently
treating it as absent. Missing and null values remain optional. The shared
dispatcher regression covers absent, null, string, and wrong-type inputs.

**Account-relay metadata discovery regression (2026-12-03):** account-selected
messaging relays are queried for kind-0 profile and kind-3 follow records even
when they are not configured as NCC read relays. Updated stale expectations to
include responsive account relays alongside responsive configured read relays,
and added direct coverage for an unconfigured account relay. The discovery test
is now part of the companion `npm test` pretest chain. Six discovery-relay,
ten account-onboarding-relay, and 79 Marmot account-session tests pass.

**Account profile presentation relay regression (2026-12-03):** after
connection, the shared profile cache fetches the account's kind-0 metadata from
the relays selected during onboarding and passes the result to the sidebar
profile renderer. Added focused coverage for that relay and render handoff; all
12 profile-cache tests pass.

**Pinned MarmotApp populated-metadata verification (2026-12-03):** against the
exact `marmot-app` revision pinned by `ncc-marmot`
(`1b5dbc47111a046752daa1cfa20da724768af63b`), reran its full onboarding
regression that seeds signed kind-0, kind-3, kind-10002, and kind-10050 events.
In a temporary source clone, added
assertions that Profile and Follows are both `Passed` immediately after
onboarding discovery; the test then completed relay repair and reached ready.
The targeted test passed with clang, reduced debug info, and a 32 MiB thread
stack. This directly verifies populated metadata discovery in the Rust library,
separate from the NCC adapter test and the earlier live Dev onboarding checks.

**Next-minor gate reconciliation (2026-12-03):** the release checklist above
predates evidence recorded later in this plan. First-run npub-only onboarding
and restart passed in the isolated desktop Dev profile; the pinned Rust test
now asserts populated kind-0 and kind-3 discovery as Passed; two independent
desktop profiles completed Welcome acceptance, matching membership, and
bidirectional text fanout; two recipients accepted the same batch invite and
received a message; and one recipient downloaded all four supported attachment
types intact. Treat those onboarding, distinct-account, one batch-invite, and
basic media-transfer flows as passed for those runs. The next-minor release is
still not ready: another fresh Welcome run produced addressed kind-1059 events
that the recipient UI did not expose, sender Retry Welcome failed with a stale
outbound record, live relay outage/reconnect and per-relay publication
convergence lack a supported MarmotApp protocol-routing update API, live
multi-voter poll pagination has not been exercised, and populated direct-chat
visual review remains open.
In a new clean account run, the recipient's Inbox check returned no matching
gift wraps and the invitation remained queued until the default Inbox relay
declaration was manually republished; then the invitation appeared. The
follow-up below fixes first-run publication for npub-only accounts. The
sender's Retry Welcome action also failed with
`stored message is not an outbound sent record`, and live invitation delivery
still needs verification before treating the default Inbox Welcome path as
reliable. The live media test used small
representative fixtures; size limits and every media preview edge still rely
on the separate automated coverage.
The earlier automation denial was later reauthorized by the user. A fresh
isolated Dev launch was attempted with that authorization, but the available
CUA service could not access a display and the temporary profile had no
registered automation agent; see **Clean Dev UI recheck after automation
reauthorization** below. Browser-development access is authorized, so continue
the live checks when the Dev session exposes a usable display and registered
agent. Root build, packaged companion, and full companion tests are green on
the current branch.

**Fail closed on unsupported Rust group-relay edits (2026-12-03):** the
session facade now rejects Rust-backed shared relay changes before invoking
MarmotApp. A settings save containing such a relay edit fails before photo,
profile, or retention writes begin, avoiding partial settings updates from a
stale or direct caller. The compatibility group relay operation remains
available. The 79-test account-session suite, full companion suite, and
companion production/WASM package build pass. This preserves the relay-update
API gap as an explicit release gate instead of surfacing a predictable runtime
component-ID error.

**Rust media-upload IPC validation (2026-12-03):** extracted the native
sidecar's media attachment parser from request dispatch and added direct
coverage for image, video, audio, and generic-file metadata, optional dimension
and thumbhash fields, malformed/missing strings, invalid base64, 1–10 item
bounds, and encoded/plaintext aggregate limits. The implementation retains the
25 MB companion policy before handing attachment bytes to MarmotApp. All 20
`ncc-marmot` library and 9 dispatcher tests pass; `rustfmt --check` passes for
the edited dispatcher, and the optimized Linux sidecar builds and stages.
This verifies IPC input handling, not live Blossom send/download for each
media type; those Dev conversation flows remain open.

**Poll voter page contract validation (2026-12-03):** the sidebar now checks
the pinned Rust page invariants before accepting voter rows: no response may
exceed the requested 100-item limit, claim another page after an empty page,
repeat a voter within one page, or move backward/repeat the exclusive
`(voted_at, voter)` cursor. Contract violations use the existing retryable
error path and preserve loaded rows. The focused poll-voter suite passes all
11 tests, the full companion suite passes, and the companion production build
passes. Live multi-voter pagination in the Rust-backed Dev UI remains open.

**Pinned Rust poll-pagination contract cross-check (2026-12-03):** inspected
the exact pinned `storage-sqlite` test
`poll_votes_page_by_vote_time_then_voter_with_an_exclusive_cursor`. It seeds
five distinct voters, includes equal timestamps, walks three exclusive pages,
and asserts stable `(voted_at, voter)` order plus rejection below/above the
1–100 limit. The current sidebar requests 100 and validates strictly advancing
cursor pages; its focused suite covers response bounds, duplicates, retries,
timeouts, and stale-session fencing. This confirms the underlying storage
contract and the UI adapter contract separately. It still does not prove the
Rust runtime bridge, a populated relay-backed multi-voter conversation, or the
rendered Dev pagination flow; keep that live gate open. Direct execution of
this pinned storage test previously failed at link time because SQLite's TLS
relocations exceed the available linker model, as recorded in the earlier
source audit.

**Poll voter page-size contract (2026-12-03):** the pinned MarmotApp storage
implementation accepts poll-voter pages only from 1 through 100, matching the
sidebar's requested page size. The NCC dispatcher had accepted up to 200 and
could pass an invalid size to storage for direct callers. Its poll-specific
bound and the Rust host's defensive clamp now both use 100; other timeline
pagination retains its separate 200 maximum. All 20 `ncc-marmot` library tests
and 7 dispatcher tests pass, the edited dispatcher passes `rustfmt --check`,
and the optimized Linux MarmotApp sidecar builds and stages successfully. This
closes the IPC/storage limit mismatch; live multi-voter pagination remains open.

**Zeroize rejected media downloads (2026-12-03):** the native `download_media`
IPC path already zeroized plaintext after base64 encoding, but returned early
for an oversized download before clearing its buffer. It now clears bytes on
both the encoded and over-limit paths. A regression observes the source buffer
after each result. All 20 `ncc-marmot` library tests and 10 dispatcher tests
pass; the edited dispatcher passes `rustfmt --check`, and the optimized Linux
sidecar builds and stages. Live attachment transfers remain open.

**Zeroize rejected group-image uploads (2026-12-03):** the native group-image
IPC now shares a bounded decoder and clears decoded bytes when the decoded
image is oversized or later create-image metadata validation fails. A focused
regression verifies the reject path clears its buffer. All 20 `ncc-marmot`
library tests and 11 dispatcher tests pass, the dispatcher passes
`rustfmt --check`, and the optimized Linux sidecar builds and stages. The
pinned MarmotApp image APIs consume ordinary `Vec<u8>` values without a
zeroization contract, so cleanup after ownership crosses into MarmotApp remains
an upstream API limitation; live group-image transfers remain open.

**Retry configured Inbox relay connections (2026-12-03):** exposed the pinned
MarmotApp `reconnect_relay` API through the native sidecar and account session.
The account settings screen offers a retry only after a health check reports an
Inbox relay `Offline`; the retry rechecks current state, targets only those
configured Inbox URLs (the Rust API rejects arbitrary relay targets), reports
connection outcomes, and asks for a fresh health check. The facade regression
confirms account binding and rejects an empty relay. All 20 `ncc-marmot`
library tests and 11 dispatcher tests pass; all 80 MarmotApp session tests
pass; `rustfmt --check` passes for the dispatcher; the optimized sidecar and
full NCC Browser build pass. The full Vitest suite passes 1,156 tests across
122 files (6 tests and 5 files skipped). Live outage/recovery and publication
convergence still require the unavailable Dev automation review.

**Welcome inbox filter audit (2026-12-03):** traced the pinned transport
adapter's `AccountInbox` subscription after the two-account Dev run found
kind-1059 Welcomes on relays but no pending recipient chat. The adapter builds
`Filter::new().kind(Kind::GiftWrap).pubkey(account_pubkey)`; the pinned Nostr
`Filter::pubkey()` implementation adds the `#p` recipient tag, and the
`account_inbox_subscription_plan_uses_giftwrap_p_tag` regression asserts the
serialized filter contains `kinds: [1059]` and `#p: [recipient]`. This rules
out an author-versus-recipient filter error in the pinned Rust adapter. It does
not prove a relay delivered the event into the live account subscription or
that MarmotApp accepted it; isolate subscription timing/cursor, relay response,
and receive processing after Dev access is restored. No filter workaround was
added, and Welcome acceptance remains an open release gate.

**Zeroize rejected media upload batches (2026-12-03):** the native upload
parser now clears every previously decoded attachment if any later item fails
validation, base64 decoding, or aggregate-limit checks. It also clears the
current decoded buffer when that buffer crosses the plaintext aggregate limit.
Regression tests observe both previously accepted buffers and the current
over-limit buffer after rejection. All 20 `ncc-marmot` library tests and 13
dispatcher tests pass; the dispatcher passes `rustfmt --check`, and the
optimized Linux sidecar builds and stages. This covers adapter-owned rejects;
live Rust-backed video, audio, and generic-file send/download still need Dev
conversation verification.

**Pinned poll-pagination source audit (2026-12-03):** the exact MarmotApp
revision contains `storage-sqlite` test
`poll_votes_page_by_vote_time_then_voter_with_an_exclusive_cursor`, which
builds five voter rows and checks three ordered pages with a two-row limit;
the same test checks rejection outside the 1–100 bound. Attempted to run that
test from the pinned checkout, but both LLD and GNU `ld` fail linking the
SQLite test binary because `sqlite3.c`'s `xoshiro_s` TLS relocations exceed
`R_X86_64_DTPOFF32`. The test therefore has source coverage but no verified
execution result in this environment. It does not prove the sidebar's live
Rust-backed voter paging/rendering; that Dev gate remains open.

**Settings subview surface parity (2026-12-03):** the account and chat settings
subpages now use the same open canvas and filled grouped surfaces as the mobile
Settings screen. Nested outlined cards and button-shaped account actions are
replaced with quiet dividers and full-width rows, while text-entry controls
retain visible boundaries. The change is limited to `#settingsView`; focused
settings search, navigation, and chat-settings tests pass, and `git diff
--check` is clean. Confirm the result in the next authorized 380 px Dev visual
pass; Dev automation remains unavailable.

**Root build verification after settings subview styling (2026-12-03):** the
workspace build passed through NCC Search, site publisher, companion packaging,
WASM codec checks, MarmotApp sidecar staging, TypeScript checks, Electron
bundles, and packaged-module validation. The default sandbox first denied the
build script's vendored Git revision subprocess (`spawnSync git EPERM`); the
same build passed with the already-authorized workspace permissions. Generated
companion chunk hashes were restored after verification because this CSS-only
change does not alter the shipped JavaScript bundle.

**Plain-language optional metadata retry (2026-12-03):** the retryable lookup
for a profile or follow list that was unavailable during login remains in
Account settings, but is labeled “Refresh account details”; completion uses
the same plain wording. The connection flow itself continues to show only one
secure-account progress indication and does not require this optional data.
The focused onboarding editor and progress suites pass.

**Bounded account relay discovery (2026-12-03):** NIP-65/NIP-17 onboarding
lookups and kind-0/kind-3 discovery now time out each relay request after six
seconds. A stalled request can no longer hold first-run login indefinitely;
answered relays still contribute their metadata, and missing or unavailable
records keep the White Noise messaging and Inbox defaults. Focused onboarding
and discovery suites pass, including never-resolving directory and relay
requests plus partial success with one stalled discovery relay. The full root
build passes, including companion packaging, WASM codec checks, MarmotApp
sidecar staging, typechecks, Electron bundles, and packaged-module validation.

**Full companion regression after bounded relay discovery (2026-12-03):**
`npm test` completed with exit code 0 after the timeout helper landed. The
prescribed onboarding-operation, latest-request-fence, account-relay, and
account-discovery pretests ran before the complete companion suite. This is
local regression evidence only; supported Dev automation remains unavailable
for live onboarding and relay convergence review.

**Fail-closed invite outcome projection (2026-12-03):** member rows and the
batch summary now require MarmotApp to return a group update operation before
reporting any selected devices. A response with selected member statuses but
`operation: null` is shown as not submitted, with zero selected members and
devices. The 14-case invite outcome suite and full companion `npm test` pass;
the full root build also passes through companion/WASM packaging, sidecar,
typechecks, Electron bundles, and packaged-module validation.

**Pre-decode media filename validation (2026-12-03):** the native media-upload
adapter now mirrors MarmotApp's pinned 1–255 UTF-8 byte and no-NUL filename
rule before decoding attachment base64. Invalid metadata therefore cannot
cause plaintext allocation and handoff before the Rust library rejects it. A
regression combines an invalid filename with malformed base64 to assert the
filename check runs first and previously decoded batch bytes are zeroized. All
20 library and 14 dispatcher tests pass; the edited dispatcher passes its
`rustfmt --check`, and the optimized MarmotApp sidecar builds and stages. The
workspace-wide `cargo fmt --check` still reports pre-existing formatting
changes in unrelated crates.

**Bound renderer-side media download decoding (2026-12-03):** the Rust-backed
attachment reader now checks the sidecar's base64 response length against the
25 MiB plaintext limit before decoding it in the renderer. It also clears a
decoded buffer if the decoder returns more plaintext than allowed. Focused
bounded-decoder and account-session suites pass, the full companion test suite
exits 0, and the full root build passes through package/WASM checks, sidecar,
typechecks, Electron bundles, and packaged-module validation. Live Rust-backed
video, audio, and generic-file transfers remain a separate Dev gate.

**Retryable timeout for Rust poll-voter pages (2026-12-03):** poll-voter page
reads now time out after 15 seconds and enter the existing retryable failure
state instead of leaving the sheet loading indefinitely. Refreshing or closing
the sheet cancels the pending timeout; late data from a timed-out request
cannot replace a newer page. All 12 focused poll-voter tests pass, including
stall/retry, disposal, superseded reads, cursor ordering, and preservation of
loaded voters. The full companion suite exits 0, and the full root build passes
through WASM, sidecar, typecheck, Electron, and packaged-module checks. Live
multi-voter relay pagination remains open.

**Clean Dev UI recheck after automation reauthorization (2026-12-03):** after
the user re-enabled automation, launched `npm run dev` with
`NCC_AUTOMATION=1`, a fresh port, and a new `/tmp` config home. NCC Search,
site-publisher, companion packaging, all five WASM codec checks, MarmotApp
sidecar staging, and Electron renderer builds completed. The app process
started, but the CUA host reported no X11/Wayland display, `list_windows`
returned no windows, and the scratch profile had no automation agent
configured. No live screenshot or account flow was therefore observed. The
app process and named scratch profile were stopped and removed; the earlier
`.tmp/` workspace data was left untouched. Resume visual/account checks when a
usable desktop display and configured Dev automation agent are available.

**Reject invalid attachment names before reading file bytes (2026-12-03):**
the sidebar now applies MarmotApp's pinned filename contract (valid Unicode,
1–255 UTF-8 bytes, no NUL) during attachment selection and again before send.
Invalid names are explained in the composer, and their bytes are never read or
base64-encoded. The Rust-side check remains in place as the IPC boundary. New
tests cover the byte boundary, NUL and malformed Unicode, picker rejection, and
the no-read/no-upload send path. The focused attachment-limit and account
session suites and the full companion `npm test` pass. The full root production
build passes, including companion/WASM packaging, MarmotApp sidecar staging,
typechecks, Electron bundles, and packaged-module validation. Live media
send/download remains a Dev verification gate.

**Profile-free onboarding and retry adapter follow-up (2026-12-03):** a clean
380 px Dev sidebar connected a disposable signer without kind-0 profile or
kind-3 follow metadata. The only onboarding status shown was
“Setting up your secure account…”; completion returned the normal connected
state. The Inbox health check used the White Noise default
`relay.eu.whitenoise.chat` and reported 1 of 1 configured Inbox relays healthy,
with no recent matching gift wraps. This confirms the optional metadata and
default Inbox fallback path for an account with no published lists; it does not
confirm Welcome delivery or MarmotApp invitation processing.

Using the Account screen's optional metadata retry exposed a stale call to
`accountOperations.runOnboarding()`, which is not part of the account-bound
adapter. The retry already advances Profile/Follows through the explicit Rust
`onboardingAction` operation, so the extra call was removed and a regression
now exercises that path through `createMarmotAccountOperations`. The focused
account session suite (82 tests), full companion suite, companion 0.1.25
package build, and five generated-WASM codec checks pass. A live retry of the
patched build remains open: a second Dev process briefly shared the same
profile and MarmotApp exited with `RuntimeBusy`; after stopping the older
process, the local automation endpoint was no longer reachable and the desktop
automation service reported no visible windows. The initially observed live
retry failure is fixed in source and covered by the bound-adapter regression,
but needs a single-process Dev UI rerun to close the live gate.

**Single-process Dev verification after retry fix (2026-12-03):** reran from a
new clean profile with one NCC Browser process and the authorized automation
agent. At the 380 px sidebar width, fresh npub-only onboarding showed just the
secure-account progress line and then reached the connected state. The saved
MarmotApp snapshot is `ready: true`, with Profile and Follows both `Skipped`;
the account did not need kind-0 or kind-3 data. “Refresh account details” now
completes and reports “Account details refreshed.” The read-only Inbox health
check used the default `relay.eu.whitenoise.chat`, reported 1 of 1 relay
healthy, and found no pending invitation. This closes the live profile-free
onboarding and optional-metadata retry gates for an account with no profile or
follow records; it does not prove invitation receipt or processing.

The same run captured the Settings hub and chat home at 380 px. Settings now
shows the mobile profile header and grouped dark rows, and chat home shows the
profile/search strip, Chats/Archived/Groups tabs, and floating compose action.
The fresh account has no populated conversations, so populated-row visual
parity remains open. The renderer recorded six transient MarmotApp
“account must complete interactive onboarding” warnings during startup; the
account subsequently reached `ready: true`, metadata refresh completed, and
the Inbox check succeeded. Keep monitoring this startup window in the
populated-account UI pass.

**Two-recipient Welcome and encrypted message delivery (2026-12-03):** from a
separate clean Dev profile, created a group with the default EU/US White Noise
relays and invited two independent npub-only accounts. Both recipients showed
the authenticated invitation, accepted it, and listed the same group in their
Groups view. Group details on recipient C showed all three members (sender and
both invitees) and the same EU/US relays. A short encrypted message sent from
sender appeared in recipient B's group row and recipient C's conversation
timeline. This verifies batch Welcome invitation, explicit acceptance on two
devices, common membership, and message delivery across the two clean desktop
profiles. It does not verify a linked second device for one identity, nor
relay-outage recovery, multi-voter pagination, or populated-chat visual parity.

**Live Rust-backed media transfer (2026-12-03):** in clean sender/recipient
Dev profiles, the sender selected a PNG image, H.264 MP4 video, WAV audio, and
generic text file together and sent them as one MarmotApp attachment batch.
The sender reported one relay accepted the attachment, and the recipient's
encrypted group timeline rendered the image preview, video/audio players, and
file entry. The recipient saved the video, audio, and text file to the
isolated profile's `/tmp` download directory; all three were byte-for-byte
identical to their source fixtures. A second batch after recipient restart
appeared alongside the earlier batch in the restored conversation. This closes
the basic live send/download gate for image, video, audio, and generic-file
types. In the pre-fix run, the Welcome needed a manual republish of the
recipient's default Inbox relay declaration before its invitation appeared;
the first-run publication fix and its live verification are recorded below.
The sender's Retry Welcome control still failed with
`stored message is not an outbound sent record`, as captured in the release-gate
reconciliation above. Large-file boundary and
preview failure paths remain covered only by automated checks.

**Automatic Inbox declaration for npub-only onboarding (2026-12-03):** a fresh
380 px Dev profile connected without kind-0 or kind-3 events. Before the fix,
onboarding completed on the White Noise Inbox fallback but no public kind-10050
declaration appeared. The session adapter now asks the existing Rust-backed
`republish_account_inbox_relays` operation to publish the selected Inbox list
once after first-time onboarding only when no Inbox declaration was discovered.
Restored accounts and accounts with a known Inbox list do not get rewritten.
Added session regressions for first publication and non-blocking retry after a
relay failure; the account-session suite passes 84 tests and the relay-discovery
suite passes 12. Rebuilt the companion and
verified a second clean Dev npub-only account showed only
“Setting up your secure account…” during setup, connected without profile or
follow metadata, and published a valid kind-10050 declaration for
`relay.eu.whitenoise.chat`, visible on both default White Noise relays. This
closes the first-run publication gap; invitation delivery and sender Retry
Welcome recovery remain open. The live 380 px Settings and chat-home screens
use the mobile grouped-row surfaces, flat chat rows, tabs, and compose action;
the connected account's missing profile image falls back to a placeholder.

**Hide stale Welcome retry handles (2026-12-03):** the pinned Rust binding's
`invite_deliveries` response carries each Welcome ID and its current delivery
state. The sidebar now intersects the retry queue with those authoritative
device records, exposing Retry Welcome only for `Sending` and `Waiting`; stale
rows and settled (`RelayAccepted`, `Undeliverable`, or `Cancelled`) deliveries
no longer produce a retry action. A component regression verifies that only
the matching pending Welcome renders a button. This guards the
`stored message is not an outbound sent record` symptom in the UI while the
underlying stale index origin still needs a live reproduction and Rust-side
reconciliation follow-up. The focused invite-status tests pass (2 files); the
full companion suite passes; and `npm run build` packages successfully. The
sender Retry Welcome live path still needs verification on Dev.

**Account-wide Welcome status bridge check (2026-12-03):** added a preload
shim regression that executes the injected extension bridge and confirms
`allInviteDeliveries(accountRef)` forwards to
`marmot.all_invite_deliveries` with the active account reference. This closes
the renderer-to-main IPC wiring check for the stale-queue reconciliation; the
companion façade tests verify account binding, and the root TypeScript check
passes. The release behavior still needs live Dev verification with a stale
pending Welcome row and with a normal retryable Welcome.

**Explain terminal expired Welcome retries (2026-12-03):** when retrying an
older queued Welcome returns MDK's `stored message is not an outbound sent
record` response, the sidebar now reads the matching MarmotApp delivery state
before presenting the result. `Undeliverable` and `Cancelled` records are
described as terminal and non-retryable; unknown or missing states retain the
cautious unavailable-copy wording. No Retry button is offered in either case.
The focused mobile invitation suite passes all 9 tests and the full companion
suite passes. This clarifies the terminal user-facing state but does not
force an immediate expiry pass in MarmotApp; live Dev retry verification
remains open.

**Pinned MarmotApp pending-index lifecycle audit (2026-12-03):** inspected the
exact `fe6af0de` `AppClient::pending_welcome_deliveries` implementation. Each
status refresh reconciles the account retry index against the engine's
authoritative Welcome records: once expiry/withdrawal changes a tracked
Welcome out of the outstanding set, Rust clears its pending handle. Until
maintenance or an explicit retry records expiry, an elapsed-deadline Welcome
can remain in the index, but `invite_deliveries` reports its terminal state
and both sidebar and façade suppress Retry. The existing extension refresh
after a rejected retry invokes both reads. This corrects the earlier wording
that implied the stale row could not be reconciled by the binding. The pinned
`marmot-session --test runtime`
`a_redelivery_past_the_deadline_marks_the_welcome_expired` regression now
passes on this host after compiling bundled SQLCipher with Clang 23 and linking
with GNU ld; it confirms a late retry does not republish and maintenance keeps
the Welcome expired after the test clock moves backward. Earlier GCC builds
hit an x86_64 SQLCipher TLS relocation overflow. The same target also passes
`undelivered_welcome_keeps_attempt_count_and_hourly_backoff_past_24h` and
`maintenance_welcome_retry_detaches_when_detached_welcome_waves_enabled`,
covering bounded secondary catch-up and the maintenance fanout path from
upstream PR #3886. These are Rust regression results, not live Dev
expiry/retry evidence; that remains open.

**Next-minor gate summary reconciliation (2026-12-03):** updated the current
release checklist to include later evidence: the separate-profile two-account
text flow, one two-recipient batch invitation with acceptance and message
delivery, basic image/video/audio/file transfer, and the supplied Settings and
chat-home hierarchy have passed their respective live runs. Kept reliability
and edge gates open: another fresh Welcome was not exposed by the recipient
runtime, the sender retry had a stale outbound record, inbox/relay
recovery/convergence remains unverified, media boundary/preview cases remain
automated-only, multi-voter pagination lacks a live populated relay run, and
populated direct-chat screenshot review is still missing. This replaces the
older blanket wording that called batch invitation and all Rust media flows
unverified while preserving the separate failure evidence.

**Reconcile queued Welcome UI against all-account Rust status (2026-12-03):**
the prior UI guard removed Retry Welcome for stale IDs but queried status only
for the selected group, while the Rust pending list is account-wide. Added an
`all_invite_deliveries` host operation through the sidecar dispatcher, desktop
bridge, preload shim, and session facade. Group details now compare each queued
ID with every durable per-device delivery record; only explicit `Sending` or
`Waiting` states show Retry. A queued ID with no status is described as no
longer awaiting delivery, and a failed status read keeps an unavailable label
without retry controls. Focused mobile-invite, delivery-copy, and account
facade tests pass; full companion tests pass; root `npm run build` passes
including Rust sidecar compilation and generated WASM. Direct Rust unit-test
execution is blocked by missing Odin (`dev-2026-10`), and the local Dev MCP
endpoint is currently unavailable, so the original live record cannot yet be
reproduced or cleared in the user profile.

**Fail-closed Welcome retry preflight (2026-12-03):** the account-bound
`redeliverWelcome` operation now reloads all-account Rust delivery status and
calls `redeliver_welcome` only when the exact Welcome ID remains `Sending` or
`Waiting`. A settled, missing, or stale ID is rejected before the mutation; a
failed status read also blocks retry instead of trusting the old button. The
facade regressions cover current retryable status, settled status, and status
read failure. The focused facade/invite tests, full companion suite, and
companion production package build pass. This closes the stale-click race at
the extension boundary; MarmotApp's persisted stale row remains a library-side
reconciliation gap, and normal/stale retry behavior still needs live Dev proof.

**Clean Dev automation recheck (2026-12-03):** launched the current source
extension in a physical clean profile at `/tmp/ncc-browser-refactor-dev-profile`
with `NCC_AUTOMATION=1`. The Dev build
completed, including companion/WASM packaging and optimized MarmotApp sidecar
compilation. The temporary profile was provisioned with only the previously
authorized Codex automation identity; its local MCP endpoint responds and
identifies that same npub. The host's inherited Wayland selection failed, so
the live renderer was relaunched with `XDG_SESSION_TYPE=x11`,
`ELECTRON_OZONE_PLATFORM_HINT=x11`, and Electron's `--disable-gpu` and
`--ozone-platform=x11` arguments. This removed the Wayland initialization error
and the browser's MCP endpoint is live. On the next clean launch the Dev build
completed and registered one automation agent; the CUA window provider still
reports no windows. A read-only `approvals_status` call reports no existing
session grant, and the first extension-panel text request is waiting on the
browser's `browser://development` approval prompt. Keep the Dev process alive
and resume live release checks after the user accepts the prompt. This confirms
Dev build and MCP identity setup only; it does not verify extension UI, account
flow, or any live release gate.

**Missing outbound Welcome copy recovery (2026-12-03):** the pinned Rust API
can report a Welcome as pending while `redeliver_welcome` rejects the attempt
because its stored outbound sent copy is missing. The sidebar now recognizes
that terminal response, suppresses the unusable retry control for that Welcome
for the current account session, and shows a plain-language status asking the
user to check with the recipient before inviting again. This prevents repeated
opaque Rust errors and duplicate invitations. Focused invitation UI tests pass;
the change does not repair MarmotApp's durable pending row or establish live
retry recovery, which remain open Rust and Dev verification items.

**Inbox query total-failure reporting (2026-12-03):** the account Inbox
health action previously surfaced a raw transport exception when every relay
query failed, and the legacy query path could not distinguish that failure from
an empty result. The diagnostic now preserves partial per-relay answers and
represents total failure as zero answered relays with relay URLs and normalized
failure codes; the legacy path uses the same explicit unanswered shape. The UI
keeps socket details private, so a failed query cannot be mistaken for a
successful empty Inbox. Regressions cover report-capable and legacy host APIs;
the focused diagnostic tests and full companion suite pass. This improves
failure reporting but does not prove live Inbox query reliability or relay
recovery/convergence, which remain release gates.

**Deterministic poll cursor ordering (2026-12-03):** the compatibility poll
pager sorted equal-time voter keys with locale collation, while cursor filtering
and the Rust-backed pager contract compare voter strings by code point. That
could make fallback pagination disagree about which voter follows a cursor.
Sorting, filtering, and page validation now share the same comparator, with
regression coverage for equal timestamps and case-sensitive ordering. All 13
poll-voter component tests pass, the full companion suite passes, and the
production companion package builds with all five WASM codec tests passing.
This closes the deterministic fallback mismatch; live multi-voter Rust-backed
pagination and rendering in Dev remain an open release gate.

**Preserve visible media URLs during cache pruning (2026-12-03):** the
48 MiB attachment-preview cache previously revoked its least-recent URL
without checking whether a rendered image, audio player, video, or shared-media
preview still used it. Cache pruning now skips URLs referenced by rendered
media elements and evicts the oldest dormant URLs first. If visible previews
alone exceed the soft cache limit, they stay usable until their view is
removed; a later cache insertion can prune them after they become dormant.
Focused lifecycle regressions cover LRU eviction, visible-preview retention,
and the soft-limit case. All 11 lifecycle tests and the full companion suite
pass. Live media-size and preview-edge review remains open.

**Dev browser relaunched; panel read awaits approval (2026-12-03):** restarted
`npm run dev` with `NCC_AUTOMATION=1`, the existing isolated profile at
`/tmp/ncc-browser-refactor-dev-profile`, and the X11 workaround. The complete
Dev build succeeded, including the companion/WASM codec checks and optimized
MarmotApp sidecar; the browser automation endpoint registered the existing
throwaway Codex agent identity. A read-only request to inspect the extension
panel is now waiting on the browser's `browser://development` permission prompt;
`approvals_status` reports that site pending and no sites allowed for this
session. No signer request or auto-approval was issued. This confirms the live
build and endpoint, but not the sidebar or any account flow. Continue live
checks after the user accepts the prompt.

**Pinned MarmotApp group-routing API audit (2026-12-03):** rechecked the exact
`marmot-app` checkout used by the native sidecar (`1b5dbc47111a046752daa1cfa20da724768af63b`). Its public relay mutation surface includes account NIP-65 and
Inbox declarations, while group relay values are exposed through group
snapshots with no public method to update a group's Nostr routing component.
The compatibility WASM engine has a lower-level component-update intent, but
using it beside MarmotApp would split ownership of the account-backed group
state. No adapter workaround was added. Safe live group-relay migration and
per-relay outage/convergence verification therefore still need an upstream
MarmotApp API or an explicit unified Rust operation.

**Live disconnected Settings hierarchy (2026-12-03):** after the user approved
`browser://development`, opened White Noise Companion from the Dev browser
chrome and inspected the source-installed sidebar at 380×932. The chat home
showed the profile/search strip, Chats/Archived/Groups tabs, folder action, and
floating New chat control; opening Account showed the mobile-style Settings
hub with a profile header and grouped dark rows. Unsupported mobile-only
Voice & language, Privacy & Security, Data & storage, AI Agents, and Help &
support entries were disabled. The connected account header was absent because
this isolated profile had no signer session; Connect was not clicked, as the
previous NIP-07 request had been denied. The earlier panel console read was
empty before navigation; after this inspection the Dev process ended before a
second console read. This is current-source visual/interaction evidence for the
disconnected home and Settings hierarchy only; it does not verify onboarding,
populated chats, or connected Settings destinations.

**Dev rebuild after Settings capture (2026-12-03):** relaunched the source
build in the same isolated profile with `NCC_AUTOMATION=1`. Build, WASM codec
checks, and the optimized MarmotApp sidecar completed; the extension panel opened
at 380×932 and its renderer console log was empty. The browser-development
session permission had to be accepted again after restarting the Dev process and
is now active. The panel is still disconnected; the prior NIP-07 signer request
was denied and has not been retried. This confirms current source execution and
an error-free disconnected panel after restart, not account onboarding or
connected chat flow. Obtain a new user authorization before retrying NIP-07 and
continue the live gates that require an account.

**Keep attachment download links valid through cache pruning (2026-12-03):**
audit of the mobile attachment renderer found that previews also create Save
anchors backed by the cached object URL. The media-cache usage predicate now
checks anchor `href` values alongside image/audio/video sources, so pruning
cannot revoke a URL while a rendered download link still uses it. Added focused
coverage for anchor references. All 12 media lifecycle tests and the full
companion suite pass; the production package builds and all five WASM codec
tests pass. Live media size/preview-edge checks remain open.

**Fresh isolated Dev sidebar check (2026-12-03):** rebuilt the source extension
and optimized MarmotApp sidecar, then opened the companion in the isolated
`/tmp/ncc-browser-refactor-dev-profile` at 380×932. The chat home rendered the
mobile profile/search strip, Chats/Archived/Groups tabs, folder action, and
floating New chat button. The Settings hub rendered the profile header and
grouped mobile-style rows; the unsupported mobile-only destinations remained
disabled. Captured and visually reviewed both screens; the disconnected chat
home uses a plain empty state rather than a bounded content card. The renderer
console was empty. This run verified disconnected UI only: the account remains
disconnected, and no signer request was made. It does not close connected
onboarding, Welcome, or populated-chat gates.

**Bound Inbox declaration recovery (2026-12-03):** automatic republishing after
npub-only sign-in now uses bounded exponential retries (five attempts, capped
at five minutes) and stops with a generic Account Settings retry hint if the
declaration remains unavailable. Manual and automatic republishing share a
single in-flight operation per account, avoiding duplicate signer prompts and
overlapping publication. Focused retry regressions, the full companion suite,
and panel syntax check pass. A live relay outage/recovery check remains open.

**Clear the exhausted-retry notice after manual recovery (2026-12-03):** when
Account Settings successfully republishes the Inbox declaration after
automatic retries were exhausted, the stale global “needs attention” notice is
now replaced with a ready confirmation. The complete companion suite, panel
syntax check, and production companion build pass. This keeps the visible
recovery state aligned with the confirmed publication result.

**Advance MarmotApp to the merged outbound retry reliability change
(2026-12-03):** the native sidecar had been pinned before upstream MDK PR
[#3886](https://github.com/marmot-protocol/mdk/pull/3886), which bounds
post-quorum secondary relay retries at 24 hours and routes maintenance Welcome
retries through the shared outbound-fanout path. The desktop sidecar and the
WASM crate's native MarmotApp test dependencies now use merge commit
`fe6af0de1dfd907494d43b33c4ad2430275253fb`; the browser WASM compatibility
engine remains on its separate established pin. `cargo check -p ncc-marmot
--locked`, native WASM crate test compilation, and the full root production
build pass, including sidecar compilation and five WASM codec checks. This
advances the Rust-backed relay lifecycle but does not resolve the observed
stale outbound Welcome record or prove live relay recovery and recipient
receipt; those release gates remain open.

**Report Inbox relay reconnect outcomes truthfully (2026-12-03):** the
Account Settings reconnect summary previously counted only rejected requests
as failures. A fulfilled Rust response that still reported `Offline` could
therefore appear as zero failures despite no relay reconnecting. The summary
now separates confirmed connections, relays still unavailable, and request
failures. Focused regressions, the complete companion suite, panel syntax
check, and production companion build pass. Live relay outage/recovery remains
unverified.

The reconnect control also remains disabled when an in-flight relay operation
finishes after disconnect or account replacement. Availability is now derived
from the current account, operations, session, and connection state; focused
state regressions and the full companion suite plus production companion
build pass.

**Live disconnected sidebar and Settings recheck (2026-12-03):** rebuilt and
relaunched the current source in the isolated physical profile with
`NCC_AUTOMATION=1`, the authorized throwaway agent, and
`NCC_DEV_ALLOW_PARALLEL=1` to bypass its stale single-instance lock. The build,
companion/WASM codec suite, and optimized MarmotApp sidecar succeeded. After
the user accepted the explicit `browser://development` approval, authenticated
MCP inspection showed the chat home and Settings at 380×932. The home has the
account/profile and search buttons, Chats/Archived/Groups tabs, folder action,
flat chat list, and empty-state Connect action. The Settings hub has full-width
grouped mobile rows; Account, Switch Profile, Notifications, Chats, and
Appearance are enabled while unsupported mobile-only destinations are
disabled. The disconnected Account view offers Connect and does not request
profile/follow information; invitation relay actions remain disabled until an
account exists. Extension renderer console is empty. Screenshot capture
reported that the display surface is unavailable, so this is accessibility
tree and page-text evidence rather than a saved visual capture. No Connect
action or signer request was made; account onboarding and populated chat remain
unverified in this run. Current source regressions pass for this behavior:
86 MarmotApp-session tests cover automatic Profile/Follows skip and optional
retry, 12 relay-selection tests cover known-account selection and White Noise
messaging/Inbox fallback, and 4 onboarding-status tests confirm one progress
indicator with no step list or input actions.

**Verify Rust onboarding skips unavailable discovery without default relay
replacement (2026-12-03):** ran the focused upstream MarmotApp regression
`failed_discovery_never_authorizes_default_replacement` against the pinned MDK
merge with Clang/BFD; it passed (1 test, 2,640 filtered). The test confirms that
failed Profile/Follows discovery can be skipped without authorizing replacement
of the account's relays. This supplements extension-level tests for retryable
optional metadata and White Noise relay fallback; it does not replace the
pending live connected-account onboarding and multi-device identity checks.

**Current-source Dev sidebar visual check (2026-12-03):** built the desktop
renderer from this checkout, launched it with the isolated physical profile at
`/tmp/ncc-browser-refactor-dev-profile`, and loaded the current extension source
into the sidebar at 380×932. Captured the disconnected chat home and Settings
screens: the home uses a flat charcoal canvas, mobile chat tabs, transparent
Connect action, and floating New chat control; Settings has the profile header
and grouped dark rows with back/search controls. The unsupported mobile-only
settings remain disabled. The renderer console was empty. This provides fresh
visual evidence for disconnected UI and the no-card empty-state treatment; it
does not verify account onboarding, connected settings, or populated chats.

**Cross-device MDK pin audit (2026-12-03):** the Android UI reference commit
`9429e6ab658f7cb5fe0a8dbe11aed9fc9c811b30` pins MDK `1b5dbc47111a046752daa1cfa20da724768af63b`;
the desktop MarmotApp sidecar pin `fe6af0de1dfd907494d43b33c4ad2430275253fb`
is a descendant of that commit and includes the outbound Welcome retry fix.
This confirms the desktop binding retains the selected Android source
baseline. Android `master` has since moved to a newer canary pin; it is outside
the plan's selected UI revision. The shared emulator was not connected during
this audit, so no claim is made about parity with a newer installed Android
build.

**Reserve the loading indicator for active onboarding (2026-12-03):** the
disconnected chat-home empty state used the same dotted-circle glyph as the
animated onboarding spinner, making an idle screen look like it was loading.
Removed the decorative glyph from idle empty states and kept the spinner only
on the active setup state. The focused chat-row, chat-home, and theme checks
pass (11 tests); the rebuilt 0.1.25 extension package and five WASM codec checks
pass. A 380×932 Dev capture confirms the disconnected Connect state has no
spinner or bounded card, and the renderer console is empty.

**Relay publication outcome API audit (2026-12-03):** the mutable
`publishToRelays` result map and its early-settlement behavior belong to the
compatibility publisher; its unit test verifies only in-process mutation after
the first kind-445/kind-1059 acceptance. Active sidebar text sends instead call
the Rust `send_text` binding. At the pinned MarmotApp revision, `SendSummary`
contains a published count, message IDs, and aggregate accept/maintenance
dispositions, but no per-relay outcomes. Therefore the compatibility helper
does not prove truthful per-relay convergence for the Rust-backed UI. Keep that
release gate open until the Rust/MarmotApp boundary can expose relay outcomes
or an existing Rust-owned diagnostic supplies equivalent evidence; do not add
a parallel JS publish path beside MarmotApp to fill the gap.

**Pinned relay-fanout projection boundary (2026-12-04):** the exact locked
`marmot-session` source does persist per-endpoint fanout rows with
`Unattempted`, `Accepted`, `AttemptedFailed`, and `PolicyProhibited` states,
attempt counts, timestamps, and normalized failure codes. Its `Session`
exposes readers for those records. The account-backed sidebar, however, owns
only `MarmotAppRuntime`; the pinned `marmot-app` public runtime and client
surfaces have no corresponding fanout reader. The extension cannot obtain
those per-relay results through the shipped account binding, and querying or
publishing from a separate compatibility session would report a different
owner's transport state. A unified app-level Rust projection is needed before
the UI can make per-relay convergence claims. Keep the live convergence gate
open; do not synthesize receipts from aggregate `SendSummary` or relay
liveness.

**Fresh full-build Dev sidebar recheck (2026-12-03):** `npm run build` passed
from the current branch, including the White Noise 0.1.25 package, five
generated-WASM codec checks, MarmotApp sidecar, typecheck, and Electron
renderer build. Launched the rebuilt desktop app in the isolated
`/tmp/ncc-browser-refactor-dev-profile` with automation enabled, opened White
Noise from the toolbar, and inspected the panel at 380×932. The disconnected
view renders the flat dark canvas, Chats/Archived/Groups navigation, centered
Connect prompt, and floating compose control, with no profile/follow inputs or
onboarding steps. The renderer console was empty. The connected-account
onboarding, populated chat, and relay recovery gates were not exercised because
they require connecting/signing as an account; those release gates remain open.

**Two-voter poll sheet projection regression (2026-12-03):** added a focused
render check for two distinct Rust-projected voters, the current account's
`You` label, and independent single/multiple-choice text per row. The
`mobile-poll-votes` test file passes all 14 cases, including cursor paging,
repeat replacement, timeout/retry, and multi-row rendering. This closes a
local presentation coverage gap; live Rust-backed multi-voter pagination and
rendering in Dev remain an open release gate.

**Preserve Welcome status when retry history is inconclusive (2026-12-03):**
the panel filtered Rust's pending Welcome queue against `allInviteDeliveries`
before rendering. If delivery history was unavailable or omitted a stale ID,
the existing no-retry explanation could not render because its row had already
been dropped. The detail component also rendered a serialized string enum such
as `cancelled` as state `0`; retryable rows also displayed contradictory
non-retryable and Retry messages. The panel now projects every account-pending
Welcome for the active group. One status row explains unavailable, stale, or
terminal states, and offers Retry only for explicit `Sending`/`Waiting` device
state. The mobile invitation suite passes all 11 tests, the 86 MarmotApp
session tests pass, the panel syntax check passes, and the production companion
0.1.25 package builds with all five WASM codec checks. This closes the local
truthful-status projection gap; live sender retry and recipient Welcome
receipt remain open.

**Independent-profile reverse-fanout follow-up (2026-12-03):** the latest
two-profile run completed Welcome receipt, explicit acceptance, matching
two-member roster projection, and sender-to-recipient text delivery. The
recipient initially sent a reply and saw `Message sent`, but the sender's
current Chats view did not show it before restart. Reopening the group from
Groups in both profiles after restart showed both messages in the same order
with matching timestamps. The later inspection established that the apparent
gap was view selection, not reverse delivery failure; bidirectional text
fanout passes for this group. This does not close relay recovery or
per-relay-convergence gates: Rust `SendSummary` reports aggregate published,
acceptance, and maintenance results, not per-relay receipts.

**Keep Inbox relay retry available after an unsuccessful reconnect (2026-12-03):**
the Settings reconnect handler previously hid its Retry action after every
attempt, including rejected requests and fulfilled results that remained
offline. It now keeps the action visible for those outcomes, and a later Inbox
check can expose it when the host-side per-relay query reports unanswered
relays even if MarmotApp's separate liveness view did not mark them Offline.
Connected results remain hidden until a new check discovers another outage.
Focused relay reconnect and Inbox query tests pass, `panel.js` syntax and diff
checks pass. This improves recovery affordance; live outage/reconnect and
per-relay publication convergence remain open release gates.

**Inbox reconnect visibility regression coverage (2026-12-03):** extracted the
Retry visibility rule and added direct coverage for the split health sources:
Rust Offline keeps Retry available; an unanswered host-side query also offers
it when Rust says Online; a fully answered query hides it unless Rust still
reports Offline. The reconnect and Inbox query suites pass (3 and 6 cases),
the panel syntax check passes, and `git diff --check` is clean. Live outage and
recovery remain unverified in Dev.

**Reconnect host-unanswered Inbox relays (2026-12-03):** follow-up review found
that a Retry button exposed for a host-side timeout could still be a dead end:
the click path selected only relays MarmotApp itself labeled Offline, then
claimed all were connected when its separate health snapshot said Online. The
handler now rechecks the host relay report and reconnects the union of
identifiable unanswered Inbox relays and MarmotApp-Offline Inbox relays. The
button is offered only when that same selection logic yields a configured URL.
Focused outage-selection tests, the full companion suite, and companion
0.1.25/WASM packaging pass. This closes the local retry-target mismatch, not
the live outage/recovery or publication-convergence gate.

**Validate poll-voter cursors at the native IPC boundary (2026-12-03):** the
Rust `poll_votes` dispatcher now accepts either no cursor or a complete
`(voted_at, 64-character hex voter key)` pair; partial, malformed, and
non-hex cursors fail before reaching MarmotApp. This complements the pager's
ordering and page-boundary checks in the extension. `ODIN=/tmp/odin-dev-2026-10/odin
cargo test -p ncc-marmot --locked` passes 21 library and 15 dispatcher tests,
including six cursor assertions; `rustfmt --check` passes for `main.rs`. The
upstream storage ordering regression is still not executable in this
environment, and live Rust-backed multi-voter pagination/rendering remains an
open Dev release gate.

**Validate member keys on native group mutations (2026-12-03):** Rust host
methods for removing a group member or changing its admin role previously
passed caller-provided member strings directly to MarmotApp. They now require
64-character hex that parses as a real secp256k1 x-only public key and
normalize it before invoking the runtime. Tests cover valid lower/uppercase
keys, wrong length, non-hex input, and a 32-byte value outside the curve. All
22 `ncc-marmot` library and 15 dispatcher tests pass. `rustfmt --check` reports
only pre-existing formatting differences elsewhere in `lib.rs`; the new code
is formatted. This hardens the Rust boundary without replacing MarmotApp's
group authorization checks.

**Reject self-targeted member mutations at the Rust host boundary (2026-12-03):**
the member-list UI omits Remove and admin-toggle controls for the active
account, but direct IPC callers could still target that key and bypass the
dedicated leave or admin-handoff flow. The host now rejects self-targeted
remove/promote/demote operations after normalizing the key. Focused member
boundary tests and the full sidecar suite pass (23 library and 15 dispatcher
tests). This complements runtime authorization; it does not replace the live
two-device leave/handoff checks already recorded above.

**Validate invite-batch keys as secp256k1 points (2026-12-03):** the earlier
Rust invite-boundary check normalized case and validated hex length, but
`PublicKey::parse` accepts 32-byte values that are not x-only curve points.
Invite recipient and initial-admin parsing now requires `xonly()` validation
before passing keys to MarmotApp. A 32-byte all-zero regression case fails as
expected; all 23 sidecar library and 15 dispatcher tests pass. This closes the
native-IPC invalid-public-key gap for invitation creation.

**Validate constructed Marmot group IDs (2026-12-03):** 25
MarmotHost call sites that constructed `GroupId` values previously hex-decoded
caller-provided values without enforcing the protocol's 32-byte event
identifier length. They now share a parser that requires exactly 64
hexadecimal characters before constructing the ID, covering messages,
membership, timeline, media, invites, polls, and chat actions. Tests cover
valid mixed-case IDs and empty, short, and malformed values. The complete
`ncc-marmot` suite passes (24 library and 15 dispatcher tests); rustfmt check
shows only the existing unrelated formatting differences in `lib.rs`.

**Validate event IDs at native mutation boundaries (2026-12-03):** reply
parents, poll IDs, delete targets, failed-send discard IDs, reaction targets,
poll-vote reads, and message-specific chat read cursors now require exactly 32
bytes of hex and normalize to lowercase before reaching MarmotApp. The
`chat_action` path also validates and canonicalizes its group ID for every
action branch, including the string-based read, pin, mute, and archive calls.
The shared parser regression covers uppercase, empty, short, and malformed
IDs; the full sidecar suite passes with 25 library and 15 dispatcher tests.

**Validate string-based group-ID routes and bound roster pages (2026-12-03):**
follow-up audit found the timeline query and participant-folder roster page
passed group IDs as strings rather than constructing `GroupId`, so they were
not covered by the earlier parser sweep. Timeline requests now canonicalize
the group ID and validate an optional message cursor. Roster-page requests
validate every ID, reject duplicates, and enforce the 64-group limit used by
the sidebar. Regression tests cover malformed, duplicate, and over-limit
pages. The full sidecar suite passes (26 library and 15 dispatcher tests).

**Bound newline-framed native IPC requests (2026-12-03):** the Rust sidecar
previously used `Lines::next_line`, which could buffer an unlimited request
before JSON parsing. It now caps each incoming frame at 40 MiB, enough for the
existing 36 MiB aggregate base64 media budget plus JSON escaping and request
metadata. Oversized frames are drained through their newline and rejected so
subsequent requests remain aligned. Tests cover the byte limit, CRLF, EOF, and
recovery after an oversized frame. This closes a native IPC memory-bound gap;
Dev media-upload validation remains part of the runtime release gate.

**Integrated desktop build after IPC boundary change (2026-12-03):** the full
root `npm run build` passed: NCC Search and Site Publisher builds, White Noise
0.1.25 packaging, all five generated-WASM codec checks, optimized MarmotApp
sidecar staging, Node and web TypeScript checks, Electron main/preload/renderer
builds, and the packaged-module verifier. This confirms the new bounded reader
is included in the release sidecar artifact. Live connected-account onboarding,
Welcome receipt/retry, relay outage recovery and per-relay convergence, media
transfer cases, populated multi-voter rendering, and remaining Phase 8 parity
still require their listed Dev/runtime evidence; a green integrated build does
not close those release gates.

**Companion regression suite after IPC boundary change (2026-12-03):**
`npm test` in `extensions/white-noise-prototype` passed its onboarding
pretests and the complete companion regression chain, including account relay
fallback/discovery, Welcome inbox and retry projections, media transfer
boundaries, timeline and poll-voter paging/rendering, and MarmotApp session
operations. This is source-level regression evidence only; connected Dev
Welcome receipt/retry and the other live release gates remain open.

**Explain media preview decode failures (2026-12-03):** when decrypted media
downloaded successfully but the browser could not decode it, image/video/audio
controls gave no explanation even though the original save link remained
usable. The shared mobile attachment renderer now shows an accessible inline
“Preview unavailable” status on decode errors while preserving each download
link. Focused image, video, and audio failure regressions pass, as does the full
companion suite; `npm run build` produces the White Noise 0.1.25 package. This
closes the local preview-failure feedback gap. Live size-boundary and
preview-edge behavior still needs Dev review.

**Integrated release build with media preview fallback (2026-12-03):** reran
the root `npm run build` after the renderer change. NCC Search and Site
Publisher compiled, the White Noise 0.1.25 package and all five WASM codec
checks passed, the optimized MarmotApp sidecar staged, both TypeScript projects
typechecked, Electron main/preload/renderer bundles completed, and the
packaged-module verifier passed. This confirms the preview fallback in the
actual desktop package; the live Dev preview boundary and remaining connected
account release gates are still open.

**Reject empty attachment payloads at the native host boundary (2026-12-03):**
the composer already rejects zero-byte files, but direct sidecar IPC could pass
an empty base64 payload into MarmotApp and defer the predictable failure until
upload processing. The Rust parser now rejects empty decoded plaintext before
the runtime call. A batch regression confirms that a prior attachment's
decoded plaintext is zeroized when a later item is empty. `ncc-marmot` passes
26 library and 19 sidecar tests. The root `npm run build` also passes with the
updated native sidecar, including White Noise 0.1.25 packaging, all five WASM
codec checks, optimized sidecar staging, both TypeScript projects, Electron
bundles, and the packaged-module verifier. This closes the deterministic
empty-upload boundary case; live large-file boundary and preview-edge review
remain open.

**Recover after malformed UTF-8 IPC frames (2026-12-03):** a bounded reader
correctly reported invalid UTF-8 as `InvalidData`, but the sidecar's top-level
`?` propagated that input error and terminated the process. It now reports an
invalid-request response and continues after the frame boundary. A regression
proves a malformed UTF-8 frame is rejected and the following valid request is
still read. The full `ncc-marmot` suite passes (26 library and 20 sidecar
tests), and the integrated root build passes with the rebuilt sidecar, WASM
codec checks, typechecks, Electron bundles, and packaged-module verifier. This
closes malformed-frame process recovery; live connected-account release gates
remain open.

**Exercise the production media transfer boundaries (2026-12-03):** native
sidecar regressions now accept exactly 25 MiB of uploaded plaintext and reject
25 MiB plus one byte under the production limits. The test checks accepted
payload size and contents and confirms rejected plaintext is not retained. The
download encoder likewise accepts exactly 25 MiB, rejects one byte over, and
zeroizes plaintext after either outcome. The full `ncc-marmot` suite passes
(26 library and 21 sidecar tests). This closes the deterministic native size
boundaries; actual large-file upload/download and preview behavior in Dev remain
open release gates.

**Keep media downloads available after preview errors (2026-12-03):** the
shared attachment renderer already reports image, audio, and video decode
failures with an accessible status while retaining the save action. Focused
regressions now verify the status semantics and that the original Blob URL and
download filename remain attached to each save link after preview failure. The
focused renderer test and complete companion `npm test` suite pass. This closes
that deterministic fallback interaction; browser-specific size, decoding, and
preview behavior still needs Dev review.

**Separate poll-vote announcements from the voter list (2026-12-03):** the
poll dialog used `role="status"` and `aria-live="polite"` on a container that
holds every voter row and the Load more button. Re-rendering a later page could
therefore make assistive technology announce the whole list again. The rows
now live in a labelled region, while a separate visually hidden status node
announces concise loading, count, empty, and retry states. Focused poll and
dialog tests, the full companion `npm test` suite, and the production companion
build pass. Live multi-voter Rust-backed pagination and screen-reader review in
Dev remain open. A further `NCC_AUTOMATION=1` Dev launch completed companion,
WASM, sidecar, and Electron main/preload builds, but the process exited after
starting Electron without a visible window or automation endpoint, so no live
poll or populated-chat checks could run in this session.

**Fence asynchronous Inbox relay mutations to their originating account facade
(2026-12-03):** reconnect and Inbox-declaration republish now recheck the exact
account reference, session, and MarmotApp operations facade before applying
post-await success or error results. This prevents an in-flight operation from
an obsolete facade updating the active account's relay status after a facade
replacement. The focused relay test, complete companion `npm test` suite, and
production companion build pass. Live relay outage/recovery and per-relay
publication convergence remain open release gates.

**Integrated desktop build after Inbox relay operation fencing (2026-12-03):**
the root `npm run build` passes with the relay-result identity fence in the
packaged White Noise Companion 0.1.25. The build completed all five generated
WASM codec checks, staged the optimized MarmotApp sidecar, typechecked both
TypeScript projects, built Electron main/preload/renderer bundles, and passed
the packaged-module verifier. A live Dev runtime check could not be started in
this session: CUA reported zero windows, and no NCC Browser or Electron Dev
process was running. This build evidence does not close relay recovery or the
remaining connected-account release gates.

**Clean Dev runtime retry after integrated build (2026-12-03):** relaunched
`npm run dev` with `NCC_AUTOMATION=1`, the registered disposable automation
identity in `/tmp/ncc-browser-refactor-dev-profile`, parallel-profile mode,
and the X11 platform override. Companion, WASM codec, sidecar, and Electron
main/preload builds completed and Electron started. The host CUA inventory
still returned zero windows; the process logged a Mesa DRI permission error
and exposed no UI surface to inspect. I stopped only this launch. The registered
automation identity alone does not prove the Dev page is accessible, so live
relay recovery and other Dev gates remain open.

**Fence Inbox health reads to the current account facade (2026-12-03):** the
Settings Inbox check previously fenced asynchronous completion to the session
and account reference, while also reading persisted Inbox relays through the
replaceable account operations facade. It now captures that facade and checks
its identity after the initial parallel reads, after the relay query, and
before applying error or status results. A stale check can no longer overwrite
the current account's relay health or invite projection. The focused relay
regressions, full companion `npm test`, companion production build, and root
integrated desktop build pass. Live relay outage/recovery remains open.

**Keep Inbox relay health visible when optional reads fail (2026-12-04):**
the Settings relay check previously used one `Promise.all` for Rust relay
health, invitation overview, and the persisted Inbox declaration. A failed
overview or declaration read therefore discarded successful relay-health
results. The check now awaits relay health as its required result and settles
the two secondary reads independently; it renders available data and explains
which optional state could not be refreshed. Tests cover synchronous optional
read failures and confirm a failed required health read still fails the check.
The complete companion suite, production companion build, and integrated root
desktop build pass. Live relay recovery remains unverified.

**Bound Inbox-check secondary reads (2026-12-04):** a settled optional read was
handled independently, but an unanswered account-overview or persisted-relay
request could still keep the Settings check pending forever. Each secondary
read now has a 10-second bound; timeout leaves relay-health status visible and
reports that the optional state is unavailable. A regression uses a
never-resolving overview read and confirms the check completes with relay
health plus the successful Inbox declaration. The focused relay tests, full
companion suite, companion production build, and integrated root build pass.
Live outage/recovery evidence remains open.

**Bound the required Inbox relay-health read (2026-12-04):** the required Rust
relay-health call could itself remain pending indefinitely, leaving the Settings
check spinner active even though optional reads were already bounded. Relay
health now has a 15-second timeout; the existing error path reports the
failure and re-enables the check action. A stalled-health regression confirms
the timeout remains a required-read failure, while stalled optional reads still
return partial relay status. The focused and full companion suites, companion
production build, and integrated desktop build pass. Live relay outage/recovery
is still unverified.

**Expose chat-row state in its accessible name (2026-12-04):** the mobile-style
chat row's button had an explicit accessible name containing only the chat title
and unread state, masking its visible message preview, timestamp, pinned state,
and muted state from assistive technology. The accessible name now includes
those visible row details. A focused regression covers all five fields; the
full companion suite, companion production build, and integrated root build
pass. Populated direct-chat visual review remains a separate live gate.

**Keep asynchronously discovered chat names accessible (2026-12-04):**
compatibility direct-chat rows can render before participant profiles resolve,
then replace their generic title with the discovered participant names. The
row now updates its accessible name along with that visible title. A regression
waits for asynchronous profile discovery and verifies the spoken name includes
the participant. The focused and full companion suites, companion build, and
integrated root build pass. Populated direct-chat visual review remains a
separate live gate.

**Publish all default Inbox relays for npub-only onboarding (2026-12-04):**
the fresh Dev account completed onboarding without kind-0 profile or kind-3
follow events, but its Inbox health showed only `relay.eu.whitenoise.chat`.
The discovery fallback selected both White Noise defaults, while pinned
MarmotApp's automatic Inbox creation persisted only its first recommended
relay. Added an account-scoped Rust host operation, strict IPC allowlisting,
preload bridge, and extension retry behavior that set and publish the selected
full default list when discovery found no user declaration. Known user relay
lists still use the existing republish operation; a failed publication remains
retryable from Account settings and does not block sign-in. Session and bridge
regressions pass, as does the targeted Rust parser test, wasm codec check,
Rust sidecar build, TypeScript typecheck, and integrated desktop production
build including packaged-module verification. The isolated Dev endpoint stopped
responding before the updated two-relay path could be verified live, so that
check and the remaining release gates are still open.

**Persist unavailable Welcome retry markers across restarts (2026-12-04):**
when Rust rejects a queued Welcome because its outbound copy is missing, the
sidebar already explains the condition and suppresses Retry for the current
session. That suppression used to disappear on disconnect, allowing the same
durable stale row to raise the same failure after restart. It now stores exact
unavailable Welcome IDs under the active account's extension-storage key,
restores them when rendering invitation status, and prunes each marker once
Rust no longer returns that pending row. Other accounts and Welcome IDs remain
unaffected. The full companion `npm test` suite, focused account-session and
invitation tests, syntax check, and production companion package build pass.
This does not repair MarmotApp's stale durable row or prove normal retry and
recipient receipt in Dev; those live Welcome gates remain open.

**Live Dev verification of both default Inbox relays (2026-12-04):** launched a
new isolated profile at `/tmp/ncc-browser-release-dev-20261204b`, registered
the authorized disposable automation identity, and connected a fresh browser
identity that had no profile or follow metadata. Onboarding displayed one
“Setting up your secure account…” progress message, then completed at “No chats
yet” without profile/follow inputs. The Account Inbox check reported both
`relay.eu.whitenoise.chat` and `relay.us.whitenoise.chat` Healthy, with 2 of 2
Inbox relays answering and no account-declaration mismatch warning. The
renderer console was empty. This verifies the previously unverified full
default relay declaration in the live Dev onboarding path. It does not close
Welcome receipt/retry, relay outage recovery or per-relay publish convergence,
multi-voter paging, or populated-chat UI review.

**Integrated build and full root tests after default Inbox verification
(2026-12-04):** the current branch passes `npm run build`, including the
White Noise 0.1.25 package, all five generated-WASM codec tests, optimized
MarmotApp sidecar, both TypeScript projects, Electron bundles, and the
packaged-module verifier. The full root `npm test` suite also passes with
loopback and outbound network access: 124 files passed, 5 skipped; 1,163 tests
passed, 6 skipped. An initial default-sandbox run could not bind local
`127.0.0.1` test servers (`listen EPERM`) and timed out network-dependent
tests; rerunning with the approved network permissions passed. Passing builds
and tests do not close the remaining live Welcome, relay-recovery/convergence,
multi-voter, and populated-chat visual gates.

**Cross-device identity gate inventory (2026-12-04):** checked the shared
project-local Android toolchain and `~/Android` for a running emulator and an
already-built White Noise APK. The AVD is configured, but `adb devices` reports
no attached/running emulator, and no White Noise APK is present in the workspace
or Android SDK directory. No Android source or build was changed on this
desktop-only branch. The requested same-account Nostr/Marmot identity check
between White Noise on Android and the NCC Browser sidebar remains open until
the emulator is running with an installable White Noise build. The temporary
Dev browser and its test identity were stopped and removed after the separate
desktop onboarding verification.

**Two-profile Welcome receipt and direct-chat smoke check (2026-12-04):**
started two isolated NCC Browser Dev profiles using disposable accounts. Both
accounts completed npub-only onboarding with the single secure-account progress
indicator. From the sender, entering the receiver npub and choosing Start chat
created an encrypted-chat attempt; the receiver then displayed a new group
invitation, confirming that the default Inbox relays delivered it. The receiver
invitation remains pending confirmation. The sender subsequently showed
`group_id_hex must be a 64-character hexadecimal group id` while opening the
new chat, so this does not verify a usable populated direct-chat UI and exposes
a direct-chat creation/opening regression that must be fixed before release.
Profiles were isolated in `/tmp`; Android identity parity, Welcome retry,
relay outage/recovery and per-relay publication convergence, multi-voter
pagination, and populated-chat UI review remain open.

**Compatibility direct-chat group-ID validation (2026-12-04):** the
compatibility group handle's canonical ID is its 32-byte `created.id`; its
snapshot is an object. The adapter now reads only `created.id`, converts it
with the shared byte-to-hex helper, and validates exactly 32 bytes before
invoking the host. A regression fixture uses the real handle shape and a
deliberately non-byte snapshot. The focused session regression and full
companion suite pass, as do the companion package build and generated-WASM
codec checks. This is a compatibility-path guard, not a confirmed fix for the
live error: the recorded two-profile run received an invitation after starting
the chat, then showed the same validation error on the sender's Rust-backed
`start_direct_conversation` path while opening the conversation. The malformed
Rust-backed value has not been localized; a live rerun with IPC call attribution
is required before this direct-chat release gate can close.

**Log failed extension API method names without call data (2026-12-04):**
Electron's `ext:invoke` rejection log omitted which extension operation failed,
making the Rust-backed `group_id_hex` error ambiguous among chat creation,
refresh, and opening calls. The IPC boundary now logs the extension and method
identifiers on failure while deliberately excluding arguments, which can carry
account and message data. The Node TypeScript project and `git diff --check`
pass. This is diagnostic support only; the malformed Rust-backed call remained
unidentified pending the live two-profile rerun below.

**Fix and live verification of Rust-backed direct chat (2026-12-04):** the
sidecar had required every `group_id_hex` to encode exactly 32 bytes. That is
the Nostr transport group ID size, not MarmotApp's opaque MLS `GroupId`; the
runtime's OpenMLS-created group IDs commonly encode 16 bytes. The parser now
accepts non-empty, even-length hexadecimal group IDs up to 1 KiB, preserving a
bounded IPC input while passing the exact bytes through to MarmotApp. Rust
regression coverage checks both 16-byte and 32-byte IDs plus malformed and
oversized values; the focused `ncc-marmot` test passes. A fresh two-profile
NCC Browser Dev run then opened the sender's direct chat without the previous
parse error, delivered the authenticated invitation to the receiver, accepted
it, and exchanged encrypted messages in both directions. Both profiles
completed npub-only onboarding using the simple progress indicator and default
Inbox relays. The receiver renderer console had no errors reported; both panels
rendered the accepted chat and messages. This closes the direct-chat
creation/opening and Welcome acceptance gates for this two-account desktop
case. Android identity parity, relay outage/recovery and
per-relay publication convergence, multi-voter pagination, broader populated
chat visual review, and other listed cases remain open.

**Populated chat visual review follow-up (2026-12-04):** inspected the
populated sidebar chat list and conversation at the panel's narrow viewport.
The flat chat rows, dark canvas, rounded message bubbles, and floating compose
control follow the mobile layout direction and avoid bounded white cards. The
conversation did retain a green account-connected success message beneath the
message list, unlike the mobile reference, and the banner consumed persistent
space. Informational success messages now clear after five seconds; errors and
warnings remain until replaced. `node --check panel.js` and `git diff --check`
pass. A fresh Dev visual check of the transient behavior remains open. A later
Dev restart also logged Marmot `RuntimeBusy` and the sidecar exited; its cause
and recovery behavior must be understood before release. Android identity
parity, relay outage/recovery and per-relay publication convergence, and
multi-voter pagination remain open release gates.

**Transient success-message live check (2026-12-04):** built and launched a
separate NCC Browser Dev profile at 380 px with a disposable automation agent
and a development-only signer. `extension_panel_read_page` confirmed the panel
uses the narrow layout. Starting account connection displayed only
“Setting up your secure account…” as intended; after about 30 seconds it was
still in progress, so the connected state and five-second success-message
expiry could not be checked. The extension renderer console and main browser
console returned no entries. This run did not report `RuntimeBusy`, but the
incomplete onboarding means it does not establish Marmot runtime health or
resolve the earlier exit. Prior RuntimeBusy investigations in this plan found
an orphaned `ncc-marmot` process holding the advisory lock; stopping the stale
Dev owner cleared it. An empty `.marmot-runtime.lock` file alone is not
evidence of a stale lock and must not be deleted. Reproduce with a completed
connection before changing runtime lock handling. Relay outage/recovery and
per-relay convergence, multi-voter pagination, and Android-to-desktop identity
parity remain release gates.

**Bound Marmot RPC waits and restore onboarding retry (2026-12-04):** the
isolated Dev check stayed on the generic setup progress after its first
connection attempt. Inspection showed two linked failure modes: native
MarmotApp RPC requests had no response deadline, and `connect()` suppressed
errors whenever an incomplete account snapshot already existed, leaving the
progress state active and hiding both Connect actions. Native requests now
time out after two minutes; a stalled request shuts down its sidecar before
the next attempt so retry cannot overlap a possibly mutating runtime. Startup
timeout now terminates the unready child, including a forced-kill fallback.
When account setup fails with a pending snapshot, the sidebar preserves the
account reference for resume, returns to a generic connection error, and
restores the Connect action; Rust error details remain hidden. Focused timeout
and relay tests pass (9 tests), as do the full root suite (1,165 passed, 6
skipped), TypeScript checks, panel syntax check, and integrated release build
with packaged-module validation. A live Dev rerun of timeout/retry recovery is
still required; relay recovery and convergence, Welcome receipt/retry, media
boundaries and previews, multi-voter pagination, and broader populated-chat
visual gates also remain open.

**Successful single-owner onboarding and transient-message Dev check
(2026-12-04):** reran the current build in a new isolated desktop profile with
one Dev owner, a disposable browser signer, and a disposable automation agent.
At the 380 px panel width, connecting completed without kind-0 or kind-3
metadata and without exposing onboarding steps. The panel moved from its one
generic “Setting up your secure account…” line to the connected empty-chat
state and briefly showed the account-connected confirmation. A follow-up read
after six seconds confirmed that confirmation had cleared; the connected state
remained. Extension renderer logs and main browser logs were empty, and this
single-owner connection did not reproduce `RuntimeBusy`. This closes fresh
npub-only onboarding and the transient success-message behavior for this
desktop Dev run. It does not exercise a stalled RPC or retry after timeout.
The paired Android/NCC same-account identity/device-link gate is already
verified in §8; the remaining next-minor live gates are relay
outage/recovery and publication convergence, Welcome receipt/retry, media
boundaries and previews, multi-voter pagination, and populated-chat visual
review.

**Execute the pinned Rust poll cursor regression with Clang (2026-12-04):**
the earlier pinned `storage-sqlite` test attempt failed at link time under the
default toolchain, leaving only source-level evidence. With Clang 23 and
`CFLAGS=-fPIC`, the exact pinned test
`app::timeline::tests::poll_votes_page_by_vote_time_then_voter_with_an_exclusive_cursor`
now compiles, links, and passes. It checks five distinct voter rows, equal
timestamps, three exclusive cursor pages, and rejection outside the supported
page-size range. The NCC sidecar's `poll_vote_cursor_requires_a_complete_timestamp_and_hex_pubkey_pair`
test passes, and the sidebar's focused `mobile-poll-votes.test.mjs` suite passes
all cases. This closes the pinned storage and local adapter/IPC contract checks;
it does not exercise the live Rust runtime bridge or show multiple voters over
multiple pages in the Dev UI. Keep the live poll pagination gate open.

**Retry retryable relay setup during automatic onboarding (2026-12-04):** a
fresh isolated Dev profile reached the generic retry state with a Rust
`Relays / RetryableFailure` step and actions `Retry`, `EditDiscoveryRelays`,
and `CancelOnboarding`. The extension's automatic onboarding handled relay
edits but omitted the Rust `Retry` action, so it surfaced a recoverable
transport failure instead of resuming setup. The session now invokes `Retry`
for retryable relay setup and resumes the normal Rust onboarding loop; a
regression models the failed relay step and successful retry. All 89
MarmotApp-session tests pass, and `npm run build` passes including WASM codec
checks and packaged-module verification. The follow-up Dev process restarted
without an extension panel open; the available automation could inspect but
not reopen the panel. Live completion after retry remains unverified. This
fix does not close the separate Welcome, relay outage/convergence, media,
multi-voter UI, or populated-chat visual gates, so it does not make the branch
ready for a patch release.

**Complete the relay retry path from a thrown Rust onboarding call (2026-12-04):**
a second fresh Dev account reached `Relays / NeedsInput` with both `Retry` and
relay-edit actions. The previous loop selected `Retry` repeatedly while a
selected user/default relay list could be applied. On a thrown Rust
`runOnboarding` call the host now refreshes the account-bound snapshot; when
Rust offers relay edits it returns that state to the automatic relay-selection
path, which applies the selected lists before considering a generic retry.
Generic `Retry` remains bounded for steps that do not offer a relay edit. The
MarmotApp-session suite passes (89 tests), and the integrated production build
passes. On Dev, the same isolated account resumed from its pending state to
“No chats yet” with only the generic secure-account progress line shown. Rust
reported an incomplete Inbox discovery step, then continued device setup; it
did not block connection. Temporary console tracing was removed. This verifies
recovery to a connected chat list, but does not close per-relay Inbox health,
outage/recovery, Welcome receipt/retry, media boundaries, live multi-voter
pagination, or populated-chat visual gates.

**Full-suite verification and blocked Welcome retry attempt (2026-12-04):**
the latest branch passes the full root `npm test` run: 125 files passed, 5
skipped; 1,165 tests passed, 6 skipped. A new isolated two-profile attempt
could not reach invitation creation because the sender's first fresh-account
onboarding and same-account retry both timed out into the generic Connect
retry state. No Welcome was sent or retried in this attempt. The renderer
reported no additional error detail; the Dev processes were stopped and the
disposable profiles removed. Keep Welcome retry/receipt open and diagnose the
environment or Rust onboarding timeout before spending another live run on
the invitation flow.

**Bound relay onboarding retries and repeat two-profile Dev flow (2026-12-04):**
one Connect attempt now makes at most two Rust `run_onboarding` calls when a
relay retry is needed, with a single automatic Rust `Retry` between them. If
the second call still fails, the saved onboarding account returns to the
existing generic Connect retry path instead of continuing another blind retry
cycle. A regression verifies two Rust runs and one retry action; all 90
MarmotApp-session tests pass. The integrated desktop build passes, including
White Noise Companion 0.1.25, five WASM codec checks, the optimized MarmotApp
sidecar, both TypeScript projects, Electron bundles, and packaged-module
verification. The latest full root suite also passes (125 files, 5 skipped;
1,165 tests, 6 skipped).

In two isolated `/tmp` NCC Browser Dev profiles, both new local identities
completed npub-only onboarding without profile/follow input. The sender opened
a direct chat, the receiver got and accepted the invitation, and the receiver
displayed the sender's encrypted test message. Both extension renderer logs
had no errors. This closes live fresh-account onboarding and the two-profile
Welcome acceptance/direct-chat smoke case; it does not reproduce the earlier
stall or prove recovery from a real Rust timeout. Welcome redelivery after a
failed send, relay outage/recovery and per-relay publication convergence,
media boundary/preview edges, live multi-voter pagination, and populated-chat
visual review remain open release gates.

**Clear stale attachment-selection notices after a valid selection (2026-12-04):**
a live Dev attempt selected a 25 MiB + 1 byte text file and confirmed the
expected size-limit notice. Selecting a valid 25 MiB file added its composer
chip but left that previous notice visible. `addAttachments` now clears only
the two attachment-selection notices when a later selection is accepted, while
preserving unrelated composer errors; a focused regression covers rejected,
boundary-valid, and unrelated-error states. The focused attachment test,
panel syntax check, `git diff --check`, and integrated `npm run build` pass.
The repeat live UI check could not reach composer state: the fresh Dev instance
reported relay connection failures during account onboarding. Keep this live
notice-clearing check and the media preview edges open; this change does not
close the media release gate.

**Companion regression suite after attachment-notice fix (2026-12-04):** the
full `extensions/white-noise-prototype` `npm test` suite passes after the
notice-clearing change, including its onboarding pretests and all companion
operation, UI projection, media, and retry suites. This updates automated
regression evidence only; the live attachment-selection check and the other
listed live release gates remain open.

**Harden media cache pruning against invalid byte metadata (2026-12-04):** the
initial cache total treated missing or invalid entry sizes as zero, but eviction
subtracted the raw value. A malformed size could turn the running total into
`NaN` and bypass the byte-limit stop condition. Eviction now subtracts the same
validated positive safe-integer size used by the total. A regression combines
an invalid-sized entry, an oversized dormant URL, and a visible URL; the
malformed row is removed without poisoning the total or evicting the visible
entry. The focused lifecycle suite and full companion `npm test` pass. This
closes a defensive cache-accounting bug, not the live attachment boundary or
preview verification gate.

**Repeat clean Dev onboarding and exact media-size boundary (2026-12-04):**
a new physical `/tmp` Dev profile connected an npub-only local identity without
kind-0 or kind-3 metadata and reached the chat list after about 20 seconds. A
self-only “Note to self” group was created; the exact 25 MiB text fixture was
accepted into the composer and displayed as `25.0 MB`. The file was not sent.
The automation upload call reported loading the 25 MiB + 1 byte fixture, but
the sidebar showed neither a chip nor the expected rejection notice, so this
run cannot distinguish a large-file automation limitation from the UI path.
Keep over-limit rejection and post-rejection notice clearing open for a
reliable live picker run; the exact-limit acceptance itself is verified.

**Pinned Welcome retry source audit and integrated build (2026-12-04):** the
exact locked MarmotApp revision was inspected at
`fe6af0de1dfd907494d43b33c4ad2430275253fb`. Its retry path deliberately loads
the exact engine-retained outbound Welcome; a missing/withdrawn sent record is
refused and cannot be reconstructed or safely re-published by the sidebar.
The existing panel suppresses repeated retries for that terminal response and
asks the user to check with the recipient before sending a new invitation.
There is no additional host-side repair operation to integrate for this state;
live receipt and normal retry behavior remain release verification gates.
After the media cache accounting fix, the integrated desktop `npm run build`
passes, including companion 0.1.25 packaging, five generated-WASM codec tests,
MarmotApp sidecar compilation, both TypeScript projects, Electron bundles, and
packaged-module verification.

**Populated self-chat visual check and Dev runtime owner (2026-12-04):** the
previously open Dev process was still running against the same isolated
`/tmp/ncc-browser-refactor-visual-20261204d` profile when a second Dev owner
was launched. The second process consequently received `RuntimeBusy` and its
Marmot sidecar exited. Stopping the stale owner cleared the lock conflict; the
current Dev process then connected the same disposable npub-only account and
created a self-only “Note to self” group. A sent test message rendered in the
populated conversation with a dark canvas, right-aligned filled bubble, and
floating composer, without bounded white cards. At this run's 280 × 410 px
sidebar viewport the message bubble aligned to the right (`alignSelf: flex-end`)
and used `rgb(38, 38, 38)`. This confirms the populated self-chat presentation
at a narrow viewport and explains this `RuntimeBusy` recurrence as two Dev
owners sharing one profile. Received-message geometry, the planned 380 px
layout, Welcome receipt/retry, relay outage/recovery and per-relay publication
convergence, media edge cases, and live multi-voter pagination remain open.

**Repeat live attachment limit check at 380 px (2026-12-04):** a fresh
single-owner Dev profile first returned to the generic Connect retry state,
then completed npub-only onboarding on the next attempt. In a self-only group,
the exact 25 MiB file appeared in the composer as `25.0 MB`, and a small text
file was accepted. The 25 MiB + 1 byte fixture was submitted twice through the
Dev `extension_panel_upload_files` bridge (including an explicit
`attachmentInput` target); the bridge reported loading it, but the composer
showed neither a chip nor a rejection notice. Because that automation result
does not prove the browser delivered the large file's change event to the
extension, this is inconclusive for real file-picker rejection. No rejection
notice was visible before the subsequent small-file selection, so this run
also cannot verify clearing a stale notice. Keep over-limit picker rejection
and notice clearing open; exact-limit acceptance at 380 px is confirmed.

**Populated two-account sidebar visual and message check (2026-12-04):** two
isolated Dev profiles completed npub-only onboarding (each required one retry
after a generic Connect failure, with no profile metadata required). The sender
started an encrypted direct chat, the recipient accepted its invitation and
replied, and the sender's conversation updated live. At 380 × 410 px, the
Chats tab rendered a flat dark conversation row with avatar, timestamp, and
preview; Settings showed the dark mobile-derived hierarchy with flat grouped
rows and no bounded white cards. In the conversation, the received message had
`alignSelf: flex-start` on a 380 px transcript. Both renderer logs had zero
errors. This closes the populated direct-chat and narrow sidebar visual check
for this case; broad Phase 8 parity is still open. Welcome redelivery after
failure, relay outage/recovery and truthful per-relay convergence, media
rejection/preview edge cases, and live multi-voter pagination remain release
gates, so the patch-release gate is not yet met.

**Keep account-backed chat language runtime-neutral (2026-12-04):** replaced
MarmotApp-specific composer placeholder and delivery feedback with the same
plain `Message` composer and outcome-focused copy used elsewhere. Delivery
states still distinguish pending, unknown, sent-but-not-saved, and confirmed
outcomes without naming the backend. `npm test` passes for the companion suite,
and the integrated desktop `npm run build` passes, including WASM codec tests,
MarmotApp sidecar staging, TypeScript checks, Electron bundles, and packaged
module verification. This does not close the live Welcome retry, relay
outage/recovery and per-relay convergence, media rejection/preview, or live
multi-voter pagination release gates; the patch release is not yet ready.

**Keep Rust and compatibility media limits aligned to their own contracts
(2026-12-04):** a follow-up source audit corrected an earlier conflation of the
legacy/WASM upload limit with the Rust account path. `ncc-marmot` bounds the
base64 IPC media request to 25 MiB of plaintext, while the pinned MarmotApp
runtime also exposes a separate file-backed transfer API. The compatibility
WASM uploader's 25 MiB bound applies to ciphertext, so its composer allowance
must subtract the 16-byte authentication tag. The picker and send preflight
now choose the corresponding limit by backend: Rust account chats retain the
full 25 MiB plaintext allowance, and compatibility chats reject files whose
encrypted payload would exceed 25 MiB. Tests cover both backend boundaries and
verify an over-limit compatibility file is rejected before it is read or sent.
The focused attachment/session suites, full companion `npm test`, and
integrated desktop build pass. Live sends at the limits and media previews
remain open release checks.

**CI and release verification toolchain (2026-12-04):** the root
`test/extension-registry.test.ts` packages the White Noise companion, which
builds the Rust WASM package and requires `wasm-pack`, the `wasm32-unknown-unknown`
target, clang, and binaryen. The dedicated WASM packaging CI job installed
these tools, but the main test job and the release `verify` job did not; both
failed at the packaging test with `wasm-pack: ENOENT`. Added the same toolchain
setup to both jobs. The focused registry suite passes (21/21), the full root
suite passes with local network/listener permissions (1,154 passed, 6 skipped),
and typecheck and lint pass. This repairs CI/release verification setup; it
does not close the live relay-recovery, Welcome retry, media-preview, or poll
pagination gates above.

**Relay timeout evidence scoped to its runner (2026-12-02):** the later
mainline investigation for PR #60 traced one automation-only
`ETIMEDOUT`/`ENETUNREACH` result to a Codex process with network access
disabled; the same White Noise relays connected from a network-enabled runner,
and the separate two-account Dev flow completed Welcome acceptance and a
message exchange. Do not treat that specific automation timeout as evidence
of a relay-client defect. The earlier Electron-host timeout recorded above is
not automatically closed by this result: verify relay failure and recovery in
a network-enabled NCC Browser Dev process, with truthful per-relay publication
outcomes, before closing that release gate.

**Fresh isolated Dev onboarding after delayed relay startup (2026-12-04):**
launched the latest source build with an empty physical profile at
`/tmp/ncc-refactor-dev-IyFIW1` and opened the companion at 380 px. The first
Connect attempt occurred before the browser's local Nostr identity had been
generated and returned `No Nostr identity is configured`; generating a
disposable local identity in the isolated profile and retrying Connect started
the generic “Setting up your secure account…” progress state. The host logged
repeated connection failures for `relay.damus.io`, while the extension
renderer logs remained empty. Before the Rust onboarding call's 120-second
timeout, the panel reached “No chats yet” and exposed “Set up
invitations”; it did not remain stuck in progress or expose step-by-step
onboarding. This verifies eventual npub-only completion under this profile's
slow relay startup, but does not prove a Welcome failure-and-retry cycle,
outage/recovery, or truthful per-relay publication convergence.

**Recheck upstream Welcome recovery contract (2026-12-04):** inspected
`marmot-app/src/client/mod.rs` at the latest available upstream MDK commit
`8c1f6d6dbb51f9a13447fd323ad433c8c5ee327d` (PR #3993). Its public
`redeliver_welcome` still delegates to the runtime's stored-outbound-Welcome
path and clears the pending handle only after relay acceptance. It does not
reconstruct or sign a replacement Welcome if that sent record is missing.
Therefore the extension's current behavior—hide Retry for terminal delivery
states, fail closed on a missing retained copy, and tell the user to check with
the recipient before sending a new invitation—matches the available Rust API;
there is no safe extension-side resend workaround. Keep the failed-send retry
gate open for a live normal retry/receipt case and an upstream API change for
the terminal missing-copy case.

**Re-run branch CI after the upstream API audit (2026-12-04):** CI run #840
for commit `6fba185178ad5611629fdbceca16d575070ff1a2` completed successfully.
Both the root job (typecheck, lint, full test suite, Electron build, packaged
module verification) and the cold White Noise companion-package job passed.
This confirms the pushed branch is build- and regression-clean at that commit;
it does not close the live Welcome retry/receipt, relay outage/recovery and
per-relay convergence, media boundary/preview, or multi-voter pagination
gates. Keep the patch-release gate open until those user-facing release checks
are verified.

**Fresh Dev account and default Inbox relay check (2026-12-04):** in the
isolated `/tmp/ncc-browser-refactor-dev-20261204` profile, generated a
disposable browser identity and connected it through the current 380 px
sidebar. Setup remained on the single generic progress line during startup,
then reached “No chats yet” after restarting the Dev process; the extension
renderer console was empty. On the Account settings page, the Rust-backed
Inbox check reported `relay.eu.whitenoise.chat: Healthy` and
`relay.us.whitenoise.chat: Healthy`, with 2 of 2 relays answering. Republished
the disposable account's Inbox declaration to both relays and repeated the
check; both still reported Healthy. This verifies npub-only onboarding and
the healthy default-relay read/republish path in Dev. The account had no chats
or pending Welcome, and this run did not induce an outage; recovery, normal
Welcome receipt/retry, and truthful per-relay publication receipts remain
open release gates.

**Make Inbox declaration success copy match the Rust acknowledgement contract
(2026-12-04):** a fresh Dev account showed the account settings page reporting
two healthy Inbox relays and successfully republishing its declaration. Source
inspection of the pinned MarmotApp implementation confirms the publish call
requires one acknowledgement for the event, while its public return value is
only `AccountRelayListStatus`; it does not identify which configured relay
acknowledged. The previous sidebar message listed every configured relay as a
recipient. It now says the declaration was updated and at least one relay
acknowledged it, then suggests checking relay health if invitations do not
arrive. A focused regression test verifies the copy does not claim every
relay accepted it. The full companion suite, root lint, and integrated desktop
build pass. A fresh Dev UI pass on the changed wording then succeeded using the
isolated profile `/tmp/ncc-browser-refactor-mcp-20261204` and the authorized
throwaway automation agent. At 380×932, the account settings view showed the
new acknowledgement copy after republishing Inbox relays. A follow-up health
check reported both default Inbox relays healthy and no pending invitations;
the renderer console was clean. This verifies the healthy path and visible
copy only. Per-relay convergence and outage/recovery behavior remain open.
CI run #843 on commit `949fde217eaab051695ab86c259c2f3e3021f2a4` passed both
jobs, including the full root test/build job and the cold companion package
job. CI confirms the code and packaging checks; it does not close the other
live release gates. CI run #844 on commit
`34a451cc7b4b83b3a7b9c93368c242925b6970ed` also passed both jobs. Run #845 on
the current PR head `305146c6a1dc9f213f7d6275fa4ab1d3b5781ebb` passed both jobs
as well. The live UI check above used the clean profile's automation agent
registration; its temporary Dev browser session is stopped after verification.
Other live release gates remain open: Welcome receipt and retry, relay
outage/recovery and per-relay convergence, media boundaries and preview, live
multi-voter pagination, and Android-to-desktop identity parity.

**Do not auto-accept unknown device discovery (2026-12-04):** the isolated
Dev account reached a `SingleDevice / NeedsInput` snapshot because the
discovery query to `relay.damus.io` was unreachable, while both configured
White Noise relays had passed their onboarding checks. The automatic action
selection previously chose `ContinueAnyway` before `EditDiscoveryRelays`,
which could silently acknowledge an unknown device state and bypass the
explicit confirmation required by the UI. It now tries the configured
discovery relay set and retries the SingleDevice check once, but never
automatically accepts `ContinueAnyway`. If discovery remains unknown,
onboarding returns through the generic retry path. The focused Marmot session
suite passes (92 tests). After rebuilding and restarting the isolated Dev
profile, the saved account completed onboarding and the panel reached “No
chats yet”; the renderer console was empty. Its persisted snapshot reports
SingleDevice Passed, discovery NoneFound and complete, and no acknowledgement
timestamp. This verifies the safe no-other-device path after the earlier
unreachable lookup without confirming Continue anyway. It does not repeat the
paired Android/NCC identity, device-link, and selected-history check already
passed in section 8. Basic Welcome receipt/acceptance is verified in the
reconciliation below; failed-send retry, relay outage and convergence, media
previews/boundaries, live multi-voter pagination, and broader populated-chat
visual review remain follow-up checks.

**Release-check reconciliation after PR #60 (2026-12-04):** the separate live
two-account Dev run recorded above verified that the invitee saw and accepted
the pending Welcome, joined the group, and exchanged a message over the real
White Noise relays. Treat basic Welcome receipt/acceptance as closed; the
broader 3+ member, outage-during-invite and administration-race cases remain
outside that verification. The earlier relay connection timeout attributed
to restricted sandbox networking is also not an NCC relay defect. New
automated coverage verifies cursor-paginated poll voter accumulation and retry
after a failed page, plus relay subscription recovery after repeated closures
with 1 s then 2 s backoff. The full companion suite passes with these tests.
They do not close the remaining live Dev checks: outage/recovery and per-relay
publication convergence, media preview/boundary coverage, multi-page voter UI,
and populated-chat visual review remain open. Per the user's release direction,
cut patch 0.48.8 after the current PR head passes CI and is merged; track the
open checks as follow-up work and keep the companion labeled experimental.

**Patch release shipped (2026-12-04):** v0.48.8 has since been published from
`b98370f5d760c98d4fd701ca897cb6c08ae988c0`. The GitHub release and its
cross-platform artifacts are available, and the release workflow completed
the companion, Nostr, and Zapstore publication steps. The checks listed above
are follow-up work for the next minor release, not blockers for v0.48.8. Keep
the next-minor focus on live relay outage/recovery and honest per-relay
convergence, media boundaries and previews, the multi-page voter sheet, and
the populated-chat UI review; retain the companion's experimental label.

**Connected sidebar hierarchy recheck (2026-12-04):** rebuilt and launched
the released source in the authorized disposable Dev account profile, opened
the connected chat home and Settings at 380×932, and captured both surfaces.
Chat home retains the dark mobile canvas, unboxed Chats/Archived/Groups tabs,
folder/search actions, and floating compose. Settings shows the account
identity row and grouped dark settings rows without bounded white cards. The
profile has no published kind-0 metadata, so the UI uses a neutral account
label and shortened npub; connection does not wait for profile information.
This profile has no chats, so this check does not replace the populated-chat
visual check recorded above.

**v0.48.8 post-release attachment picker hotfix (2026-12-04):** Dev
verification exposed a missing `selectAttachmentsWithinBudget` import in the
Marmot/Rust sidebar composer. Selecting an attachment threw a renderer
`ReferenceError`, blocking all attachments on this route. The import is now
wired and a static regression test ensures the import and handler call remain
connected. In the isolated Dev account, an exact 25 MiB disk file staged
successfully. A 25 MiB + 1 byte `File` injected into the real change handler
was rejected with the normal size-limit message; a subsequent valid file
cleared the error and staged. The over-limit `File` was generated in the
renderer because CDP did not populate the OS file input with that larger disk
fixture. No attachment was sent, and the renderer console stayed clean. The
full White Noise companion test suite and integrated desktop build pass. This
is a user-visible v0.48.8 defect and should ship as a v0.48.9 hotfix once the
PR checks pass. The remaining relay convergence/outage, media preview, voter
pagination, and broader populated-chat visual checks stay as next-minor gates.

**User-reported v0.48.8 account connection failure still open (2026-12-04):**
user reports the sidebar displays “Check your connection and choose Connect
account to retry.” Switching to another signer let setup start, but the same
failure recurred. This remains a patch-release blocker; do not ship v0.48.9
until the actual bootstrap exception is identified and the failing account can
connect or recover. The UI maps every bootstrap exception to this same message,
while the extension console logs the underlying `[white-noise] account
onboarding failed:` error. The isolated Dev profile used for prior release
checks does not reproduce it: both saved external-signer accounts have ready
onboarding snapshots and the active account connects. Await the matching
console error from the failing profile, then reproduce the affected account
path before selecting a fix. Do not infer a relay outage from the user-facing
copy.

**Resolve the v0.48.8 account connection blocker (2026-12-04):** captured the
failing live sidebar's renderer warning while retrying Connect account:
`Relay host is not permitted by this prototype: nostr-01.yakihonne.com`. The
hostname came from the saved Chat relays setting, so changing signers did not
change the failure. Two independent hardcoded host allowlists caused it: the
extension validated the setting during both connect and save, and the native
Marmot service validated it again before configuring the sidecar. Removed both
hostname lists. Relay inputs still require valid `wss://` URLs and reject
embedded credentials and fragments; the existing one-to-eight relay bound
remains. Added tests showing arbitrary secure hosts, ports, and paths pass at
both layers and insecure or malformed values remain rejected. On the rebuilt
isolated Dev profile, saving the formerly rejected Yakihonne relay now succeeds
and no relay rejection is logged. The full companion suite, focused native
relay tests, and integrated desktop build pass. The account bootstrap blocker
is identified and fixed on PR #67; the patch release still waits for branch CI
and a fresh release-build verification before tagging v0.48.9.

**Repeat account bootstrap with the saved custom relay (2026-12-04):** after
saving `wss://nostr-01.yakihonne.com` in the disposable Dev profile, restarted
the rebuilt browser and opened the companion again. It restored the same
signer, showed the generic setup progress line, and reached “No chats yet.”
The extension console had no onboarding or relay errors. This verifies the
previously failing initial connection path with the saved custom relay after
the extension and native relay checks were removed. No message was sent.

**v0.48.9 release published and current upstream send API check (2026-12-04):**
tag `v0.48.9` points to merge commit `e4d3760a`; release workflow `47245956116`
passed verification and all platform/companion build jobs. GitHub published
[Nostr Navigator v0.48.9](https://github.com/imattau/ncc-browser/releases/tag/v0.48.9)
with 23 assets, including the companion extension and desktop/Android builds.
At the time of this update the Nostr and Zapstore publication jobs were still
running. The active refactor branch is pushed through `1a27bf67`. A read of
upstream MarmotApp `master` at `9ebccc511fa01b2541ea291a21ecf6036194064c`
confirms its public `SendSummary` still contains aggregate `published`,
message IDs, and accept / maintenance dispositions only. It exposes no
per-relay publication receipts; keep the convergence gate open until a unified
Rust API supplies them and do not infer relay convergence from aggregate send
status.

**v0.48.9 publication completion (2026-12-04):** release workflow
`47245956116` completed successfully, including GitHub Release, Android
Zapstore, and Nostr/npack publication. The GitHub Release exposes 23 assets.
This closes the v0.48.9 publication work; the remaining live relay,
Welcome-retry, media-preview, multi-voter, and populated-chat checks are
next-minor work, not conditions for the completed patch release.

**Populated-chat Dev profile follow-up (2026-12-04):** the isolated media
profile `/tmp/ncc-browser-refactor-media-20261204a` reopened and completed
account setup, but its sidebar showed “No chats yet.” The retained sender
profile `/tmp/ncc-refactor-sender-2026-12-03` was launched, but its companion
panel could not be inspected because the shared automation client returned
HTTP 401 for that profile's different agent credential. The Dev process was
stopped and both profiles were preserved. This does not establish whether the
sender profile has chats; continue the populated-chat/poll/media review with a
Dev profile and automation credential that are paired.

**Persist retry state for partial media attachment failures (2026-12-04):**
the message attachment row now keeps an accessible status when one or more
downloads or decryptions fail, and labels its action `Retry attachments`.
Retrying still downloads through the existing account-bound Rust operation;
success clears the warning and restores `Reload attachments`. The focused
attachment component test and full companion suite pass, as do the panel
syntax check and integrated desktop build with packaged-module verification.
This closes the source-side retry-copy gap, but live media boundary and preview
behavior still require a populated Rust-backed conversation in Dev.

**Repeat live account connection failure after the relay-allowlist fix
(2026-12-04):** retried Connect account in the user's live NCC Browser profile.
The renderer logged `Secure account setup did not finish. Try connecting
again.` This is the explicit `snapshot.ready === false` exit from
`ensureMarmotAppAccount`, after the automatic onboarding actions have stopped;
it is not evidence of a general transport failure. The source deliberately
does not auto-accept `ContinueAnyway` for an unresolved `SingleDevice` step.
Its focused scenario test shows that an unreachable device-discovery relay can
leave `SingleDevice / NeedsInput` after configured-relay retries and produce
this same error. That is now the leading explanation for the live failure, but
the live account's exact pending step was not observable: the error path clears
`marmotOnboardingPending`, and the progress-only UI hides the pending snapshot.
The existing 48.9 allowlist fix is a separate issue and does not address this
incomplete-onboarding state. Automatic review rejected navigating the address
bar for further diagnostics because it could not verify the target; no
alternate control path was used. Next: preserve a sanitized pending-step
diagnostic in the renderer log and offer a clear recovery path when device
discovery remains unknown, without silently confirming another device.

**Account setup recovery implementation (2026-12-04):** added sanitized
diagnostics for incomplete Rust onboarding snapshots and renderer logging for
the pending step/status/action names. If automatic retry leaves the
`SingleDevice` step unresolved, the sidebar now explains the device-linking
implication and asks before issuing `ContinueAnyway`; declining leaves setup
retryable. User-facing errors distinguish this confirmation from other
connection failures. Focused onboarding/settings tests, the full companion
suite, and the integrated desktop build pass. The live account's exact pending
snapshot could not be captured, and the updated source has not yet been
exercised in a Dev browser; validate that confirmation path in Dev before
closing the live reproduction.
