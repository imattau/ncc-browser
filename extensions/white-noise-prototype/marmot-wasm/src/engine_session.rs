//! Builds a real `cgka_engine::engine::Engine<WasmStubStorage>` — the thing
//! every prior step in this crate (storage CRUD, the IndexedDB mirror,
//! hydration) was groundwork for. This is the first module in this crate
//! that exercises the actual MLS/CGKA engine, not just its storage trait.
//!
//! `EngineBuilder::build()` requires a `TransportPeeler` and an
//! `AccountIdentityProofSigner`, and *calls* the signer immediately (inside
//! `build()`, to load-or-generate the account identity) — it's not a
//! deferred dependency used only once a group exists. Both must be real,
//! working implementations for `build()` to succeed at all.
//!
//! `cgka-engine` itself has no `create_group`/group-creation entry point —
//! searching its public API turns up none. Group creation appears to live
//! one layer up, in `marmot-session`/`marmot-app` (this workspace's
//! "Account-device runtime" crates), which this crate does not depend on.
//! So "build a working `Engine`" is the ceiling of what this module can
//! prove, not a deliberately modest stopping point.

use crate::WasmStubStorage;
use cgka_engine::account_identity_proof::{
    AccountIdentityProofRequest, AccountIdentityProofSigner,
};
use cgka_engine::engine::{Engine, EngineBuilder};
use cgka_traits::maintenance::{EntropySource, OsEntropy, SystemWallClock, WallClock};
use secp256k1::{Keypair, Secp256k1};
use std::sync::Arc;
use transport_nostr_peeler::NostrMlsPeeler;

/// Signs account-identity proofs with a freshly generated, never-persisted
/// secp256k1 keypair. Real deployments need to sign with the account's
/// actual Nostr identity key (e.g. via a browser extension signer); this
/// exists only to make `EngineBuilder::build()` able to complete at all —
/// signing with *a* valid key, not with any identity that matters.
pub struct EphemeralIdentityProofSigner {
    keypair: Keypair,
}

impl EphemeralIdentityProofSigner {
    pub fn generate() -> Self {
        let secp = Secp256k1::new();
        let (secret_key, _) = secp.generate_keypair(&mut rand::thread_rng());
        let keypair = Keypair::from_secret_key(&secp, &secret_key);
        EphemeralIdentityProofSigner { keypair }
    }

    /// The x-only public key bytes matching this signer's keypair — pass
    /// this to `EngineBuilder::identity`, since the engine proves the
    /// identity it's given, not any identity the signer happens to hold.
    pub fn account_identity_bytes(&self) -> Vec<u8> {
        self.keypair.x_only_public_key().0.serialize().to_vec()
    }
}

impl AccountIdentityProofSigner for EphemeralIdentityProofSigner {
    fn sign_account_identity_proof(
        &self,
        request: &AccountIdentityProofRequest,
    ) -> Result<[u8; 64], String> {
        let digest = request.proof_event_id()?;
        let secp = Secp256k1::new();
        let signature = secp.sign_schnorr_no_aux_rand(&digest, &self.keypair);
        Ok(*signature.as_ref())
    }
}

/// Builds a real engine over `storage`, with a fresh ephemeral identity.
/// `storage` should already be hydrated (see `WasmStubStorage::hydrate`)
/// before this is called — `build()` reads from it immediately (identity
/// load-or-generate, pending-ref high water, pending application events),
/// so an un-hydrated store looks exactly like a brand new account to it.
pub fn build_engine(storage: WasmStubStorage) -> Result<Engine<WasmStubStorage>, String> {
    let signer = EphemeralIdentityProofSigner::generate();
    let identity_bytes = signer.account_identity_bytes();
    let entropy: Arc<dyn EntropySource> = Arc::new(OsEntropy);
    let clock: Arc<dyn WallClock> = Arc::new(SystemWallClock);
    let peeler = Box::new(NostrMlsPeeler::new(entropy, clock));

    EngineBuilder::new(storage)
        .identity(identity_bytes)
        .peeler(peeler)
        .account_identity_proof_signer(Arc::new(signer))
        .build()
        .map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use cgka_traits::engine::{CgkaEngine, CreateGroupRequest};

    /// `build_engine` must succeed, which means `EngineBuilder::build()`'s
    /// internal call into `Identity::load_or_generate` actually worked
    /// against `WasmStubStorage`'s `AccountDeviceSignerStorage`
    /// implementation — every prior storage-layer step in this crate,
    /// exercised for real by the engine itself rather than by a
    /// hand-written test fixture.
    #[test]
    fn build_engine_succeeds_and_reports_no_live_groups() {
        let engine = build_engine(WasmStubStorage::default()).expect("engine should build");
        assert_eq!(engine.live_group_ids().unwrap(), Vec::new());
    }

    /// The actual point of this crate, finally exercised: a real MLS group,
    /// created by a real `cgka-engine` `Engine`, persisted entirely through
    /// `WasmStubStorage`. `create_group` is `async` on `CgkaEngine`
    /// (`#[async_trait]`, Send on native / `?Send` on wasm32), so this uses
    /// a plain blocking executor rather than pulling in a full async
    /// runtime for one call — the wasm32 side instead awaits it directly
    /// (see `MarmotEngineHandle::create_group` in `lib.rs`).
    #[test]
    fn create_group_persists_through_wasm_stub_storage() {
        let mut engine = build_engine(WasmStubStorage::default()).expect("engine should build");
        let request = CreateGroupRequest {
            name: "test group".into(),
            description: String::new(),
            members: Vec::new(),
            required_features: Vec::new(),
            app_components: Vec::new(),
            initial_admins: Vec::new(),
        };
        let (group_id, _send_result) =
            futures::executor::block_on(engine.create_group(request)).expect("group should create");

        assert_eq!(engine.live_group_ids().unwrap(), vec![group_id]);
    }
}
