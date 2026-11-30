//! Builds a real `cgka_engine::engine::Engine<WasmStubStorage>` — the thing
//! every prior step in this crate (storage CRUD, the IndexedDB mirror,
//! hydration) was groundwork for. This is the first module in this crate
//! that exercises the actual MLS/CGKA engine, not just its storage trait.
//!
//! `EngineBuilder::build()` requires a `TransportPeeler` and an
//! `AccountIdentityProofSigner`, and calls the signer immediately when no
//! valid account proof is retained. Browser signing is Promise-based, so the
//! real account path performs a JS preflight first and builds only after MDK
//! can reuse the verified retained proof.
//!
//! The compatibility surface also creates groups through `CgkaEngine`.
//! Advertised app-component support must therefore match the optional
//! component payloads sent by the browser adapter during group creation.

use crate::WasmStubStorage;
use cgka_engine::account_identity_proof::{
    AccountIdentityProofRequest, AccountIdentityProofSigner,
};
use cgka_engine::engine::{Engine, EngineBuilder, DEFAULT_CIPHERSUITE};
use cgka_traits::app_components::{
    default_group_components, GROUP_BLOSSOM_IMAGE_COMPONENT_ID,
    GROUP_ENCRYPTED_MEDIA_V2_COMPONENT_ID, GROUP_MESSAGE_RETENTION_COMPONENT_ID,
    NOSTR_ROUTING_COMPONENT_ID,
};
use cgka_traits::maintenance::{EntropySource, OsEntropy, SystemWallClock, WallClock};
use cgka_traits::storage::{
    AccountDeviceSignerBinding, AccountDeviceSignerStorage, StorageProvider,
};
use cgka_traits::types::MemberId;
use nostr::prelude::{Event, PublicKey, Signature};
use openmls_basic_credential::SignatureKeyPair;
use openmls_rust_crypto::RustCrypto;
use openmls_traits::crypto::OpenMlsCrypto;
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
pub fn build_ephemeral_engine(storage: WasmStubStorage) -> Result<Engine<WasmStubStorage>, String> {
    let signer = EphemeralIdentityProofSigner::generate();
    let identity_bytes = signer.account_identity_bytes();
    let entropy: Arc<dyn EntropySource> = Arc::new(OsEntropy);
    let clock: Arc<dyn WallClock> = Arc::new(SystemWallClock);
    let peeler = Box::new(NostrMlsPeeler::new(entropy, clock));

    EngineBuilder::new(storage)
        .identity(identity_bytes)
        .peeler(peeler)
        .account_identity_proof_signer(Arc::new(signer))
        .supported_app_components(companion_supported_app_components())
        .build()
        .map_err(|error| error.to_string())
}

/// Signer used only after the host has verified and stored a proof returned
/// by the async JS signer. If engine construction needs a new signature,
/// fail closed and ask the caller to repeat the preflight.
struct RetainedProofOnlySigner;

impl AccountIdentityProofSigner for RetainedProofOnlySigner {
    fn sign_account_identity_proof(
        &self,
        _request: &AccountIdentityProofRequest,
    ) -> Result<[u8; 64], String> {
        Err("account identity proof is missing; prepare it through the host signer".into())
    }
}

pub fn build_account_engine(storage: WasmStubStorage) -> Result<Engine<WasmStubStorage>, String> {
    let identity = storage
        .prepared_account_identity
        .read()
        .map_err(|_| "prepared account identity lock poisoned".to_string())?
        .clone()
        .ok_or_else(|| {
            "prepare the account identity proof before building the engine".to_string()
        })?;
    build_engine_with_signer(
        storage,
        identity.into_bytes(),
        Arc::new(RetainedProofOnlySigner),
    )
}

fn build_engine_with_signer(
    storage: WasmStubStorage,
    identity_bytes: Vec<u8>,
    signer: Arc<dyn AccountIdentityProofSigner>,
) -> Result<Engine<WasmStubStorage>, String> {
    let entropy: Arc<dyn EntropySource> = Arc::new(OsEntropy);
    let clock: Arc<dyn WallClock> = Arc::new(SystemWallClock);
    let peeler = Box::new(NostrMlsPeeler::new(entropy, clock));
    EngineBuilder::new(storage)
        .identity(identity_bytes)
        .peeler(peeler)
        .account_identity_proof_signer(signer)
        .supported_app_components(companion_supported_app_components())
        .build()
        .map_err(|error| error.to_string())
}

/// Keep the wasm compatibility engine's advertised component capabilities in
/// sync with the optional component state passed by `marmot-entry.js` when it
/// creates a group. MDK validates every requested id against this account's
/// capabilities before it stages the founding commit.
fn companion_supported_app_components() -> impl Iterator<Item = u16> {
    default_group_components().into_iter().chain([
        GROUP_BLOSSOM_IMAGE_COMPONENT_ID,
        NOSTR_ROUTING_COMPONENT_ID,
        GROUP_ENCRYPTED_MEDIA_V2_COMPONENT_ID,
        GROUP_MESSAGE_RETENTION_COMPONENT_ID,
    ])
}

/// Store the MLS signer in the handle's in-memory OpenMLS store, then
/// produce the exact current-profile event the account signer must approve.
/// The secret remains in memory only; encrypted persistence is a separate
/// prerequisite before this can support reloadable real sessions.
pub fn prepare_account_identity_proof(
    storage: &WasmStubStorage,
    account_identity_hex: &str,
    created_at: u64,
) -> Result<Option<String>, String> {
    let identity_bytes = hex::decode(account_identity_hex)
        .map_err(|error| format!("invalid account public key hex: {error}"))?;
    PublicKey::from_slice(&identity_bytes)
        .map_err(|error| format!("invalid account public key: {error}"))?;
    let identity = MemberId::new(identity_bytes.clone());
    let ciphersuite = DEFAULT_CIPHERSUITE;
    let scheme = ciphersuite.signature_algorithm();

    let mut binding = if let Some(binding) = storage
        .account_device_signer(&identity)
        .map_err(|error| format!("read account signer binding: {error}"))?
    {
        if SignatureKeyPair::read(
            storage.mls_storage(),
            &binding.mls_signature_public_key,
            scheme,
        )
        .is_none()
        {
            return Err(
                "account signer binding exists but its MLS private key is unavailable".into(),
            );
        }
        binding
    } else {
        let crypto = RustCrypto::default();
        let (private, public) = crypto
            .signature_key_gen(scheme)
            .map_err(|error| format!("generate MLS signing key: {error}"))?;
        let signer = SignatureKeyPair::from_raw(scheme, private, public);
        signer
            .store(storage.mls_storage())
            .map_err(|error| format!("store MLS signing key: {error:?}"))?;
        AccountDeviceSignerBinding {
            marmot_identity: identity.clone(),
            mls_signature_public_key: signer.to_public_vec(),
            account_identity_proof: None,
        }
    };

    *storage
        .prepared_account_identity
        .write()
        .map_err(|_| "prepared account identity lock poisoned".to_string())? =
        Some(identity.clone());

    if let Some(request) = storage
        .pending_account_identity_proofs
        .read()
        .map_err(|_| "pending account proof lock poisoned".to_string())?
        .get(&identity)
        .filter(|request| request.mls_signature_public_key == binding.mls_signature_public_key)
    {
        return request.proof_event_json().map(Some);
    }

    if let Some(proof) = binding.account_identity_proof.as_ref() {
        if validate_retained_proof(proof, &identity_bytes, &binding.mls_signature_public_key)? {
            storage
                .pending_account_identity_proofs
                .write()
                .map_err(|_| "pending account proof lock poisoned".to_string())?
                .remove(&identity);
            return Ok(None);
        }
    }

    // Store a public binding before the signing round trip. If signing
    // is cancelled, retrying uses the same MLS key rather than rotating it.
    binding.account_identity_proof = None;
    storage
        .put_account_device_signer(&binding)
        .map_err(|error| format!("store account signer binding: {error}"))?;
    let request = AccountIdentityProofRequest::current(
        identity_bytes,
        binding.mls_signature_public_key,
        ciphersuite,
        scheme,
        created_at,
    );
    let event_json = request.proof_event_json()?;
    storage
        .pending_account_identity_proofs
        .write()
        .map_err(|_| "pending account proof lock poisoned".to_string())?
        .insert(identity, request);
    Ok(Some(event_json))
}

fn validate_retained_proof(
    proof: &[u8],
    account_identity: &[u8],
    mls_signature_public_key: &[u8],
) -> Result<bool, String> {
    if proof.len() != 104 || &proof[..32] != account_identity {
        return Ok(false);
    }
    let created_at = u64::from_be_bytes(
        proof[32..40]
            .try_into()
            .map_err(|_| "invalid retained proof timestamp".to_string())?,
    );
    let request = AccountIdentityProofRequest::current(
        account_identity.to_vec(),
        mls_signature_public_key.to_vec(),
        DEFAULT_CIPHERSUITE,
        DEFAULT_CIPHERSUITE.signature_algorithm(),
        created_at,
    );
    let signature = match Signature::from_slice(&proof[40..]) {
        Ok(signature) => signature,
        Err(_) => return Ok(false),
    };
    Ok(request
        .proof_event()
        .map_err(|_| "invalid retained proof event".to_string())
        .and_then(|event| {
            event
                .add_signature(signature)
                .map(|_| ())
                .map_err(|_| "retained proof signature did not verify".to_string())
        })
        .is_ok())
}

pub fn complete_account_identity_proof(
    storage: &WasmStubStorage,
    signed_event_json: &str,
) -> Result<(), String> {
    let event = Event::from_json(signed_event_json)
        .map_err(|error| format!("invalid signed account proof event: {error}"))?;
    let pending = storage
        .pending_account_identity_proofs
        .read()
        .map_err(|_| "pending account proof lock poisoned".to_string())?;
    let request = pending
        .values()
        .find(|request| request.signature_from_signed_event(event.clone()).is_ok())
        .cloned()
        .ok_or_else(|| {
            "signed event does not match an outstanding account proof request".to_string()
        })?;
    drop(pending);

    let signature = request.signature_from_signed_event(event)?;
    let identity = MemberId::new(request.account_identity.clone());
    let mut binding = storage
        .account_device_signer(&identity)
        .map_err(|error| format!("read account signer binding: {error}"))?
        .ok_or_else(|| "account signer binding disappeared during proof signing".to_string())?;
    if binding.mls_signature_public_key != request.mls_signature_public_key {
        return Err("MLS signer key changed during account proof signing".into());
    }
    let mut proof = Vec::with_capacity(104);
    proof.extend_from_slice(&request.account_identity);
    proof.extend_from_slice(&request.created_at.to_be_bytes());
    proof.extend_from_slice(&signature);
    binding.account_identity_proof = Some(proof);
    storage
        .put_account_device_signer(&binding)
        .map_err(|error| format!("store signed account proof: {error}"))?;
    storage
        .pending_account_identity_proofs
        .write()
        .map_err(|_| "pending account proof lock poisoned".to_string())?
        .remove(&identity);
    Ok(())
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
        let engine =
            build_ephemeral_engine(WasmStubStorage::default()).expect("engine should build");
        assert_eq!(engine.live_group_ids().unwrap(), Vec::new());
    }

    #[test]
    fn advertises_every_component_requested_by_companion_group_creation() {
        let actual =
            companion_supported_app_components().collect::<std::collections::BTreeSet<_>>();
        let expected = default_group_components()
            .into_iter()
            .chain([
                GROUP_BLOSSOM_IMAGE_COMPONENT_ID,
                NOSTR_ROUTING_COMPONENT_ID,
                GROUP_ENCRYPTED_MEDIA_V2_COMPONENT_ID,
                GROUP_MESSAGE_RETENTION_COMPONENT_ID,
            ])
            .collect::<std::collections::BTreeSet<_>>();
        assert_eq!(actual, expected);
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
        let mut engine =
            build_ephemeral_engine(WasmStubStorage::default()).expect("engine should build");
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
