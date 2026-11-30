//! Native-only interop check for the Phase-6 cross-device identity gate
//! (REFACTOR_PLAN.md §8). This container has no Android SDK/emulator, so
//! this exercises the same underlying protocol a different way: a real
//! `marmot-app::MarmotApp` account (the same crate Android's MarmotKit
//! wraps over UniFFI) and this crate's own `engine_session` (what the
//! browser actually runs) are both driven for the *same* Nostr identity,
//! against an in-process relay, with no mocking of either side's own code.
//!
//! What this proves: both integration layers can take the same account
//! secret key and each independently produce a signed, working MLS
//! KeyPackage for it — the minimal fact the cross-device gate asks for.
//! What this does NOT prove: that marmot-app's device-pairing/device-roster
//! machinery (crates/marmot-app/src/client/device_{pairing,group,removal}.rs
//! upstream) would accept the browser's KeyPackage as a paired sibling
//! device — marmot-wasm's `engine_session` never calls into that layer at
//! all (see §8), and faithfully driving that protocol from outside
//! marmot-app needs more than this crate exposes. That remains open.

use std::sync::Arc;

use marmot_account::AccountHome;
use marmot_app::MarmotApp;
use nostr::prelude::{Keys, SignEvent, UnsignedEvent};
use nostr_sdk::prelude::MockRelay;

use crate::engine_session::{build_account_engine, complete_account_identity_proof, prepare_account_identity_proof};
use crate::WasmStubStorage;
use cgka_traits::engine::CgkaEngine;

/// Both sides build a real, working KeyPackage for the same Nostr identity:
/// `marmot-app` (what Android runs) and `engine_session` (what the browser
/// runs). A failure here means the two integration layers cannot even agree
/// on round-tripping the same account secret key, which would make the
/// cross-device gate moot before capability parity even enters into it.
#[tokio::test(flavor = "multi_thread")]
async fn marmot_app_and_browser_engine_both_produce_a_key_package_for_the_same_identity() {
    let relay = MockRelay::run().await.expect("in-process relay should start");
    let relay_url = relay.url().await;

    let keys = Keys::generate();
    let account_hex = keys.public_key().to_hex();
    let secret_hex = keys.secret_key().to_secret_hex();

    // Device "A": the real account/onboarding integration layer Android's
    // MarmotKit wraps over UniFFI, not anything this crate reimplements.
    let dir = tempfile::tempdir().expect("tempdir");
    AccountHome::open(dir.path())
        .import_account(&account_hex, &secret_hex)
        .expect("marmot-app should import the shared test identity");
    let app = MarmotApp::with_relay(dir.path(), relay_url.to_string());
    let mut device_a = app
        .client(&account_hex)
        .await
        .expect("marmot-app should open a client for the imported account");
    let device_a_key_package = device_a
        .publish_key_package()
        .await
        .expect("marmot-app should publish a fresh KeyPackage for its own account");

    // Device "B": the browser's own integration layer — engine_session.rs,
    // exactly as `marmot-entry.js` drives it, for the SAME identity.
    let storage = WasmStubStorage::default();
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .expect("system clock")
        .as_secs();
    let proof_json = prepare_account_identity_proof(&storage, &account_hex, now)
        .expect("engine_session should build an identity-proof request")
        .expect("a fresh account should always need a first proof signature");
    let unsigned = UnsignedEvent::from_json(&proof_json).expect("proof request should be a valid unsigned event");
    let signed = keys
        .sign_event(unsigned)
        .expect("the shared test identity should sign its own proof event");
    complete_account_identity_proof(&storage, &signed.as_json())
        .expect("engine_session should accept the signed proof");
    let mut browser_engine = build_account_engine(storage).expect("engine_session should build a real engine");
    let device_b_key_package = browser_engine
        .fresh_key_package()
        .await
        .expect("the browser engine should publish a fresh KeyPackage for its own account");

    assert!(!device_a_key_package.bytes.is_empty());
    assert!(!device_b_key_package.bytes.is_empty());
    // Each device's leaf carries its own randomly generated MLS signature
    // key, so the two KeyPackages are never byte-identical even for the
    // same account — this only confirms both sides actually produced one.
    assert_ne!(device_a_key_package.bytes, device_b_key_package.bytes);
}
