//! Native-only compatibility-engine interop check. The production browser
//! path uses `ncc-marmot`'s native MarmotApp sidecar; this test compares the
//! same high-level MarmotApp runtime used by Android with the separate
//! `marmot-wasm` compatibility engine, for the same Nostr identity and an
//! in-process relay.
//!
//! What this proves: both integration layers can take the same account
//! secret key and each independently produce a signed, working MLS
//! KeyPackage for it. This does not satisfy the Phase-6 cross-device gate.
//! What this does NOT prove: that marmot-app's device-pairing/device-roster
//! machinery (crates/marmot-app/src/client/device_{pairing,group,removal}.rs
//! upstream) would accept the browser's KeyPackage as a paired sibling
//! device — marmot-wasm's `engine_session` never calls into that layer, and
//! faithfully driving that protocol from outside marmot-app needs more than
//! this crate exposes. That remains open.

use marmot_account::AccountHome;
use marmot_app::MarmotApp;
use nostr::prelude::{Keys, SignEvent, UnsignedEvent};
use nostr_sdk::prelude::MockRelay;

use crate::engine_session::{
    build_account_engine, complete_account_identity_proof, prepare_account_identity_proof,
};
use crate::WasmStubStorage;
use cgka_traits::engine::CgkaEngine;

/// Both the Android-style MarmotApp runtime and the compatibility engine can
/// build a real KeyPackage for the same Nostr identity. Active browser
/// accounts use the MarmotApp sidecar; this test only covers the fallback.
#[tokio::test(flavor = "multi_thread")]
async fn marmot_app_and_compatibility_engine_produce_key_packages_for_the_same_identity() {
    let timeout = std::time::Duration::from_secs(20);
    let relay = tokio::time::timeout(timeout, MockRelay::run())
        .await
        .expect("in-process relay startup timed out")
        .expect("in-process relay should start");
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
    let mut device_a = tokio::time::timeout(timeout, app.client(&account_hex))
        .await
        .expect("marmot-app client startup timed out")
        .expect("marmot-app should open a client for the imported account");
    let device_a_key_package = tokio::time::timeout(timeout, device_a.publish_key_package())
        .await
        .expect("marmot-app KeyPackage publication timed out")
        .expect("marmot-app should publish a fresh KeyPackage for its own account");

    // Compatibility path only: engine_session.rs for the SAME identity.
    let storage = WasmStubStorage::default();
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .expect("system clock")
        .as_secs();
    let proof_json = prepare_account_identity_proof(&storage, &account_hex, now)
        .expect("engine_session should build an identity-proof request")
        .expect("a fresh account should always need a first proof signature");
    let unsigned = UnsignedEvent::from_json(&proof_json)
        .expect("proof request should be a valid unsigned event");
    let signed = keys
        .sign_event(unsigned)
        .expect("the shared test identity should sign its own proof event");
    complete_account_identity_proof(&storage, &signed.as_json())
        .expect("engine_session should accept the signed proof");
    let mut browser_engine =
        build_account_engine(storage).expect("engine_session should build a real engine");
    let device_b_key_package = tokio::time::timeout(timeout, browser_engine.fresh_key_package())
        .await
        .expect("browser engine KeyPackage creation timed out")
        .expect("the browser engine should publish a fresh KeyPackage for its own account");

    assert!(!device_a_key_package.bytes.is_empty());
    assert!(!device_b_key_package.bytes.is_empty());
    // Each device's leaf carries its own randomly generated MLS signature
    // key, so the two KeyPackages are never byte-identical even for the
    // same account — this only confirms both sides actually produced one.
    assert_ne!(device_a_key_package.bytes, device_b_key_package.bytes);
}
