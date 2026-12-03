//! `WasmStubStorage`: a full `impl StorageProvider` for `cgka-engine`, backed
//! by an in-memory cache with a best-effort async, account-encrypted
//! IndexedDB mirror for durability across reloads. Account device-history
//! HPKE keys use a dedicated zeroizing serialization path into that encrypted
//! mirror. `key_package_bundles` is persisted inside the encrypted account
//! snapshot.
//!
//! Why in-memory is the source of truth and not IndexedDB directly: every
//! `StorageProvider` method here is synchronous (see cgka-traits' own
//! doc comment: "storage trait methods are sync"), but IndexedDB's web API
//! is callback/Promise-based with no synchronous variant in a normal window
//! or worker context. There is no way to make a real IndexedDB read
//! satisfy `fn get_group(&self) -> StorageResult<Group>` without blocking
//! the only thread wasm has (no `spawn_blocking` equivalent). The standard
//! answer, used here, is a write-through cache: reads/writes are answered
//! synchronously from memory, and every mutation is mirrored to IndexedDB
//! on a fire-and-forget async task for crash/reload durability.
//!
//! `WasmStubStorage::hydrate` (wasm32) / `hydrate_from_rows` (the pure,
//! host-testable core it calls) read back every store `mirror_put`/
//! `mirror_delete` write to (see `MIRRORED_STORES`), restoring the
//! in-memory cache on startup. Private KeyPackage bundles load from the
//! separate encrypted account snapshot.
//!
//! **Closed gap:** `messages` and `outbound_fanouts` are order-sensitive in
//! their owning traits (arrival/staging order), but `IDBCursor` iteration
//! is in ascending key (id) order, unrelated to arrival order. Fixed by
//! mirroring `(sequence, record)` tuples — see `message_sequences`'s doc —
//! and sorting by that sequence on hydrate, rather than trusting
//! `get_all`'s row order directly.

use cgka_traits::capabilities::{Capability, CapabilityRequirement, Feature, RequirementLevel};
use cgka_traits::app_components::{
    APP_COMPONENTS_COMPONENT_ID, GROUP_ADMIN_POLICY_COMPONENT_ID, GROUP_MESSAGE_RETENTION_COMPONENT_ID,
    GROUP_ENCRYPTED_MEDIA_EXPORTER_CACHE_KEY, GROUP_ENCRYPTED_MEDIA_V2_COMPONENT_ID,
    NOSTR_ROUTING_COMPONENT_ID, GROUP_BLOSSOM_IMAGE_COMPONENT_ID, decode_nostr_routing_v1, decode_quic_varint,
};
use cgka_engine::account_identity_proof::AccountIdentityProofRequest;
use cgka_traits::convergence_pass::DurableConvergencePass;
use cgka_traits::engine::GroupEvent;
#[cfg(target_arch = "wasm32")]
use cgka_traits::engine::GroupHydrationQuarantineReason;
use cgka_traits::group::{DisbandTombstone, Group, InvitationAdmission};
use cgka_traits::message::{MessageRecord, MessageState};
use cgka_traits::maintenance::{
    DurableGroupEvolution, DurableTransportFanout, GroupMaintenanceState, KeyPackageLifecycleState,
    MaintenanceObligation, PeriodicMaintenancePolicy,
};
use cgka_traits::storage::{
    AccountDeviceHistoryKey, AccountDeviceHistoryKeyStorage, AccountDeviceSignerBinding,
    AccountDeviceSignerStorage, CapabilityStorage, ChangeNotDelivered, CommittedMembers,
    CommittedRoster, CommittedRosterStorage, CommittedRosterWrite, ConvergencePassStorage,
    ConvergencePolicyStorage, DeferredPeelGeneration, DeferredPeelGenerationStorage,
    DeviceGroupWelcomeExpectation, DeviceGroupWelcomeStorage, DisbandCandidate,
    DisbandCandidateStorage, DisbandRequest, DisbandRequestStorage, DisbandTombstoneStorage,
    GroupStateCheckpointRef, GroupStorage, IssuedPrivateKeyPackage, KeyPackageBundleStorage,
    LeaveRequest, LeaveRequestStorage, MaintenanceStorage, MemberValidationCacheStorage,
    MessageStorage, OutboundFanoutStorage, OutboundIntentStorage, OwnCommitIntent,
    PrivateKeyPackageStorage, QueuedOutboundIntent, RosterRevision, RosterTagKey,
    RosterTagKeyStorage, SiblingAdd, SiblingAddStorage, StorageError, StorageProvider,
    StorageResult, StoredKeyPackageBundle, WelcomeStorage, SIBLING_ADD_RETENTION_SECS,
};
use cgka_traits::transport_adapter::OutboundFanout;
use cgka_traits::app_event::PendingAppMessageAuthority;
use cgka_traits::types::{Backend, EpochId, GroupId, MemberId, MessageId};
use cgka_traits::welcome::PendingWelcome;
use openmls_memory_storage::MemoryStorage;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, RwLock};

#[cfg(target_arch = "wasm32")]
struct WasmBrowserTime;

#[cfg(target_arch = "wasm32")]
impl universal_time::WallClock for WasmBrowserTime {
    fn system_time(&self) -> universal_time::SystemTime {
        let millis = js_sys::Date::now().max(0.0) as u64;
        universal_time::SystemTime::from_unix_duration(std::time::Duration::from_millis(millis))
    }
}

#[cfg(target_arch = "wasm32")]
impl universal_time::MonotonicClock for WasmBrowserTime {
    fn instant(&self) -> universal_time::Instant {
        let millis = web_sys::window()
            .and_then(|window| window.performance())
            .map(|performance| performance.now().max(0.0) as u64)
            .unwrap_or_else(|| js_sys::Date::now().max(0.0) as u64);
        universal_time::Instant::from_ticks(std::time::Duration::from_millis(millis))
    }
}

#[cfg(target_arch = "wasm32")]
universal_time::define_time_provider!(WasmBrowserTime);

#[cfg(target_arch = "wasm32")]
mod idb;
mod engine_session;
#[cfg(all(test, not(target_arch = "wasm32")))]
mod cross_device_interop_tests;

/// One group's scoped snapshot: only what `GroupStorage`/`MessageStorage`
/// own. Does NOT capture OpenMLS state (that lives behind `Self::Mls`,
/// outside these two traits) or outbound queues/convergence state (owned by
/// other `StorageProvider` sub-traits not yet implemented here) — so this is
/// not yet a complete snapshot per the full `StorageProvider` contract.
#[derive(Clone, Default)]
struct GroupSnapshot {
    group: Option<Group>,
    messages: Vec<MessageRecord>,
}

/// `CommittedRoster`/`RosterRevision`/`CommittedMembers` do not derive
/// `Serialize`/`Deserialize` upstream, so this is a hand-written shadow for
/// the IndexedDB mirror; `MemberId` itself does derive them (it's a
/// `byte_id!` newtype), so this is a direct, lossless re-encoding, not an
/// approximation.
#[derive(Serialize, Deserialize)]
struct StoredRoster {
    revision: u64,
    member_ids: Vec<Vec<u8>>,
}

impl From<&CommittedRoster> for StoredRoster {
    fn from(roster: &CommittedRoster) -> Self {
        StoredRoster {
            revision: roster.revision.0,
            member_ids: roster
                .members
                .ids()
                .iter()
                .map(|id| id.as_slice().to_vec())
                .collect(),
        }
    }
}

impl From<StoredRoster> for CommittedRoster {
    fn from(stored: StoredRoster) -> Self {
        CommittedRoster {
            revision: RosterRevision(stored.revision),
            members: CommittedMembers::from_ids(
                stored.member_ids.into_iter().map(MemberId::new),
            ),
        }
    }
}

/// Serde shadow for the MDK history key, whose public type intentionally does
/// not implement serialization. The private bytes are cleared on drop; the
/// serialized buffer is separately held in `Zeroizing` until encrypted.
#[derive(Serialize, Deserialize)]
struct StoredAccountDeviceHistoryKey {
    ciphersuite: u16,
    public_key: Vec<u8>,
    private_key: Vec<u8>,
}

impl From<&AccountDeviceHistoryKey> for StoredAccountDeviceHistoryKey {
    fn from(key: &AccountDeviceHistoryKey) -> Self {
        Self {
            ciphersuite: key.ciphersuite,
            public_key: key.public_key.clone(),
            private_key: key.private_key.to_vec(),
        }
    }
}

impl Drop for StoredAccountDeviceHistoryKey {
    fn drop(&mut self) {
        zeroize::Zeroize::zeroize(&mut self.private_key);
    }
}

/// Deserialize-only shadow for `CapabilityRequirement`: its `description`
/// field is `&'static str`, not `&str` — serde's derived `Deserialize` for
/// that type requires `'de: 'static`, which an owned runtime `Vec<u8>` (what
/// `get_all` hands back) can never satisfy. `#[derive(Deserialize)]` on the
/// real struct would reject every byte buffer read back from IndexedDB, not
/// just reject this one call site — there's no way to deserialize
/// `CapabilityRequirement` directly from persisted bytes at all. This shadow
/// holds an owned `String` instead; turning it into the real struct needs
/// `WasmStubStorage::intern_static_str` (instance state), so unlike
/// `StoredRoster` there is no plain `From` impl here.
#[derive(Deserialize)]
struct StoredCapabilityRequirement {
    requires: Capability,
    level: RequirementLevel,
    description: String,
}

/// `RosterTagKey` and `SiblingAdd` don't derive `Serialize`/`Deserialize`
/// upstream either (same situation as `CommittedRoster`/`RosterRevision`
/// — see `StoredRoster`'s doc), so these are direct, lossless shadows for
/// mirroring them.
#[derive(Serialize, Deserialize)]
struct StoredRosterTagKey {
    slot: [u8; 32],
    tag_signature_key: Vec<u8>,
    held_as_removed: bool,
}

impl From<&RosterTagKey> for StoredRosterTagKey {
    fn from(key: &RosterTagKey) -> Self {
        StoredRosterTagKey {
            slot: key.slot,
            tag_signature_key: key.tag_signature_key.clone(),
            held_as_removed: key.held_as_removed,
        }
    }
}

impl From<StoredRosterTagKey> for RosterTagKey {
    fn from(stored: StoredRosterTagKey) -> Self {
        RosterTagKey {
            slot: stored.slot,
            tag_signature_key: stored.tag_signature_key,
            held_as_removed: stored.held_as_removed,
        }
    }
}

#[derive(Default)]
pub struct WasmStubStorage {
    /// Account namespace for the wasm IndexedDB mirror. Empty only in the
    /// isolated smoke/native harness; connected browser storage sets this to
    /// the validated account public key before hydration.
    idb_namespace: String,
    groups: Arc<RwLock<HashMap<GroupId, Group>>>,
    /// Outside every group snapshot by design (see `CommittedRosterStorage`'s
    /// trait doc: rewinding a group leaves its roster as it is), so this is
    /// deliberately not part of `GroupSnapshot`.
    committed_rosters: RwLock<HashMap<GroupId, CommittedRoster>>,
    /// Global monotonic source for `RosterRevision`: the trait requires a
    /// `(group, revision)` pair never repeat, even after the group is
    /// deleted and recreated, so revisions are not scoped per group.
    next_roster_revision: AtomicU64,
    /// No IndexedDB mirror: `InvitationAdmission` does not derive
    /// `Serialize`/`Deserialize` upstream, so it cannot be persisted as
    /// bytes without a hand-written encoder. In-memory only for now; lost
    /// on reload. Flagged rather than silently dropped.
    invitation_admissions: RwLock<HashMap<GroupId, InvitationAdmission>>,
    /// Single global arrival order, filtered per group/epoch at read time.
    /// Filtering a vector preserves relative order, which is the only
    /// ordering guarantee the trait requires. Correct in-memory: a push
    /// happens only the first time an id is seen, so this already reflects
    /// true arrival order for as long as the process runs. It does NOT by
    /// itself survive a reload — see `message_sequences`.
    message_order: Arc<RwLock<Vec<MessageId>>>,
    messages: Arc<RwLock<HashMap<MessageId, MessageRecord>>>,
    /// Durable arrival order, independent of `MessageId`'s bytes: each id's
    /// `next_mirror_sequence` value at the time it was *first* mirrored.
    /// `get_all`'s `IDBCursor` only ever returns rows in ascending *key*
    /// (id) order, which has no relation to arrival order — `message_order`
    /// alone can't be reconstructed from that. Mirroring `(sequence,
    /// record)` tuples and sorting by `sequence` on hydrate is what makes
    /// `hydrate_from_rows` able to rebuild `message_order` correctly rather
    /// than in id order. An update (`update_message_state`) reuses the
    /// already-assigned sequence rather than minting a new one, so editing
    /// a message cannot move it in this order.
    message_sequences: RwLock<HashMap<MessageId, u64>>,
    pending_events: RwLock<Vec<(MessageId, GroupEvent)>>,
    ingress_dedup: RwLock<HashSet<MessageId>>,
    processed_transport_ids: RwLock<HashSet<MessageId>>,
    snapshots: RwLock<HashMap<(GroupId, String), GroupSnapshot>>,
    checkpoints: RwLock<HashMap<(GroupId, String), (GroupStateCheckpointRef, GroupSnapshot)>>,

    queued_outbound_intents: RwLock<HashMap<MessageId, QueuedOutboundIntent>>,
    own_commit_intents: RwLock<HashMap<MessageId, OwnCommitIntent>>,
    /// Keyed by `(group_id, commit_id)`, matching the trait's own read/delete
    /// shape; see `composite_key`.
    changes_not_delivered: RwLock<HashMap<(GroupId, MessageId), ChangeNotDelivered>>,
    /// Arrival order for `OutboundFanoutStorage::list_outbound_fanouts_for_group`,
    /// whose doc requires "original staging order" — `HashMap` iteration
    /// order can't provide that, so this mirrors `message_order`'s pattern.
    fanout_order: RwLock<Vec<MessageId>>,
    outbound_fanouts: RwLock<HashMap<MessageId, OutboundFanout>>,
    /// Same role as `message_sequences`, for `fanout_order`.
    fanout_sequences: RwLock<HashMap<MessageId, u64>>,
    /// Shared monotonic source for both `message_sequences` and
    /// `fanout_sequences`. One counter across both stores is fine: a
    /// globally monotonic value still sorts correctly within either
    /// store's own subset, and there is no requirement that the two
    /// stores' sequences interleave meaningfully with each other.
    next_mirror_sequence: AtomicU64,
    leave_requests: RwLock<HashMap<GroupId, LeaveRequest>>,
    disband_requests: RwLock<HashMap<GroupId, DisbandRequest>>,
    disband_candidates: RwLock<HashMap<(GroupId, MessageId), DisbandCandidate>>,
    /// Never touched by `delete_group`: the trait doc is explicit that this
    /// guard "deliberately has no foreign key, so deleting local history
    /// cannot make a disbanded MLS group id joinable again."
    disband_tombstones: RwLock<HashMap<GroupId, DisbandTombstone>>,
    welcomes: RwLock<HashMap<MessageId, PendingWelcome>>,
    capability_requirements: RwLock<HashMap<Feature, CapabilityRequirement>>,
    /// Backs `intern_static_str`: every distinct `&'static str` this
    /// process has ever minted from persisted bytes for `Feature` or
    /// `CapabilityRequirement::description`, keyed by its own content. The
    /// leak these two types force (see their doc comments) is bounded by
    /// this process's count of *distinct* names it has ever seen, not by
    /// how many times it has seen them — hydrating the same name twice, or
    /// `register_feature`/the hydration path seeing it again, reuses the
    /// one already-leaked allocation instead of leaking a fresh one.
    feature_name_pool: RwLock<HashSet<&'static str>>,
    convergence_policies: RwLock<HashMap<GroupId, Vec<u8>>>,
    convergence_passes: RwLock<HashMap<GroupId, DurableConvergencePass>>,
    deferred_peel_generations: RwLock<HashMap<GroupId, DeferredPeelGeneration>>,
    member_validation_markers: RwLock<HashMap<GroupId, Vec<u8>>>,
    account_device_signers: RwLock<HashMap<MemberId, AccountDeviceSignerBinding>>,
    /// Browser-signer requests awaiting an async JS signature. Kept only
    /// for the lifetime of the hydrated storage handle; reloads can safely
    /// discard and prepare a fresh proof request.
    pending_account_identity_proofs: RwLock<HashMap<MemberId, AccountIdentityProofRequest>>,
    /// Account identity explicitly selected by the latest proof preflight;
    /// engine construction must use this identity, never infer one from a
    /// persisted binding.
    prepared_account_identity: RwLock<Option<MemberId>>,
    /// `private_key` is persisted only through `mirror_sensitive_put`, whose
    /// serialization buffer is zeroizing and whose IndexedDB write requires
    /// the account encryption key. The mirror row is hydrated before engine
    /// construction alongside the other account-scoped stores.
    account_device_history_keys: RwLock<HashMap<MemberId, AccountDeviceHistoryKey>>,
    device_group_welcome_expectations: RwLock<HashMap<GroupId, DeviceGroupWelcomeExpectation>>,
    /// No general mirror: `StoredKeyPackageBundle::value` is serialized private
    /// key material. The account-bound host snapshot includes this map only
    /// inside AES-GCM ciphertext with an account-wrapped key.
    key_package_bundles: Arc<RwLock<HashMap<Vec<u8>, StoredKeyPackageBundle>>>,

    // ── Optional StorageProvider accessors (MaintenanceStorage,
    // PrivateKeyPackageStorage, RosterTagKeyStorage, SiblingAddStorage) ──
    // All four default to `None` on `StorageProvider` itself; this crate
    // backs every one of them instead, so `maintenance_storage()` and co.
    // all return `Some(self)` — see the `StorageProvider` impl below.
    key_package_lifecycle: RwLock<Option<KeyPackageLifecycleState>>,
    group_maintenance: RwLock<HashMap<GroupId, GroupMaintenanceState>>,
    maintenance_obligations: RwLock<HashMap<MessageId, MaintenanceObligation>>,
    group_evolutions: RwLock<HashMap<MessageId, DurableGroupEvolution>>,
    transport_fanouts: RwLock<HashMap<MessageId, DurableTransportFanout>>,
    periodic_maintenance_policy: RwLock<PeriodicMaintenancePolicy>,
    /// Keyed by `key_package_ref`, the trait's own lookup key. Safe to
    /// mirror despite the name: per `IssuedPrivateKeyPackage`'s own doc,
    /// "its private bundle sits in OpenMLS storage", separate from this
    /// record — nothing private lives in the fields stored here.
    issued_private_key_packages: RwLock<HashMap<Vec<u8>, IssuedPrivateKeyPackage>>,
    /// Keyed by `(group_id, slot)`: each bucket is one device-group roster
    /// slot's tag-signature-key history, newest-call-wins per
    /// `tag_signature_key` (see `RosterTagKeyStorage::record_roster_tag_keys`'s
    /// doc). The `u64` alongside each key is its last-seen time; `RosterTagKey`
    /// itself carries no timestamp.
    roster_tag_keys: RwLock<HashMap<(GroupId, [u8; 32]), Vec<(RosterTagKey, u64)>>>,
    /// Keyed by `(group_id, slot)`: the recorded `added_at` for that pair,
    /// "the later time" when recorded more than once (trait doc). `SiblingAdd`
    /// itself is reconstructed from the key + this value at read time.
    sibling_adds: RwLock<HashMap<(GroupId, [u8; 32]), u64>>,

    mls: Arc<MemoryStorage>,
}

impl WasmStubStorage {
    /// `id`'s durable arrival-order sequence, assigning one via
    /// `next_mirror_sequence` the first time `id` is seen and returning the
    /// same value on every later call — so an update to an already-mirrored
    /// row (e.g. `update_message_state`) reuses its original position
    /// instead of minting a new one.
    fn mirror_sequence_for(&self, sequences: &RwLock<HashMap<MessageId, u64>>, id: &MessageId) -> u64 {
        let mut sequences = sequences.write().unwrap();
        *sequences
            .entry(id.clone())
            .or_insert_with(|| self.next_mirror_sequence.fetch_add(1, Ordering::SeqCst))
    }

    /// `value`, as a `&'static str` — minted once per distinct content via
    /// `feature_name_pool`, reused on every later call with equal content.
    /// `Feature(&'static str)` and `CapabilityRequirement::description:
    /// &'static str` both demand one from bytes with no `'static` lifetime
    /// of their own (see `StoredCapabilityRequirement`'s doc for why), and
    /// `Box::leak` is the only way to produce one at runtime at all — this
    /// interns by content specifically so that leak happens at most once
    /// per distinct string, not once per call, every hydrate, or every
    /// duplicate name. Read-locked first so the common case (an already-
    /// interned name) never takes the write lock.
    fn intern_static_str(&self, value: &str) -> &'static str {
        if let Some(existing) = self.feature_name_pool.read().unwrap().get(value) {
            return *existing;
        }
        let mut pool = self.feature_name_pool.write().unwrap();
        // Re-check under the write lock: another thread may have interned
        // this exact content between our read above and taking this lock.
        if let Some(existing) = pool.get(value) {
            return *existing;
        }
        let leaked: &'static str = Box::leak(value.to_owned().into_boxed_str());
        pool.insert(leaked);
        leaked
    }

    fn group_snapshot(&self, group_id: &GroupId) -> GroupSnapshot {
        GroupSnapshot {
            group: self.groups.read().unwrap().get(group_id).cloned(),
            messages: self
                .message_order
                .read()
                .unwrap()
                .iter()
                .filter_map(|id| self.messages.read().unwrap().get(id).cloned())
                .filter(|record| &record.group_id == group_id)
                .collect(),
        }
    }

    fn restore_group_snapshot(&self, group_id: &GroupId, snapshot: &GroupSnapshot) {
        {
            let mut groups = self.groups.write().unwrap();
            match &snapshot.group {
                Some(group) => {
                    groups.insert(group_id.clone(), group.clone());
                }
                None => {
                    groups.remove(group_id);
                }
            }
        }
        let mut messages = self.messages.write().unwrap();
        let mut order = self.message_order.write().unwrap();
        // Drop every currently-stored row for this group, then put the
        // snapshot's rows back in their original arrival positions.
        let keep: HashSet<MessageId> = snapshot.messages.iter().map(|m| m.id.clone()).collect();
        order.retain(|id| {
            let row_group = messages.get(id).map(|m| &m.group_id);
            row_group != Some(group_id) || keep.contains(id)
        });
        for record in &snapshot.messages {
            if !messages.contains_key(&record.id) {
                order.push(record.id.clone());
            }
            messages.insert(record.id.clone(), record.clone());
        }
    }
}

impl GroupStorage for WasmStubStorage {
    fn invitation_admission(
        &self,
        id: &GroupId,
    ) -> StorageResult<Option<InvitationAdmission>> {
        Ok(self.invitation_admissions.read().unwrap().get(id).cloned())
    }

    fn put_invitation_admission(
        &self,
        id: &GroupId,
        admission: Option<&InvitationAdmission>,
    ) -> StorageResult<()> {
        let mut table = self.invitation_admissions.write().unwrap();
        match admission {
            Some(admission) => table.insert(id.clone(), admission.clone()),
            None => table.remove(id),
        };
        Ok(())
    }

    fn put_group_with_roster(
        &self,
        group: &Group,
        committed: &CommittedMembers,
    ) -> StorageResult<()> {
        self.groups
            .write()
            .unwrap()
            .insert(group.id.clone(), group.clone());
        self.mirror_put("groups", group.id.as_slice().to_vec(), group);
        // Both writes join the same in-process call here, which is as much
        // of "the same transaction" as this stub's non-transactional storage
        // can offer; a real backend must make this atomic against a crash.
        self.put_committed_roster(&group.id, committed)?;
        Ok(())
    }

    fn put_group_keeping_roster(&self, group: &Group) -> StorageResult<()> {
        self.groups
            .write()
            .unwrap()
            .insert(group.id.clone(), group.clone());
        self.mirror_put("groups", group.id.as_slice().to_vec(), group);
        Ok(())
    }

    fn get_group(&self, id: &GroupId) -> StorageResult<Group> {
        self.groups
            .read()
            .unwrap()
            .get(id)
            .cloned()
            .ok_or(StorageError::NotFound)
    }

    fn delete_group(&self, id: &GroupId) -> StorageResult<()> {
        self.groups.write().unwrap().remove(id);
        self.mirror_delete("groups", id.as_slice().to_vec());
        // "deleting the group deletes [the committed roster]" — trait doc.
        self.committed_rosters.write().unwrap().remove(id);
        self.mirror_delete("rosters", id.as_slice().to_vec());
        Ok(())
    }

    fn list_groups(&self) -> StorageResult<Vec<GroupId>> {
        Ok(self.groups.read().unwrap().keys().cloned().collect())
    }
}

impl CommittedRosterStorage for WasmStubStorage {
    fn committed_roster(&self, group_id: &GroupId) -> StorageResult<Option<CommittedRoster>> {
        Ok(self.committed_rosters.read().unwrap().get(group_id).cloned())
    }

    fn committed_roster_revision(
        &self,
        group_id: &GroupId,
    ) -> StorageResult<Option<RosterRevision>> {
        Ok(self
            .committed_rosters
            .read()
            .unwrap()
            .get(group_id)
            .map(|roster| roster.revision))
    }

    fn put_committed_roster(
        &self,
        group_id: &GroupId,
        members: &CommittedMembers,
    ) -> StorageResult<CommittedRosterWrite> {
        let mut rosters = self.committed_rosters.write().unwrap();
        let write = match rosters.get(group_id) {
            Some(current) if &current.members == members => {
                CommittedRosterWrite::Unchanged(current.revision)
            }
            existing => {
                // `fetch_add` hands out each value exactly once across the
                // process, satisfying "no earlier roster held this value";
                // see `hydrate_from_rows` for why that also holds across a
                // reload.
                let revision = RosterRevision(self.next_roster_revision.fetch_add(1, Ordering::SeqCst));
                let roster = CommittedRoster {
                    revision,
                    members: members.clone(),
                };
                self.mirror_put("rosters", group_id.as_slice().to_vec(), &StoredRoster::from(&roster));
                let write = if existing.is_some() {
                    CommittedRosterWrite::Replaced(revision)
                } else {
                    CommittedRosterWrite::Recorded(revision)
                };
                rosters.insert(group_id.clone(), roster);
                write
            }
        };
        Ok(write)
    }
}

impl MessageStorage for WasmStubStorage {
    fn put_message(&self, record: &MessageRecord) -> StorageResult<()> {
        let mut messages = self.messages.write().unwrap();
        let mut order = self.message_order.write().unwrap();
        if !messages.contains_key(&record.id) {
            order.push(record.id.clone());
        }
        messages.insert(record.id.clone(), record.clone());
        drop(messages);
        drop(order);
        let sequence = self.mirror_sequence_for(&self.message_sequences, &record.id);
        self.mirror_put("messages", record.id.as_slice().to_vec(), &(sequence, record));
        Ok(())
    }

    fn get_message(&self, id: &MessageId) -> StorageResult<MessageRecord> {
        self.messages
            .read()
            .unwrap()
            .get(id)
            .cloned()
            .ok_or(StorageError::NotFound)
    }

    fn delete_message(&self, id: &MessageId) -> StorageResult<()> {
        self.messages.write().unwrap().remove(id);
        self.message_order.write().unwrap().retain(|stored| stored != id);
        self.message_sequences.write().unwrap().remove(id);
        self.mirror_delete("messages", id.as_slice().to_vec());
        Ok(())
    }

    fn update_message_state(&self, id: &MessageId, new_state: MessageState) -> StorageResult<()> {
        let mut messages = self.messages.write().unwrap();
        let record = messages.get_mut(id).ok_or(StorageError::NotFound)?;
        record.state = new_state;
        let id = record.id.clone();
        let record = record.clone();
        drop(messages);
        // Reuses this message's original sequence rather than minting a
        // new one — a state update must not move it in arrival order.
        let sequence = self.mirror_sequence_for(&self.message_sequences, &id);
        self.mirror_put("messages", id.as_slice().to_vec(), &(sequence, &record));
        Ok(())
    }

    fn list_messages(
        &self,
        group_id: &GroupId,
        at_or_after_epoch: EpochId,
    ) -> StorageResult<Vec<MessageRecord>> {
        let order = self.message_order.read().unwrap();
        let messages = self.messages.read().unwrap();
        Ok(order
            .iter()
            .filter_map(|id| messages.get(id).cloned())
            .filter(|record| &record.group_id == group_id && record.epoch >= at_or_after_epoch)
            .collect())
    }

    fn put_pending_application_event(&self, event: &GroupEvent) -> StorageResult<()> {
        let key = match event {
            GroupEvent::MessageReceived { message_id, .. } => message_id.clone(),
            GroupEvent::GroupJoined { via_welcome, .. } => via_welcome.clone(),
            _ => {
                return Err(StorageError::Backend(
                    "put_pending_application_event only accepts MessageReceived or GroupJoined"
                        .into(),
                ));
            }
        };
        let mut pending = self.pending_events.write().unwrap();
        pending.retain(|(id, _)| id != &key);
        pending.push((key, event.clone()));
        Ok(())
    }

    fn list_pending_application_events(&self) -> StorageResult<Vec<GroupEvent>> {
        Ok(self
            .pending_events
            .read()
            .unwrap()
            .iter()
            .map(|(_, event)| event.clone())
            .collect())
    }

    fn pending_application_authority_batch(
        &self,
        _after: Option<&MessageId>,
        _limit: usize,
    ) -> StorageResult<Vec<PendingAppMessageAuthority>> {
        // Nothing in GroupStorage/MessageStorage's required surface
        // constructs a `PendingAppMessageAuthority` (its fields — report
        // explanations, moderation grants — aren't inputs to any method
        // implemented here), so this scoped stub has nothing to return.
        // Not a panic, but not yet real either.
        Ok(Vec::new())
    }

    fn delete_pending_application_events(&self, ids: &[MessageId]) -> StorageResult<()> {
        let mut pending = self.pending_events.write().unwrap();
        pending.retain(|(id, _)| !ids.contains(id));
        Ok(())
    }

    fn put_ingress_dedup_marker(&self, id: &MessageId) -> StorageResult<()> {
        self.ingress_dedup.write().unwrap().insert(id.clone());
        Ok(())
    }

    fn has_ingress_dedup_marker(&self, id: &MessageId) -> StorageResult<bool> {
        Ok(self.ingress_dedup.read().unwrap().contains(id))
    }

    fn put_processed_transport_id(
        &self,
        _group_id: &GroupId,
        transport_id: &MessageId,
    ) -> StorageResult<()> {
        self.processed_transport_ids
            .write()
            .unwrap()
            .insert(transport_id.clone());
        Ok(())
    }

    fn has_processed_transport_id(&self, transport_id: &MessageId) -> StorageResult<bool> {
        Ok(self
            .processed_transport_ids
            .read()
            .unwrap()
            .contains(transport_id))
    }

    fn create_group_snapshot(&self, group_id: &GroupId, name: &str) -> StorageResult<()> {
        let key = (group_id.clone(), name.to_string());
        let mut snapshots = self.snapshots.write().unwrap();
        if snapshots.contains_key(&key) {
            return Err(StorageError::AlreadyExists);
        }
        snapshots.insert(key, self.group_snapshot(group_id));
        Ok(())
    }

    fn list_group_snapshots(&self, group_id: &GroupId) -> StorageResult<Vec<String>> {
        Ok(self
            .snapshots
            .read()
            .unwrap()
            .keys()
            .filter(|(id, _)| id == group_id)
            .map(|(_, name)| name.clone())
            .collect())
    }

    fn rollback_group_to_snapshot(&self, group_id: &GroupId, name: &str) -> StorageResult<()> {
        let key = (group_id.clone(), name.to_string());
        let snapshot = self
            .snapshots
            .read()
            .unwrap()
            .get(&key)
            .cloned()
            .ok_or(StorageError::SnapshotMissing(name.to_string()))?;
        self.restore_group_snapshot(group_id, &snapshot);
        Ok(())
    }

    fn release_group_snapshot(&self, group_id: &GroupId, name: &str) -> StorageResult<()> {
        self.snapshots
            .write()
            .unwrap()
            .remove(&(group_id.clone(), name.to_string()));
        Ok(())
    }

    fn create_group_state_checkpoint(
        &self,
        group_id: &GroupId,
        checkpoint: &GroupStateCheckpointRef,
    ) -> StorageResult<()> {
        let key = (group_id.clone(), checkpoint.id.clone());
        let mut checkpoints = self.checkpoints.write().unwrap();
        if checkpoints.contains_key(&key) {
            return Err(StorageError::AlreadyExists);
        }
        checkpoints.insert(key, (checkpoint.clone(), self.group_snapshot(group_id)));
        Ok(())
    }

    fn restore_group_state_checkpoint(
        &self,
        group_id: &GroupId,
        checkpoint_id: &str,
    ) -> StorageResult<()> {
        let key = (group_id.clone(), checkpoint_id.to_string());
        let (_, snapshot) = self
            .checkpoints
            .read()
            .unwrap()
            .get(&key)
            .cloned()
            .ok_or(StorageError::SnapshotMissing(checkpoint_id.to_string()))?;
        self.restore_group_snapshot(group_id, &snapshot);
        Ok(())
    }

    fn list_group_state_checkpoints(
        &self,
        group_id: &GroupId,
    ) -> StorageResult<Vec<GroupStateCheckpointRef>> {
        Ok(self
            .checkpoints
            .read()
            .unwrap()
            .iter()
            .filter(|((id, _), _)| id == group_id)
            .map(|(_, (checkpoint, _))| checkpoint.clone())
            .collect())
    }

    fn release_group_state_checkpoint(
        &self,
        group_id: &GroupId,
        checkpoint_id: &str,
    ) -> StorageResult<()> {
        self.checkpoints
            .write()
            .unwrap()
            .remove(&(group_id.clone(), checkpoint_id.to_string()));
        Ok(())
    }
}

impl OutboundIntentStorage for WasmStubStorage {
    fn put_queued_outbound_intent(&self, record: &QueuedOutboundIntent) -> StorageResult<()> {
        self.mirror_put("queued_outbound_intents", record.id.as_slice().to_vec(), record);
        self.queued_outbound_intents
            .write()
            .unwrap()
            .insert(record.id.clone(), record.clone());
        Ok(())
    }

    fn list_queued_outbound_intents(
        &self,
        group_id: &GroupId,
    ) -> StorageResult<Vec<QueuedOutboundIntent>> {
        Ok(self
            .queued_outbound_intents
            .read()
            .unwrap()
            .values()
            .filter(|record| &record.group_id == group_id)
            .cloned()
            .collect())
    }

    fn delete_queued_outbound_intent(&self, id: &MessageId) -> StorageResult<()> {
        self.queued_outbound_intents.write().unwrap().remove(id);
        self.mirror_delete("queued_outbound_intents", id.as_slice().to_vec());
        Ok(())
    }

    fn put_own_commit_intent(&self, record: &OwnCommitIntent) -> StorageResult<()> {
        self.mirror_put("own_commit_intents", record.commit_id.as_slice().to_vec(), record);
        self.own_commit_intents
            .write()
            .unwrap()
            .insert(record.commit_id.clone(), record.clone());
        Ok(())
    }

    fn own_commit_intent(&self, commit_id: &MessageId) -> StorageResult<Option<OwnCommitIntent>> {
        Ok(self.own_commit_intents.read().unwrap().get(commit_id).cloned())
    }

    fn list_own_commit_intents(
        &self,
        group_id: Option<&GroupId>,
    ) -> StorageResult<Vec<OwnCommitIntent>> {
        Ok(self
            .own_commit_intents
            .read()
            .unwrap()
            .values()
            .filter(|record| group_id.is_none_or(|group_id| &record.group_id == group_id))
            .cloned()
            .collect())
    }

    fn delete_own_commit_intent(&self, commit_id: &MessageId) -> StorageResult<()> {
        self.own_commit_intents.write().unwrap().remove(commit_id);
        self.mirror_delete("own_commit_intents", commit_id.as_slice().to_vec());
        Ok(())
    }

    fn put_change_not_delivered(&self, record: &ChangeNotDelivered) -> StorageResult<()> {
        let key = (record.group_id.clone(), record.commit_id.clone());
        let mut table = self.changes_not_delivered.write().unwrap();
        // "A record already stored for the same commit is kept as it is." — trait doc.
        if !table.contains_key(&key) {
            self.mirror_put(
                "changes_not_delivered",
                composite_key(&key.0, &key.1),
                record,
            );
            table.insert(key, record.clone());
        }
        Ok(())
    }

    fn changes_not_delivered(&self, group_id: &GroupId) -> StorageResult<Vec<ChangeNotDelivered>> {
        let mut rows: Vec<ChangeNotDelivered> = self
            .changes_not_delivered
            .read()
            .unwrap()
            .iter()
            .filter(|((group, _), _)| group == group_id)
            .map(|(_, record)| record.clone())
            .collect();
        rows.sort_by_key(|record| record.at_ms);
        Ok(rows)
    }

    fn delete_change_not_delivered(
        &self,
        group_id: &GroupId,
        commit_id: &MessageId,
    ) -> StorageResult<bool> {
        let key = (group_id.clone(), commit_id.clone());
        let existed = self
            .changes_not_delivered
            .write()
            .unwrap()
            .remove(&key)
            .is_some();
        if existed {
            self.mirror_delete("changes_not_delivered", composite_key(group_id, commit_id));
        }
        Ok(existed)
    }
}

impl OutboundFanoutStorage for WasmStubStorage {
    fn put_outbound_fanout(&self, fanout: &OutboundFanout) -> StorageResult<()> {
        let sequence = self.mirror_sequence_for(&self.fanout_sequences, fanout.message_id());
        self.mirror_put(
            "outbound_fanouts",
            fanout.message_id().as_slice().to_vec(),
            &(sequence, fanout),
        );
        let mut fanouts = self.outbound_fanouts.write().unwrap();
        let mut order = self.fanout_order.write().unwrap();
        if !fanouts.contains_key(fanout.message_id()) {
            order.push(fanout.message_id().clone());
        }
        fanouts.insert(fanout.message_id().clone(), fanout.clone());
        Ok(())
    }

    fn outbound_fanout(&self, message_id: &MessageId) -> StorageResult<Option<OutboundFanout>> {
        Ok(self.outbound_fanouts.read().unwrap().get(message_id).cloned())
    }

    fn list_outbound_fanouts(&self) -> StorageResult<Vec<OutboundFanout>> {
        let order = self.fanout_order.read().unwrap();
        let fanouts = self.outbound_fanouts.read().unwrap();
        Ok(order.iter().filter_map(|id| fanouts.get(id).cloned()).collect())
    }

    fn list_outbound_fanouts_for_group(
        &self,
        group_id: &GroupId,
    ) -> StorageResult<Vec<OutboundFanout>> {
        let order = self.fanout_order.read().unwrap();
        let fanouts = self.outbound_fanouts.read().unwrap();
        Ok(order
            .iter()
            .filter_map(|id| fanouts.get(id).cloned())
            .filter(|fanout| fanout.group_id() == Some(group_id))
            .collect())
    }

    fn delete_outbound_fanout(&self, message_id: &MessageId) -> StorageResult<()> {
        self.outbound_fanouts.write().unwrap().remove(message_id);
        self.fanout_order.write().unwrap().retain(|id| id != message_id);
        self.fanout_sequences.write().unwrap().remove(message_id);
        self.mirror_delete("outbound_fanouts", message_id.as_slice().to_vec());
        Ok(())
    }
}

impl LeaveRequestStorage for WasmStubStorage {
    fn put_leave_request(&self, request: &LeaveRequest) -> StorageResult<()> {
        self.mirror_put("leave_requests", request.group_id.as_slice().to_vec(), request);
        self.leave_requests
            .write()
            .unwrap()
            .insert(request.group_id.clone(), request.clone());
        Ok(())
    }

    fn leave_request(&self, group_id: &GroupId) -> StorageResult<Option<LeaveRequest>> {
        Ok(self.leave_requests.read().unwrap().get(group_id).cloned())
    }

    fn clear_leave_request(&self, group_id: &GroupId) -> StorageResult<()> {
        self.leave_requests.write().unwrap().remove(group_id);
        self.mirror_delete("leave_requests", group_id.as_slice().to_vec());
        Ok(())
    }
}

impl DisbandRequestStorage for WasmStubStorage {
    fn put_disband_request(&self, request: &DisbandRequest) -> StorageResult<()> {
        self.mirror_put("disband_requests", request.group_id.as_slice().to_vec(), request);
        self.disband_requests
            .write()
            .unwrap()
            .insert(request.group_id.clone(), request.clone());
        Ok(())
    }

    fn disband_request(&self, group_id: &GroupId) -> StorageResult<Option<DisbandRequest>> {
        Ok(self.disband_requests.read().unwrap().get(group_id).cloned())
    }

    fn clear_disband_request(&self, group_id: &GroupId) -> StorageResult<()> {
        self.disband_requests.write().unwrap().remove(group_id);
        self.mirror_delete("disband_requests", group_id.as_slice().to_vec());
        Ok(())
    }
}

impl DisbandCandidateStorage for WasmStubStorage {
    fn put_disband_candidate(&self, candidate: &DisbandCandidate) -> StorageResult<()> {
        let key = (candidate.group_id.clone(), candidate.commit_id.clone());
        self.mirror_put(
            "disband_candidates",
            composite_key(&key.0, &key.1),
            candidate,
        );
        self.disband_candidates.write().unwrap().insert(key, candidate.clone());
        Ok(())
    }

    fn disband_candidate(
        &self,
        group_id: &GroupId,
        commit_id: &MessageId,
    ) -> StorageResult<Option<DisbandCandidate>> {
        Ok(self
            .disband_candidates
            .read()
            .unwrap()
            .get(&(group_id.clone(), commit_id.clone()))
            .cloned())
    }

    fn list_disband_candidates(&self, group_id: &GroupId) -> StorageResult<Vec<DisbandCandidate>> {
        Ok(self
            .disband_candidates
            .read()
            .unwrap()
            .iter()
            .filter(|((group, _), _)| group == group_id)
            .map(|(_, candidate)| candidate.clone())
            .collect())
    }

    fn clear_disband_candidates(&self, group_id: &GroupId) -> StorageResult<()> {
        let mut candidates = self.disband_candidates.write().unwrap();
        let keys: Vec<_> = candidates
            .keys()
            .filter(|(group, _)| group == group_id)
            .cloned()
            .collect();
        for key in keys {
            candidates.remove(&key);
            self.mirror_delete("disband_candidates", composite_key(&key.0, &key.1));
        }
        Ok(())
    }
}

impl DisbandTombstoneStorage for WasmStubStorage {
    fn put_disband_tombstone(
        &self,
        group_id: &GroupId,
        tombstone: &DisbandTombstone,
    ) -> StorageResult<()> {
        let mut tombstones = self.disband_tombstones.write().unwrap();
        let mut tombstone = tombstone.clone();
        // "implementations must preserve an already-set marker rather than
        // take it from `tombstone`" — trait doc on this method.
        if let Some(existing) = tombstones.get(group_id) {
            tombstone.announced = tombstone.announced || existing.announced;
        }
        self.mirror_put("disband_tombstones", group_id.as_slice().to_vec(), &tombstone);
        tombstones.insert(group_id.clone(), tombstone);
        Ok(())
    }

    fn disband_tombstone(&self, group_id: &GroupId) -> StorageResult<Option<DisbandTombstone>> {
        Ok(self.disband_tombstones.read().unwrap().get(group_id).cloned())
    }

    fn list_disband_tombstones(&self) -> StorageResult<Vec<(GroupId, DisbandTombstone)>> {
        Ok(self
            .disband_tombstones
            .read()
            .unwrap()
            .iter()
            .map(|(id, tombstone)| (id.clone(), tombstone.clone()))
            .collect())
    }

    fn mark_disband_tombstone_announced(&self, group_id: &GroupId) -> StorageResult<()> {
        let mut tombstones = self.disband_tombstones.write().unwrap();
        if let Some(tombstone) = tombstones.get_mut(group_id) {
            tombstone.announced = true;
            self.mirror_put("disband_tombstones", group_id.as_slice().to_vec(), tombstone);
        }
        Ok(())
    }
}

impl WelcomeStorage for WasmStubStorage {
    fn put_welcome(&self, welcome: &PendingWelcome) -> StorageResult<()> {
        self.mirror_put("welcomes", welcome.message_id.as_slice().to_vec(), welcome);
        self.welcomes
            .write()
            .unwrap()
            .insert(welcome.message_id.clone(), welcome.clone());
        Ok(())
    }

    fn take_welcome(&self, id: &MessageId) -> StorageResult<PendingWelcome> {
        let welcome = self
            .welcomes
            .write()
            .unwrap()
            .remove(id)
            .ok_or(StorageError::NotFound)?;
        self.mirror_delete("welcomes", id.as_slice().to_vec());
        Ok(welcome)
    }

    fn list_welcomes(&self) -> StorageResult<Vec<PendingWelcome>> {
        Ok(self.welcomes.read().unwrap().values().cloned().collect())
    }
}

impl CapabilityStorage for WasmStubStorage {
    fn register_feature(
        &self,
        feature: Feature,
        req: CapabilityRequirement,
    ) -> StorageResult<()> {
        self.mirror_put(
            "capability_requirements",
            feature.0.as_bytes().to_vec(),
            &req,
        );
        self.capability_requirements.write().unwrap().insert(feature, req);
        Ok(())
    }

    fn feature_requirement(
        &self,
        feature: &Feature,
    ) -> StorageResult<Option<CapabilityRequirement>> {
        Ok(self.capability_requirements.read().unwrap().get(feature).cloned())
    }
}

impl ConvergencePolicyStorage for WasmStubStorage {
    fn put_convergence_policy(&self, group_id: &GroupId, policy: &[u8]) -> StorageResult<()> {
        let policy = policy.to_vec();
        self.mirror_put("convergence_policies", group_id.as_slice().to_vec(), &policy);
        self.convergence_policies
            .write()
            .unwrap()
            .insert(group_id.clone(), policy);
        Ok(())
    }

    fn convergence_policy(&self, group_id: &GroupId) -> StorageResult<Option<Vec<u8>>> {
        Ok(self.convergence_policies.read().unwrap().get(group_id).cloned())
    }
}

impl MemberValidationCacheStorage for WasmStubStorage {
    fn put_validated_tree_marker(&self, group_id: &GroupId, marker: &[u8]) -> StorageResult<()> {
        let marker = marker.to_vec();
        self.mirror_put("member_validation_markers", group_id.as_slice().to_vec(), &marker);
        self.member_validation_markers
            .write()
            .unwrap()
            .insert(group_id.clone(), marker);
        Ok(())
    }

    fn validated_tree_marker(&self, group_id: &GroupId) -> StorageResult<Option<Vec<u8>>> {
        Ok(self.member_validation_markers.read().unwrap().get(group_id).cloned())
    }
}

impl AccountDeviceSignerStorage for WasmStubStorage {
    fn put_account_device_signer(&self, binding: &AccountDeviceSignerBinding) -> StorageResult<()> {
        self.mirror_put(
            "account_device_signers",
            binding.marmot_identity.as_slice().to_vec(),
            binding,
        );
        self.account_device_signers
            .write()
            .unwrap()
            .insert(binding.marmot_identity.clone(), binding.clone());
        Ok(())
    }

    fn account_device_signer(
        &self,
        marmot_identity: &MemberId,
    ) -> StorageResult<Option<AccountDeviceSignerBinding>> {
        Ok(self
            .account_device_signers
            .read()
            .unwrap()
            .get(marmot_identity)
            .cloned())
    }
}

impl AccountDeviceHistoryKeyStorage for WasmStubStorage {
    fn put_account_device_history_key_if_absent(
        &self,
        key: &AccountDeviceHistoryKey,
    ) -> StorageResult<AccountDeviceHistoryKey> {
        let mut keys = self.account_device_history_keys.write().unwrap();
        if let Some(existing) = keys.get(&key.marmot_identity) {
            return Ok(existing.clone());
        }
        keys.insert(key.marmot_identity.clone(), key.clone());
        drop(keys);

        let stored = key.clone();
        let serialized = StoredAccountDeviceHistoryKey::from(&stored);
        self.mirror_sensitive_put(
            "account_device_history_keys",
            stored.marmot_identity.as_slice().to_vec(),
            &serialized,
        );
        Ok(stored)
    }

    fn account_device_history_key(
        &self,
        marmot_identity: &MemberId,
    ) -> StorageResult<Option<AccountDeviceHistoryKey>> {
        Ok(self
            .account_device_history_keys
            .read()
            .unwrap()
            .get(marmot_identity)
            .cloned())
    }
}

impl DeviceGroupWelcomeStorage for WasmStubStorage {
    fn put_device_group_welcome_expectation(
        &self,
        expectation: &DeviceGroupWelcomeExpectation,
    ) -> StorageResult<()> {
        self.mirror_put(
            "device_group_welcome_expectations",
            expectation.group_id.as_slice().to_vec(),
            expectation,
        );
        self.device_group_welcome_expectations
            .write()
            .unwrap()
            .insert(expectation.group_id.clone(), expectation.clone());
        Ok(())
    }

    fn device_group_welcome_expectation(
        &self,
        group_id: &GroupId,
    ) -> StorageResult<Option<DeviceGroupWelcomeExpectation>> {
        Ok(self
            .device_group_welcome_expectations
            .read()
            .unwrap()
            .get(group_id)
            .cloned())
    }

    fn device_group_welcome_expectations(
        &self,
    ) -> StorageResult<Vec<DeviceGroupWelcomeExpectation>> {
        Ok(self
            .device_group_welcome_expectations
            .read()
            .unwrap()
            .values()
            .cloned()
            .collect())
    }

    fn delete_device_group_welcome_expectation(&self, group_id: &GroupId) -> StorageResult<bool> {
        let existed = self
            .device_group_welcome_expectations
            .write()
            .unwrap()
            .remove(group_id)
            .is_some();
        if existed {
            self.mirror_delete("device_group_welcome_expectations", group_id.as_slice().to_vec());
        }
        Ok(existed)
    }
}

impl KeyPackageBundleStorage for WasmStubStorage {
    fn stored_key_package_bundles(&self) -> StorageResult<Vec<StoredKeyPackageBundle>> {
        Ok(self.key_package_bundles.read().unwrap().values().cloned().collect())
    }

    fn delete_stored_key_package_bundle(&self, storage_key: &[u8]) -> StorageResult<()> {
        // No `mirror_delete` here, deliberately — nothing was ever mirrored
        // for this store; see the field doc on `key_package_bundles`.
        self.key_package_bundles.write().unwrap().remove(storage_key);
        Ok(())
    }
}

impl ConvergencePassStorage for WasmStubStorage {
    fn convergence_pass(
        &self,
        group_id: &GroupId,
    ) -> StorageResult<Option<DurableConvergencePass>> {
        Ok(self.convergence_passes.read().unwrap().get(group_id).cloned())
    }

    fn put_convergence_pass(&self, pass: &DurableConvergencePass) -> StorageResult<()> {
        self.mirror_put("convergence_passes", pass.group_id.as_slice().to_vec(), pass);
        self.convergence_passes
            .write()
            .unwrap()
            .insert(pass.group_id.clone(), pass.clone());
        Ok(())
    }

    fn list_convergence_passes(&self) -> StorageResult<Vec<DurableConvergencePass>> {
        Ok(self.convergence_passes.read().unwrap().values().cloned().collect())
    }

    fn delete_convergence_pass(&self, group_id: &GroupId) -> StorageResult<()> {
        self.convergence_passes.write().unwrap().remove(group_id);
        self.mirror_delete("convergence_passes", group_id.as_slice().to_vec());
        Ok(())
    }
}

impl DeferredPeelGenerationStorage for WasmStubStorage {
    fn deferred_peel_generation(
        &self,
        group_id: &GroupId,
    ) -> StorageResult<Option<DeferredPeelGeneration>> {
        Ok(self.deferred_peel_generations.read().unwrap().get(group_id).cloned())
    }

    fn put_deferred_peel_generation(
        &self,
        generation: &DeferredPeelGeneration,
    ) -> StorageResult<()> {
        self.mirror_put(
            "deferred_peel_generations",
            generation.group_id.as_slice().to_vec(),
            generation,
        );
        self.deferred_peel_generations
            .write()
            .unwrap()
            .insert(generation.group_id.clone(), generation.clone());
        Ok(())
    }

    fn delete_deferred_peel_generation(&self, group_id: &GroupId) -> StorageResult<()> {
        self.deferred_peel_generations.write().unwrap().remove(group_id);
        self.mirror_delete("deferred_peel_generations", group_id.as_slice().to_vec());
        Ok(())
    }
}

impl MaintenanceStorage for WasmStubStorage {
    fn key_package_lifecycle(&self) -> StorageResult<Option<KeyPackageLifecycleState>> {
        Ok(self.key_package_lifecycle.read().unwrap().clone())
    }

    fn put_key_package_lifecycle(&self, state: &KeyPackageLifecycleState) -> StorageResult<()> {
        self.mirror_put("key_package_lifecycle", b"singleton".to_vec(), state);
        *self.key_package_lifecycle.write().unwrap() = Some(state.clone());
        Ok(())
    }

    fn group_maintenance(
        &self,
        group_id: &GroupId,
    ) -> StorageResult<Option<GroupMaintenanceState>> {
        Ok(self.group_maintenance.read().unwrap().get(group_id).cloned())
    }

    fn put_group_maintenance(&self, state: &GroupMaintenanceState) -> StorageResult<()> {
        self.mirror_put("group_maintenance", state.group_id.as_slice().to_vec(), state);
        self.group_maintenance
            .write()
            .unwrap()
            .insert(state.group_id.clone(), state.clone());
        Ok(())
    }

    fn delete_group_maintenance(&self, group_id: &GroupId) -> StorageResult<()> {
        self.group_maintenance.write().unwrap().remove(group_id);
        self.mirror_delete("group_maintenance", group_id.as_slice().to_vec());
        Ok(())
    }

    fn put_maintenance_obligation(&self, record: &MaintenanceObligation) -> StorageResult<()> {
        self.mirror_put("maintenance_obligations", record.id.as_slice().to_vec(), record);
        self.maintenance_obligations
            .write()
            .unwrap()
            .insert(record.id.clone(), record.clone());
        Ok(())
    }

    fn maintenance_obligation(
        &self,
        id: &MessageId,
    ) -> StorageResult<Option<MaintenanceObligation>> {
        Ok(self.maintenance_obligations.read().unwrap().get(id).cloned())
    }

    fn list_maintenance_obligations(&self) -> StorageResult<Vec<MaintenanceObligation>> {
        Ok(self.maintenance_obligations.read().unwrap().values().cloned().collect())
    }

    fn list_maintenance_obligations_for_group(
        &self,
        group_id: &GroupId,
    ) -> StorageResult<Vec<MaintenanceObligation>> {
        Ok(self
            .maintenance_obligations
            .read()
            .unwrap()
            .values()
            .filter(|record| &record.group_id == group_id)
            .cloned()
            .collect())
    }

    fn delete_maintenance_obligation(&self, id: &MessageId) -> StorageResult<()> {
        self.maintenance_obligations.write().unwrap().remove(id);
        self.mirror_delete("maintenance_obligations", id.as_slice().to_vec());
        Ok(())
    }

    fn put_group_evolution(&self, record: &DurableGroupEvolution) -> StorageResult<()> {
        self.mirror_put("group_evolutions", record.id.as_slice().to_vec(), record);
        self.group_evolutions
            .write()
            .unwrap()
            .insert(record.id.clone(), record.clone());
        Ok(())
    }

    fn group_evolution(&self, id: &MessageId) -> StorageResult<Option<DurableGroupEvolution>> {
        Ok(self.group_evolutions.read().unwrap().get(id).cloned())
    }

    fn list_group_evolutions(&self) -> StorageResult<Vec<DurableGroupEvolution>> {
        Ok(self.group_evolutions.read().unwrap().values().cloned().collect())
    }

    fn list_group_evolutions_for_group(
        &self,
        group_id: &GroupId,
    ) -> StorageResult<Vec<DurableGroupEvolution>> {
        Ok(self
            .group_evolutions
            .read()
            .unwrap()
            .values()
            .filter(|record| &record.group_id == group_id)
            .cloned()
            .collect())
    }

    fn delete_group_evolution(&self, id: &MessageId) -> StorageResult<()> {
        self.group_evolutions.write().unwrap().remove(id);
        self.mirror_delete("group_evolutions", id.as_slice().to_vec());
        Ok(())
    }

    fn put_transport_fanout(&self, record: &DurableTransportFanout) -> StorageResult<()> {
        self.mirror_put("transport_fanouts", record.id.as_slice().to_vec(), record);
        self.transport_fanouts
            .write()
            .unwrap()
            .insert(record.id.clone(), record.clone());
        Ok(())
    }

    fn transport_fanout(&self, id: &MessageId) -> StorageResult<Option<DurableTransportFanout>> {
        Ok(self.transport_fanouts.read().unwrap().get(id).cloned())
    }

    fn list_transport_fanouts(&self) -> StorageResult<Vec<DurableTransportFanout>> {
        Ok(self.transport_fanouts.read().unwrap().values().cloned().collect())
    }

    fn delete_transport_fanout(&self, id: &MessageId) -> StorageResult<()> {
        self.transport_fanouts.write().unwrap().remove(id);
        self.mirror_delete("transport_fanouts", id.as_slice().to_vec());
        Ok(())
    }

    fn periodic_maintenance_policy(&self) -> StorageResult<PeriodicMaintenancePolicy> {
        Ok(*self.periodic_maintenance_policy.read().unwrap())
    }

    fn put_periodic_maintenance_policy(
        &self,
        policy: PeriodicMaintenancePolicy,
    ) -> StorageResult<()> {
        self.mirror_put("periodic_maintenance_policy", b"singleton".to_vec(), &policy);
        *self.periodic_maintenance_policy.write().unwrap() = policy;
        Ok(())
    }
}

impl PrivateKeyPackageStorage for WasmStubStorage {
    fn put_issued_private_key_package(
        &self,
        record: &IssuedPrivateKeyPackage,
    ) -> StorageResult<()> {
        self.mirror_put(
            "issued_private_key_packages",
            record.key_package_ref.clone(),
            record,
        );
        self.issued_private_key_packages
            .write()
            .unwrap()
            .insert(record.key_package_ref.clone(), record.clone());
        Ok(())
    }

    fn issued_private_key_package(
        &self,
        key_package_ref: &[u8],
    ) -> StorageResult<Option<IssuedPrivateKeyPackage>> {
        Ok(self
            .issued_private_key_packages
            .read()
            .unwrap()
            .get(key_package_ref)
            .cloned())
    }

    fn list_issued_private_key_packages(&self) -> StorageResult<Vec<IssuedPrivateKeyPackage>> {
        let mut records: Vec<IssuedPrivateKeyPackage> = self
            .issued_private_key_packages
            .read()
            .unwrap()
            .values()
            .cloned()
            .collect();
        records.sort_by_key(|record| record.issued_at);
        Ok(records)
    }

    fn delete_issued_private_key_package(&self, key_package_ref: &[u8]) -> StorageResult<()> {
        self.issued_private_key_packages.write().unwrap().remove(key_package_ref);
        self.mirror_delete("issued_private_key_packages", key_package_ref.to_vec());
        Ok(())
    }
}

impl RosterTagKeyStorage for WasmStubStorage {
    fn record_roster_tag_keys(
        &self,
        group_id: &GroupId,
        keys: &[RosterTagKey],
        seen_at: u64,
    ) -> StorageResult<()> {
        let mut table = self.roster_tag_keys.write().unwrap();
        for key in keys {
            let bucket_key = (group_id.clone(), key.slot);
            let bucket = table.entry(bucket_key).or_default();
            match bucket
                .iter_mut()
                .find(|(existing, _)| existing.tag_signature_key == key.tag_signature_key)
            {
                // "A pair already recorded keeps the later of the two
                // times, and is held as removed once either sighting was."
                Some((existing, existing_seen_at)) => {
                    *existing_seen_at = (*existing_seen_at).max(seen_at);
                    existing.held_as_removed = existing.held_as_removed || key.held_as_removed;
                }
                None => bucket.push((key.clone(), seen_at)),
            }
        }
        for key in keys {
            let bucket_key = (group_id.clone(), key.slot);
            if let Some(bucket) = table.get(&bucket_key) {
                mirror_roster_tag_bucket(self, group_id, &key.slot, bucket);
            }
        }
        Ok(())
    }

    fn prune_roster_tag_keys(&self, before: u64, per_slot: usize) -> StorageResult<()> {
        let mut table = self.roster_tag_keys.write().unwrap();
        let mut emptied = Vec::new();
        for (bucket_key, entries) in table.iter_mut() {
            // Drop by time first; the per-slot rank exception below applies
            // only to entries that already survived this.
            entries.retain(|(_, seen_at)| *seen_at >= before);
            if entries.is_empty() {
                emptied.push(bucket_key.clone());
                continue;
            }
            let mut ranked: Vec<usize> = (0..entries.len()).collect();
            ranked.sort_by_key(|&index| std::cmp::Reverse(entries[index].1));
            let mut keep = vec![false; entries.len()];
            for &index in ranked.iter().take(per_slot) {
                keep[index] = true;
            }
            // "except the slot's most recently seen key held as removed:
            // that one goes only by time" — exempt from the rank cutoff,
            // not from the `before` cutoff already applied above.
            if let Some((exception_index, _)) = entries
                .iter()
                .enumerate()
                .filter(|(_, (key, _))| key.held_as_removed)
                .max_by_key(|(_, (_, seen_at))| *seen_at)
            {
                keep[exception_index] = true;
            }
            let mut position = 0;
            entries.retain(|_| {
                let kept = keep[position];
                position += 1;
                kept
            });
        }
        for bucket_key in &emptied {
            table.remove(bucket_key);
        }
        let updates: Vec<((GroupId, [u8; 32]), Vec<(RosterTagKey, u64)>)> = table
            .iter()
            .map(|(key, bucket)| (key.clone(), bucket.clone()))
            .collect();
        drop(table);
        for ((group_id, slot), bucket) in &updates {
            mirror_roster_tag_bucket(self, group_id, slot, bucket);
        }
        for (group_id, slot) in &emptied {
            self.mirror_delete("roster_tag_keys", group_slot_key(group_id, slot));
        }
        Ok(())
    }

    fn renew_roster_tag_keys(
        &self,
        group_id: &GroupId,
        slot: &[u8; 32],
        since: u64,
        seen_at: u64,
    ) -> StorageResult<()> {
        let mut table = self.roster_tag_keys.write().unwrap();
        if let Some(bucket) = table.get_mut(&(group_id.clone(), *slot)) {
            for (_, existing_seen_at) in bucket.iter_mut() {
                if *existing_seen_at >= since {
                    *existing_seen_at = (*existing_seen_at).max(seen_at);
                }
            }
            mirror_roster_tag_bucket(self, group_id, slot, bucket);
        }
        Ok(())
    }

    fn hold_roster_tag_keys_as_removed(
        &self,
        group_id: &GroupId,
        slot: &[u8; 32],
        since: u64,
    ) -> StorageResult<()> {
        let mut table = self.roster_tag_keys.write().unwrap();
        if let Some(bucket) = table.get_mut(&(group_id.clone(), *slot)) {
            for (key, seen_at) in bucket.iter_mut() {
                if *seen_at >= since {
                    key.held_as_removed = true;
                }
            }
            mirror_roster_tag_bucket(self, group_id, slot, bucket);
        }
        Ok(())
    }

    fn roster_tag_keys(&self, group_id: &GroupId, since: u64) -> StorageResult<Vec<RosterTagKey>> {
        let table = self.roster_tag_keys.read().unwrap();
        let mut slots: Vec<[u8; 32]> = table
            .keys()
            .filter(|(group, _)| group == group_id)
            .map(|(_, slot)| *slot)
            .collect();
        slots.sort();
        let mut result = Vec::new();
        for slot in slots {
            if let Some(bucket) = table.get(&(group_id.clone(), slot)) {
                let mut matching: Vec<&(RosterTagKey, u64)> = bucket
                    .iter()
                    .filter(|(_, seen_at)| *seen_at >= since)
                    .collect();
                matching.sort_by_key(|(_, seen_at)| std::cmp::Reverse(*seen_at));
                result.extend(matching.into_iter().map(|(key, _)| key.clone()));
            }
        }
        Ok(result)
    }
}

impl SiblingAddStorage for WasmStubStorage {
    fn record_sibling_adds(
        &self,
        group_id: &GroupId,
        slots: &[[u8; 32]],
        added_at: u64,
    ) -> StorageResult<()> {
        let mut table = self.sibling_adds.write().unwrap();
        for slot in slots {
            let key = (group_id.clone(), *slot);
            let entry = table.entry(key).or_insert(added_at);
            *entry = (*entry).max(added_at);
            self.mirror_put("sibling_adds", group_slot_key(group_id, slot), entry);
        }
        let cutoff = added_at.saturating_sub(SIBLING_ADD_RETENTION_SECS);
        let mut pruned = Vec::new();
        table.retain(|key, at| {
            let keep = *at >= cutoff;
            if !keep {
                pruned.push(key.clone());
            }
            keep
        });
        for (group_id, slot) in &pruned {
            self.mirror_delete("sibling_adds", group_slot_key(group_id, slot));
        }
        Ok(())
    }

    fn sibling_adds(&self) -> StorageResult<Vec<SiblingAdd>> {
        let mut adds: Vec<SiblingAdd> = self
            .sibling_adds
            .read()
            .unwrap()
            .iter()
            .map(|((group_id, slot), added_at)| SiblingAdd {
                group_id: group_id.clone(),
                slot: *slot,
                added_at: *added_at,
            })
            .collect();
        adds.sort_by_key(|add| add.added_at);
        Ok(adds)
    }

    fn forget_sibling_add(&self, add: &SiblingAdd) -> StorageResult<()> {
        let key = (add.group_id.clone(), add.slot);
        let mut table = self.sibling_adds.write().unwrap();
        // "unless the pair was recorded again since" — only forget if the
        // stored time still matches exactly what's being forgotten; a
        // later `record_sibling_adds` call already bumped it past this.
        if table.get(&key) == Some(&add.added_at) {
            table.remove(&key);
            self.mirror_delete("sibling_adds", group_slot_key(&add.group_id, &add.slot));
        }
        Ok(())
    }
}

impl StorageProvider for WasmStubStorage {
    type Mls = MemoryStorage;

    fn mls_storage(&self) -> &Self::Mls {
        &self.mls
    }

    fn pending_ref_high_water(&self) -> StorageResult<u64> {
        // No durable writer has ever bumped this in this stub: every
        // pending-ref/outbound-fanout path above stores rows keyed by their
        // own id, not a monotonic high-water mark, so there is nothing real
        // to report yet. `0` is the documented value for "a known empty
        // history" — accurate for a fresh store, but not re-derived from
        // actual persisted state the way a real backend must.
        Ok(0)
    }

    fn backend(&self) -> Backend {
        // `cgka_traits::types::Backend` (at least at the commit this crate
        // pins) has exactly one variant, `Sqlite` — there is no variant for
        // an in-memory/IndexedDB-backed provider like this one. Returning
        // it here is inaccurate, not a considered choice; it's the only
        // value this return type can hold. Flagging rather than hiding it:
        // upstream needs a new variant before any caller can tell backends
        // apart via this method.
        Backend::Sqlite
    }

    fn maintenance_storage(&self) -> Option<&dyn MaintenanceStorage> {
        Some(self)
    }

    fn private_key_package_storage(&self) -> Option<&dyn PrivateKeyPackageStorage> {
        Some(self)
    }

    fn roster_tag_key_storage(&self) -> Option<&dyn RosterTagKeyStorage> {
        Some(self)
    }

    fn sibling_add_storage(&self) -> Option<&dyn SiblingAddStorage> {
        Some(self)
    }
}

/// Generic replacement for what used to be a hand-written `idb_mirror_*` /
/// `idb_mirror_delete_*` pair per type (group, message, roster — one
/// function each, times two for the wasm32/native split). Every store this
/// crate mirrors to IndexedDB goes through these two functions now; adding
/// a new store is a call site, not four new functions.
impl WasmStubStorage {
fn mirror_put<T: Serialize>(&self, store: &'static str, key: Vec<u8>, value: &T) {
    #[cfg(target_arch = "wasm32")]
    if let Ok(bytes) = serde_json::to_vec(value) {
        idb::mirror_put(self.idb_namespace.clone(), store, key, bytes);
    }
    #[cfg(not(target_arch = "wasm32"))]
    {
        let _ = (&self.idb_namespace, store, key, value);
    }
}

fn mirror_sensitive_put<T: Serialize>(&self, store: &'static str, key: Vec<u8>, value: &T) {
    #[cfg(target_arch = "wasm32")]
    if let Ok(bytes) = serde_json::to_vec(value) {
        idb::mirror_put_sensitive(
            self.idb_namespace.clone(),
            store,
            key,
            zeroize::Zeroizing::new(bytes),
        );
    }
    #[cfg(not(target_arch = "wasm32"))]
    {
        let _ = (&self.idb_namespace, store, key, value);
    }
}

fn mirror_delete(&self, store: &'static str, key: Vec<u8>) {
    #[cfg(target_arch = "wasm32")]
    idb::mirror_delete(self.idb_namespace.clone(), store, key);
    #[cfg(not(target_arch = "wasm32"))]
    {
        let _ = (&self.idb_namespace, store, key);
    }
}
}

/// Byte key for a store keyed by `(GroupId, MessageId)` — `changes_not_delivered`
/// and `disband_candidates`. Length-prefixes the first component so no byte
/// sequence can straddle the boundary between the two and collide with a
/// different `(group, id)` pair.
fn composite_key(group_id: &GroupId, message_id: &MessageId) -> Vec<u8> {
    let group_bytes = group_id.as_slice();
    let mut key = (group_bytes.len() as u32).to_be_bytes().to_vec();
    key.extend_from_slice(group_bytes);
    key.extend_from_slice(message_id.as_slice());
    key
}

/// Same shape as `composite_key`, for the `(GroupId, [u8; 32])`-keyed
/// stores (`roster_tag_keys`, `sibling_adds`) — a fixed-size slot doesn't
/// need length-prefixing itself, but the leading `GroupId` still does, for
/// the same reason `composite_key` prefixes it.
fn group_slot_key(group_id: &GroupId, slot: &[u8; 32]) -> Vec<u8> {
    let group_bytes = group_id.as_slice();
    let mut key = (group_bytes.len() as u32).to_be_bytes().to_vec();
    key.extend_from_slice(group_bytes);
    key.extend_from_slice(slot);
    key
}

/// Inverse of `group_slot_key`, needed on hydrate for `roster_tag_keys` and
/// `sibling_adds`: neither store's mirrored *value* carries its own
/// `GroupId` (a `roster_tag_keys` bucket's entries carry `slot` but not
/// which group they belong to; `sibling_adds`' value is a bare `u64`), so
/// the raw IndexedDB key is the only source of it. A malformed key here
/// would mean this crate's own `group_slot_key` and this decoder have
/// drifted apart — an internal bug, not bad persisted data — so this
/// reports it as a decode error rather than silently dropping the row.
fn decode_group_slot_key(bytes: &[u8]) -> Result<(GroupId, [u8; 32]), serde_json::Error> {
    use serde::de::Error as _;
    let malformed = || serde_json::Error::custom("malformed group_slot_key");
    if bytes.len() < 4 {
        return Err(malformed());
    }
    let group_len = u32::from_be_bytes(bytes[0..4].try_into().unwrap()) as usize;
    let group_end = 4usize.checked_add(group_len).ok_or_else(malformed)?;
    if bytes.len() != group_end + 32 {
        return Err(malformed());
    }
    let group_id = GroupId::new(bytes[4..group_end].to_vec());
    let mut slot = [0u8; 32];
    slot.copy_from_slice(&bytes[group_end..group_end + 32]);
    Ok((group_id, slot))
}

/// Mirrors one `roster_tag_keys` bucket, converting each `RosterTagKey` to
/// its `StoredRosterTagKey` shadow first (see that type's doc for why).
fn mirror_roster_tag_bucket(
    storage: &WasmStubStorage,
    group_id: &GroupId,
    slot: &[u8; 32],
    bucket: &[(RosterTagKey, u64)],
) {
    let shadow: Vec<(StoredRosterTagKey, u64)> = bucket
        .iter()
        .map(|(key, seen_at)| (StoredRosterTagKey::from(key), *seen_at))
        .collect();
    storage.mirror_put("roster_tag_keys", group_slot_key(group_id, slot), &shadow);
}

/// Every IndexedDB store this crate's mirror put/delete helpers
/// write to, except `key_package_bundles` (persisted in the private snapshot).
/// `hydrate`
/// fetches exactly this list; `hydrate_from_rows` dispatches each by name.
/// Adding a new mirrored store means adding it here and to the `match` in
/// `hydrate_from_rows` — nothing else needs to change.
#[cfg_attr(not(target_arch = "wasm32"), allow(dead_code))]
const MIRRORED_STORES: &[&str] = &[
    "groups",
    "messages",
    "rosters",
    "queued_outbound_intents",
    "own_commit_intents",
    "changes_not_delivered",
    "outbound_fanouts",
    "leave_requests",
    "disband_requests",
    "disband_candidates",
    "disband_tombstones",
    "welcomes",
    "capability_requirements",
    "convergence_policies",
    "convergence_passes",
    "deferred_peel_generations",
    "member_validation_markers",
    "account_device_signers",
    "account_device_history_keys",
    "device_group_welcome_expectations",
    // The four optional-accessor stores (MaintenanceStorage,
    // PrivateKeyPackageStorage, RosterTagKeyStorage, SiblingAddStorage).
    "key_package_lifecycle",
    "group_maintenance",
    "maintenance_obligations",
    "group_evolutions",
    "transport_fanouts",
    "periodic_maintenance_policy",
    "issued_private_key_packages",
    "roster_tag_keys",
    "sibling_adds",
];

impl WasmStubStorage {
    /// Pure hydration core: given every mirrored store's rows as raw
    /// `(key, value)` IndexedDB bytes, keyed by store name, repopulate the
    /// in-memory cache. Kept separate from the actual IndexedDB fetch
    /// (`hydrate`, wasm32-only, unverifiable without a browser) so this —
    /// the part most likely to have bugs — runs under `cargo test` on a
    /// normal host.
    ///
    /// Restores `next_roster_revision` to one past the highest persisted
    /// revision, not zero: the trait requires a `(group, revision)` pair
    /// never repeat, including across a reload, so resuming the counter
    /// where it left off is load-bearing, not an optimization.
    ///
    /// `messages` and `outbound_fanouts` are order-sensitive in their owning
    /// traits (`MessageStorage`'s doc: "every message listing ... MUST
    /// return rows in insertion (arrival) order"; `OutboundFanoutStorage`
    /// similarly for staging order), but rows come back from `get_all`'s
    /// `IDBCursor` in ascending *key* order, which is message/fanout id
    /// order — unrelated to arrival order. Both are mirrored as `(sequence,
    /// record)` tuples (see `message_sequences`'s doc) specifically so this
    /// method can sort by `sequence` before rebuilding `message_order` /
    /// `fanout_order`, rather than trusting `take`'s row order directly.
    #[cfg_attr(not(target_arch = "wasm32"), allow(dead_code))]
    fn hydrate_from_rows(
        &self,
        mut rows_by_store: HashMap<&'static str, Vec<(Vec<u8>, Vec<u8>)>>,
    ) -> Result<(), serde_json::Error> {
        let mut take = |store: &'static str| rows_by_store.remove(store).unwrap_or_default();
        // Handle this secret-bearing store first, and hold each decrypted JSON
        // row in Zeroizing so an error in a later store cannot leave its
        // serialized private key buffer to an ordinary Vec drop.
        let mut history_keys = self.account_device_history_keys.write().unwrap();
        for (identity, bytes) in take("account_device_history_keys") {
            let bytes = zeroize::Zeroizing::new(bytes);
            let stored: StoredAccountDeviceHistoryKey = serde_json::from_slice(&bytes)?;
            let key = AccountDeviceHistoryKey {
                marmot_identity: MemberId::new(identity),
                ciphersuite: stored.ciphersuite,
                public_key: stored.public_key.clone(),
                private_key: zeroize::Zeroizing::new(stored.private_key.clone()),
            };
            history_keys.insert(key.marmot_identity.clone(), key);
        }
        drop(history_keys);

        // Shared with `next_mirror_sequence`'s restoration below: both the
        // messages and outbound-fanouts blocks feed into the same counter,
        // since both draw from it in the live code (see
        // `mirror_sequence_for`'s doc on why one shared counter is fine).
        let mut max_mirror_sequence = 0u64;

        let mut groups = self.groups.write().unwrap();
        for (_, bytes) in take("groups") {
            let group: Group = serde_json::from_slice(&bytes)?;
            groups.insert(group.id.clone(), group);
        }
        drop(groups);

        // Rows come back from `get_all` in ascending IndexedDB *key* (id)
        // order, unrelated to arrival order. `MessageStorage`'s doc requires
        // true arrival order, so sort by each row's own mirrored sequence
        // (see `message_sequences`'s doc) before rebuilding `message_order`,
        // rather than trusting the order `take` handed back.
        let mut decoded_messages: Vec<(u64, MessageRecord)> = take("messages")
            .into_iter()
            .map(|(_, bytes)| serde_json::from_slice::<(u64, MessageRecord)>(&bytes))
            .collect::<Result<_, _>>()?;
        decoded_messages.sort_by_key(|(sequence, _)| *sequence);
        let mut messages = self.messages.write().unwrap();
        let mut order = self.message_order.write().unwrap();
        let mut message_sequences = self.message_sequences.write().unwrap();
        for (sequence, record) in decoded_messages {
            max_mirror_sequence = max_mirror_sequence.max(sequence);
            if !messages.contains_key(&record.id) {
                order.push(record.id.clone());
            }
            message_sequences.insert(record.id.clone(), sequence);
            messages.insert(record.id.clone(), record);
        }
        drop(messages);
        drop(order);
        drop(message_sequences);

        let mut rosters = self.committed_rosters.write().unwrap();
        let mut max_revision = 0u64;
        for (key, bytes) in take("rosters") {
            let stored: StoredRoster = serde_json::from_slice(&bytes)?;
            max_revision = max_revision.max(stored.revision);
            let roster: CommittedRoster = stored.into();
            rosters.insert(GroupId::new(key), roster);
        }
        drop(rosters);
        self.next_roster_revision
            .fetch_max(max_revision.saturating_add(1), Ordering::SeqCst);

        let mut queued = self.queued_outbound_intents.write().unwrap();
        for (_, bytes) in take("queued_outbound_intents") {
            let record: QueuedOutboundIntent = serde_json::from_slice(&bytes)?;
            queued.insert(record.id.clone(), record);
        }
        drop(queued);

        let mut own_commits = self.own_commit_intents.write().unwrap();
        for (_, bytes) in take("own_commit_intents") {
            let record: OwnCommitIntent = serde_json::from_slice(&bytes)?;
            own_commits.insert(record.commit_id.clone(), record);
        }
        drop(own_commits);

        // The value carries its own `(group_id, commit_id)` already, so the
        // raw IndexedDB key (`composite_key`'s bytes) is redundant here —
        // decoding it back would be strictly more work for no benefit.
        let mut changes = self.changes_not_delivered.write().unwrap();
        for (_, bytes) in take("changes_not_delivered") {
            let record: ChangeNotDelivered = serde_json::from_slice(&bytes)?;
            changes.insert((record.group_id.clone(), record.commit_id.clone()), record);
        }
        drop(changes);

        // Same reasoning as `messages` above: sort by mirrored sequence,
        // not IndexedDB key order, before rebuilding `fanout_order`.
        let mut decoded_fanouts: Vec<(u64, OutboundFanout)> = take("outbound_fanouts")
            .into_iter()
            .map(|(_, bytes)| serde_json::from_slice::<(u64, OutboundFanout)>(&bytes))
            .collect::<Result<_, _>>()?;
        decoded_fanouts.sort_by_key(|(sequence, _)| *sequence);
        let mut fanouts = self.outbound_fanouts.write().unwrap();
        let mut fanout_order = self.fanout_order.write().unwrap();
        let mut fanout_sequences = self.fanout_sequences.write().unwrap();
        for (sequence, fanout) in decoded_fanouts {
            max_mirror_sequence = max_mirror_sequence.max(sequence);
            if !fanouts.contains_key(fanout.message_id()) {
                fanout_order.push(fanout.message_id().clone());
            }
            fanout_sequences.insert(fanout.message_id().clone(), sequence);
            fanouts.insert(fanout.message_id().clone(), fanout);
        }
        drop(fanouts);
        drop(fanout_order);
        drop(fanout_sequences);
        self.next_mirror_sequence
            .fetch_max(max_mirror_sequence.saturating_add(1), Ordering::SeqCst);

        let mut leave_requests = self.leave_requests.write().unwrap();
        for (_, bytes) in take("leave_requests") {
            let request: LeaveRequest = serde_json::from_slice(&bytes)?;
            leave_requests.insert(request.group_id.clone(), request);
        }
        drop(leave_requests);

        let mut disband_requests = self.disband_requests.write().unwrap();
        for (_, bytes) in take("disband_requests") {
            let request: DisbandRequest = serde_json::from_slice(&bytes)?;
            disband_requests.insert(request.group_id.clone(), request);
        }
        drop(disband_requests);

        let mut disband_candidates = self.disband_candidates.write().unwrap();
        for (_, bytes) in take("disband_candidates") {
            let candidate: DisbandCandidate = serde_json::from_slice(&bytes)?;
            disband_candidates.insert(
                (candidate.group_id.clone(), candidate.commit_id.clone()),
                candidate,
            );
        }
        drop(disband_candidates);

        // `DisbandTombstone` has no `group_id` field of its own (see its
        // doc: it deliberately carries no foreign key), so this is the one
        // non-roster store where the raw IndexedDB key *is* the only source
        // of the group id.
        let mut tombstones = self.disband_tombstones.write().unwrap();
        for (key, bytes) in take("disband_tombstones") {
            let tombstone: DisbandTombstone = serde_json::from_slice(&bytes)?;
            tombstones.insert(GroupId::new(key), tombstone);
        }
        drop(tombstones);

        let mut welcomes = self.welcomes.write().unwrap();
        for (_, bytes) in take("welcomes") {
            let welcome: PendingWelcome = serde_json::from_slice(&bytes)?;
            welcomes.insert(welcome.message_id.clone(), welcome);
        }
        drop(welcomes);

        // `Feature` is `Feature(&'static str)` — "callers construct these
        // as constants at registry population time" (its own doc comment).
        // There is no registry of every `Feature` this crate could ever see
        // to match persisted bytes against (feature strings are defined
        // ad hoc, per consumer crate, all over the MDK codebase — e.g.
        // `Feature("self-remove")`, `Feature("marmot.feature....")`), so
        // there is no way to hand back an existing `&'static str` for an
        // arbitrary persisted name — `intern_static_str` mints one, at most
        // once per distinct name, not once per call (see its doc).
        // `CapabilityRequirement` itself can't be deserialized directly from
        // owned bytes either — see `StoredCapabilityRequirement`'s doc; its
        // `description` goes through the same interning for the same reason.
        let mut capabilities = self.capability_requirements.write().unwrap();
        for (key, bytes) in take("capability_requirements") {
            let stored: StoredCapabilityRequirement = serde_json::from_slice(&bytes)?;
            let requirement = CapabilityRequirement {
                requires: stored.requires,
                level: stored.level,
                description: self.intern_static_str(&stored.description),
            };
            let name = String::from_utf8_lossy(&key);
            let feature = Feature(self.intern_static_str(&name));
            capabilities.insert(feature, requirement);
        }
        drop(capabilities);

        // Opaque bytes with no self-identifying group id inside the value
        // (same shape as `rosters`): the raw key is the only source of it.
        let mut policies = self.convergence_policies.write().unwrap();
        for (key, bytes) in take("convergence_policies") {
            let policy: Vec<u8> = serde_json::from_slice(&bytes)?;
            policies.insert(GroupId::new(key), policy);
        }
        drop(policies);

        let mut passes = self.convergence_passes.write().unwrap();
        for (_, bytes) in take("convergence_passes") {
            let pass: DurableConvergencePass = serde_json::from_slice(&bytes)?;
            passes.insert(pass.group_id.clone(), pass);
        }
        drop(passes);

        let mut generations = self.deferred_peel_generations.write().unwrap();
        for (_, bytes) in take("deferred_peel_generations") {
            let generation: DeferredPeelGeneration = serde_json::from_slice(&bytes)?;
            generations.insert(generation.group_id.clone(), generation);
        }
        drop(generations);

        // Same shape as `convergence_policies`: opaque bytes, key-derived id.
        let mut markers = self.member_validation_markers.write().unwrap();
        for (key, bytes) in take("member_validation_markers") {
            let marker: Vec<u8> = serde_json::from_slice(&bytes)?;
            markers.insert(GroupId::new(key), marker);
        }
        drop(markers);

        let mut signers = self.account_device_signers.write().unwrap();
        for (_, bytes) in take("account_device_signers") {
            let binding: AccountDeviceSignerBinding = serde_json::from_slice(&bytes)?;
            signers.insert(binding.marmot_identity.clone(), binding);
        }
        drop(signers);

        let mut expectations = self.device_group_welcome_expectations.write().unwrap();
        for (_, bytes) in take("device_group_welcome_expectations") {
            let expectation: DeviceGroupWelcomeExpectation = serde_json::from_slice(&bytes)?;
            expectations.insert(expectation.group_id.clone(), expectation);
        }
        drop(expectations);

        // Singleton stores: `mirror_put` always overwrites the same
        // `b"singleton"` key, so `get_all` returns at most one row for each.
        if let Some((_, bytes)) = take("key_package_lifecycle").into_iter().next() {
            *self.key_package_lifecycle.write().unwrap() = Some(serde_json::from_slice(&bytes)?);
        }
        if let Some((_, bytes)) = take("periodic_maintenance_policy").into_iter().next() {
            *self.periodic_maintenance_policy.write().unwrap() = serde_json::from_slice(&bytes)?;
        }

        let mut group_maintenance = self.group_maintenance.write().unwrap();
        for (_, bytes) in take("group_maintenance") {
            let state: GroupMaintenanceState = serde_json::from_slice(&bytes)?;
            group_maintenance.insert(state.group_id.clone(), state);
        }
        drop(group_maintenance);

        let mut obligations = self.maintenance_obligations.write().unwrap();
        for (_, bytes) in take("maintenance_obligations") {
            let record: MaintenanceObligation = serde_json::from_slice(&bytes)?;
            obligations.insert(record.id.clone(), record);
        }
        drop(obligations);

        let mut evolutions = self.group_evolutions.write().unwrap();
        for (_, bytes) in take("group_evolutions") {
            let record: DurableGroupEvolution = serde_json::from_slice(&bytes)?;
            evolutions.insert(record.id.clone(), record);
        }
        drop(evolutions);

        let mut transport_fanouts = self.transport_fanouts.write().unwrap();
        for (_, bytes) in take("transport_fanouts") {
            let record: DurableTransportFanout = serde_json::from_slice(&bytes)?;
            transport_fanouts.insert(record.id.clone(), record);
        }
        drop(transport_fanouts);

        let mut issued = self.issued_private_key_packages.write().unwrap();
        for (_, bytes) in take("issued_private_key_packages") {
            let record: IssuedPrivateKeyPackage = serde_json::from_slice(&bytes)?;
            issued.insert(record.key_package_ref.clone(), record);
        }
        drop(issued);

        // The group id and slot both come from the raw key here, not the
        // value — see `decode_group_slot_key`'s doc.
        let mut roster_tag_keys = self.roster_tag_keys.write().unwrap();
        for (key, bytes) in take("roster_tag_keys") {
            let (group_id, slot) = decode_group_slot_key(&key)?;
            let stored: Vec<(StoredRosterTagKey, u64)> = serde_json::from_slice(&bytes)?;
            let bucket: Vec<(RosterTagKey, u64)> = stored
                .into_iter()
                .map(|(key, seen_at)| (key.into(), seen_at))
                .collect();
            roster_tag_keys.insert((group_id, slot), bucket);
        }
        drop(roster_tag_keys);

        let mut sibling_adds = self.sibling_adds.write().unwrap();
        for (key, bytes) in take("sibling_adds") {
            let (group_id, slot) = decode_group_slot_key(&key)?;
            let added_at: u64 = serde_json::from_slice(&bytes)?;
            sibling_adds.insert((group_id, slot), added_at);
        }
        drop(sibling_adds);

        Ok(())
    }

    /// Load every persisted row from IndexedDB into the in-memory cache,
    /// for every store `mirror_put`/`mirror_delete` ever write to (see
    /// `MIRRORED_STORES`). Must be called — and awaited — before this
    /// storage is handed to `EngineBuilder`; without it, a fresh page load
    /// starts from an empty cache regardless of what IndexedDB holds.
    #[cfg(target_arch = "wasm32")]
    pub async fn hydrate(&self) -> Result<(), wasm_bindgen::JsValue> {
        // Same-session reconnects must wait for earlier fire-and-forget
        // writes before reading the mirror, or a fresh engine can restore a
        // stale group/message snapshot.
        idb::flush(&self.idb_namespace).await?;
        let mut rows_by_store = HashMap::with_capacity(MIRRORED_STORES.len());
        for store in MIRRORED_STORES {
            let rows = idb::get_all(&self.idb_namespace, store).await?;
            let mut plaintext_rows = Vec::with_capacity(rows.len());
            for (key, value) in rows {
                let plaintext = idb::decrypt_or_migrate_row(&self.idb_namespace, store, &key, &value).await?;
                plaintext_rows.push((key, plaintext));
            }
            rows_by_store.insert(*store, plaintext_rows);
        }
        self.hydrate_from_rows(rows_by_store)
            .map_err(|error| wasm_bindgen::JsValue::from_str(&error.to_string()))
    }

}

/// First JS-facing surface for this crate: proves the wasm module loads and
/// runs inside the extension's real vite/IIFE bundle, not just under
/// `wasm-pack test` in isolation. Deliberately minimal — it does not yet
/// replace any `marmot-ts` call in `marmot-entry.js`. `wasm_bindgen` can
/// only export types/methods across the JS boundary that are themselves
/// `wasm_bindgen`-compatible, so this wraps `WasmStubStorage` rather than
/// exposing `cgka_traits` types (`Group`, `GroupId`, ...) directly; methods
/// take/return plain JS-friendly values (hex strings, `JsValue`).
#[cfg(target_arch = "wasm32")]
#[wasm_bindgen::prelude::wasm_bindgen]
pub fn encode_encrypted_media_policy_v2_json(policy_json: String) -> Result<Vec<u8>, wasm_bindgen::JsValue> {
    use cgka_traits::app_components::{encode_encrypted_media_policy_v2, EncryptedMediaPolicyV2};
    let policy: EncryptedMediaPolicyV2 = serde_json::from_str(&policy_json)
        .map_err(|error| wasm_bindgen::JsValue::from_str(&format!("invalid encrypted media policy: {error}")))?;
    encode_encrypted_media_policy_v2(&policy).map_err(|error| wasm_bindgen::JsValue::from_str(&error))
}

#[cfg(target_arch = "wasm32")]
#[wasm_bindgen::prelude::wasm_bindgen]
pub fn decode_encrypted_media_policy_v2_json(bytes: Vec<u8>) -> Result<String, wasm_bindgen::JsValue> {
    use cgka_traits::app_components::decode_encrypted_media_policy_v2;
    let policy = decode_encrypted_media_policy_v2(&bytes)
        .map_err(|error| wasm_bindgen::JsValue::from_str(&error))?;
    serde_json::to_string(&policy)
        .map_err(|error| wasm_bindgen::JsValue::from_str(&format!("could not encode encrypted media policy: {error}")))
}

#[cfg(target_arch = "wasm32")]
#[wasm_bindgen::prelude::wasm_bindgen]
pub fn encode_nostr_routing_v1_json(routing_json: String) -> Result<Vec<u8>, wasm_bindgen::JsValue> {
    use cgka_traits::app_components::{encode_nostr_routing_v1, NostrRoutingV1};
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct RoutingInput {
        nostr_group_id: Vec<u8>,
        relays: Vec<String>,
    }
    let input: RoutingInput = serde_json::from_str(&routing_json)
        .map_err(|error| wasm_bindgen::JsValue::from_str(&format!("invalid Nostr routing: {error}")))?;
    let nostr_group_id: [u8; 32] = input.nostr_group_id.try_into()
        .map_err(|_| wasm_bindgen::JsValue::from_str("Nostr routing id must contain 32 bytes"))?;
    let routing = NostrRoutingV1::new(nostr_group_id, input.relays)
        .map_err(|error| wasm_bindgen::JsValue::from_str(&error))?;
    encode_nostr_routing_v1(&routing).map_err(|error| wasm_bindgen::JsValue::from_str(&error))
}

#[cfg(target_arch = "wasm32")]
#[wasm_bindgen::prelude::wasm_bindgen]
pub fn decode_nostr_routing_v1_json(bytes: Vec<u8>) -> Result<String, wasm_bindgen::JsValue> {
    use cgka_traits::app_components::decode_nostr_routing_v1;
    let routing = decode_nostr_routing_v1(&bytes)
        .map_err(|error| wasm_bindgen::JsValue::from_str(&error))?;
    serde_json::to_string(&routing)
        .map_err(|error| wasm_bindgen::JsValue::from_str(&format!("could not encode Nostr routing: {error}")))
}

#[cfg(target_arch = "wasm32")]
#[wasm_bindgen::prelude::wasm_bindgen]
pub fn encode_components_list_json(ids_json: String) -> Result<Vec<u8>, wasm_bindgen::JsValue> {
    use cgka_traits::app_components::{encode_components_list, AppComponentId};
    let ids: std::collections::BTreeSet<AppComponentId> = serde_json::from_str(&ids_json)
        .map_err(|error| wasm_bindgen::JsValue::from_str(&format!("invalid app component ids: {error}")))?;
    Ok(encode_components_list(&ids))
}

#[cfg(target_arch = "wasm32")]
#[wasm_bindgen::prelude::wasm_bindgen]
pub fn decode_components_list_json(bytes: Vec<u8>) -> Result<String, wasm_bindgen::JsValue> {
    use cgka_traits::app_components::decode_components_list;
    let ids = decode_components_list(&bytes)
        .map_err(|error| wasm_bindgen::JsValue::from_str(&error))?;
    serde_json::to_string(&ids)
        .map_err(|error| wasm_bindgen::JsValue::from_str(&format!("could not encode app component ids: {error}")))
}

#[cfg(target_arch = "wasm32")]
#[wasm_bindgen::prelude::wasm_bindgen]
pub fn encode_group_profile_v1_json(profile_json: String) -> Result<Vec<u8>, wasm_bindgen::JsValue> {
    use cgka_traits::app_components::{encode_group_profile_v1, GroupProfileV1};
    let profile: GroupProfileV1 = serde_json::from_str(&profile_json)
        .map_err(|error| wasm_bindgen::JsValue::from_str(&format!("invalid group profile: {error}")))?;
    encode_group_profile_v1(&profile).map_err(|error| wasm_bindgen::JsValue::from_str(&error))
}

#[cfg(target_arch = "wasm32")]
#[wasm_bindgen::prelude::wasm_bindgen]
pub fn encode_group_blossom_image_v1(
    image_hash: Vec<u8>, image_key: Vec<u8>, image_nonce: Vec<u8>,
    image_upload_key: Vec<u8>, media_type: String,
) -> Result<Vec<u8>, wasm_bindgen::JsValue> {
    use cgka_traits::app_components::{encode_group_blossom_image_v1, GroupBlossomImageV1};
    let image = GroupBlossomImageV1 {
        image_hash, image_key, image_nonce, image_upload_key, media_type,
    };
    encode_group_blossom_image_v1(&image)
        .map_err(|error| wasm_bindgen::JsValue::from_str(&error))
}

#[cfg(target_arch = "wasm32")]
#[wasm_bindgen::prelude::wasm_bindgen]
pub fn encode_admin_policy_v1_json(admins_json: String) -> Result<Vec<u8>, wasm_bindgen::JsValue> {
    use cgka_traits::app_components::encode_quic_varint;
    let admins: Vec<String> = serde_json::from_str(&admins_json)
        .map_err(|error| wasm_bindgen::JsValue::from_str(&format!("invalid admin policy: {error}")))?;
    let mut keys = admins.into_iter().map(|key| {
        let bytes = hex::decode(&key)
            .map_err(|error| wasm_bindgen::JsValue::from_str(&format!("invalid admin public key: {error}")))?;
        <[u8; 32]>::try_from(bytes.as_slice())
            .map_err(|_| wasm_bindgen::JsValue::from_str("admin public keys must contain 32 bytes"))
    }).collect::<Result<Vec<_>, _>>()?;
    keys.sort_unstable();
    keys.dedup();
    if keys.is_empty() {
        return Err(wasm_bindgen::JsValue::from_str("admin policy must contain at least one admin"));
    }
    let mut key_bytes = Vec::with_capacity(keys.len() * 32);
    for key in keys { key_bytes.extend_from_slice(&key); }
    let mut encoded = Vec::with_capacity(key_bytes.len() + 2);
    encode_quic_varint(key_bytes.len() as u64, &mut encoded);
    encoded.extend_from_slice(&key_bytes);
    Ok(encoded)
}

#[cfg(target_arch = "wasm32")]
#[wasm_bindgen::prelude::wasm_bindgen]
pub fn encode_message_retention_v1_json(value_json: String) -> Result<Vec<u8>, wasm_bindgen::JsValue> {
    let seconds: u64 = serde_json::from_str(&value_json)
        .map_err(|error| wasm_bindgen::JsValue::from_str(&format!("invalid message-retention value: {error}")))?;
    Ok(seconds.to_be_bytes().to_vec())
}

#[cfg(target_arch = "wasm32")]
fn decode_admin_policy_component(bytes: &[u8]) -> Result<Vec<String>, String> {
    let (length, prefix) = decode_quic_varint(bytes)?;
    let length = usize::try_from(length).map_err(|_| "admin policy length overflow")?;
    if length == 0 || length % 32 != 0 || prefix.checked_add(length) != Some(bytes.len()) {
        return Err("malformed group admin policy".into());
    }
    let keys: Vec<&[u8]> = bytes[prefix..].chunks_exact(32).collect();
    if keys.windows(2).any(|pair| pair[0] >= pair[1]) {
        return Err("group admin policy keys are not sorted and unique".into());
    }
    Ok(keys.into_iter().map(hex::encode).collect())
}

#[cfg(target_arch = "wasm32")]
fn decode_message_retention_component(bytes: &[u8]) -> Result<u64, String> {
    let encoded: [u8; 8] = bytes.try_into()
        .map_err(|_| "malformed group message-retention data")?;
    Ok(u64::from_be_bytes(encoded))
}

#[cfg(target_arch = "wasm32")]
#[wasm_bindgen::prelude::wasm_bindgen]
pub fn decode_group_blossom_image_v1(bytes: Vec<u8>) -> Result<wasm_bindgen::JsValue, wasm_bindgen::JsValue> {
    use cgka_traits::app_components::decode_group_blossom_image_v1;
    let image = decode_group_blossom_image_v1(&bytes)
        .map_err(|error| wasm_bindgen::JsValue::from_str(&error))?;
    let result = js_sys::Array::new();
    result.push(&wasm_bindgen::JsValue::from_bool(image.is_present()));
    result.push(&js_sys::Uint8Array::from(image.image_hash.as_slice()).into());
    result.push(&js_sys::Uint8Array::from(image.image_key.as_slice()).into());
    result.push(&js_sys::Uint8Array::from(image.image_nonce.as_slice()).into());
    result.push(&js_sys::Uint8Array::from(image.image_upload_key.as_slice()).into());
    result.push(&wasm_bindgen::JsValue::from_str(&image.media_type));
    Ok(result.into())
}

#[cfg(target_arch = "wasm32")]
#[wasm_bindgen::prelude::wasm_bindgen]
pub struct MarmotStorageHandle(WasmStubStorage);

#[cfg(target_arch = "wasm32")]
#[derive(Serialize, Deserialize)]
struct PrivateMlsSnapshot {
    version: u8,
    openmls_entries: Vec<(String, String)>,
    key_package_bundles: Vec<(String, String)>,
}

#[cfg(target_arch = "wasm32")]
fn serialize_private_mls_state(
    storage: &MemoryStorage,
    key_package_bundles: &RwLock<HashMap<Vec<u8>, StoredKeyPackageBundle>>,
) -> Result<String, wasm_bindgen::JsValue> {
    let openmls_entries = {
        let values = storage.values.read().map_err(|_| {
            wasm_bindgen::JsValue::from_str("OpenMLS storage lock poisoned")
        })?;
        values.iter().map(|(key, value)| (hex::encode(key), hex::encode(value))).collect()
    };
    let bundles = key_package_bundles.read().map_err(|_| {
        wasm_bindgen::JsValue::from_str("KeyPackage bundle storage lock poisoned")
    })?;
    let key_package_bundles = bundles.values()
        .map(|bundle| (hex::encode(&bundle.storage_key), hex::encode(bundle.value.as_slice())))
        .collect();
    serde_json::to_string(&PrivateMlsSnapshot { version: 1, openmls_entries, key_package_bundles })
        .map_err(|error| wasm_bindgen::JsValue::from_str(&format!("could not encode private MLS snapshot: {error}")))
}

#[cfg(target_arch = "wasm32")]
fn restore_private_mls_state(
    storage: &MemoryStorage,
    key_package_bundles: &RwLock<HashMap<Vec<u8>, StoredKeyPackageBundle>>,
    snapshot_json: &str,
) -> Result<(), wasm_bindgen::JsValue> {
    // Snapshots written before the private-bundle envelope contained only the
    // OpenMLS key/value map. Continue to load them as an empty bundle set.
    if snapshot_json.trim_start().starts_with('[') {
        return restore_mls_values(storage, snapshot_json);
    }
    const MAX_SNAPSHOT_BYTES: usize = 96 * 1024 * 1024;
    if snapshot_json.len() > MAX_SNAPSHOT_BYTES {
        return Err(wasm_bindgen::JsValue::from_str("MLS storage snapshot exceeds 96 MiB"));
    }
    let snapshot: PrivateMlsSnapshot = serde_json::from_str(snapshot_json).map_err(|error| {
        wasm_bindgen::JsValue::from_str(&format!("invalid private MLS snapshot: {error}"))
    })?;
    if snapshot.version != 1 {
        return Err(wasm_bindgen::JsValue::from_str("unsupported private MLS snapshot version"));
    }
    let mut restored_bundles = HashMap::with_capacity(snapshot.key_package_bundles.len());
    for (key_hex, value_hex) in snapshot.key_package_bundles {
        let storage_key = hex::decode(key_hex).map_err(|error| wasm_bindgen::JsValue::from_str(&format!("invalid KeyPackage storage key: {error}")))?;
        let value = hex::decode(value_hex).map_err(|error| wasm_bindgen::JsValue::from_str(&format!("invalid KeyPackage bundle: {error}")))?;
        let bundle = StoredKeyPackageBundle { storage_key: storage_key.clone(), value: zeroize::Zeroizing::new(value) };
        if restored_bundles.insert(storage_key, bundle).is_some() {
            return Err(wasm_bindgen::JsValue::from_str("private MLS snapshot contains a duplicate KeyPackage bundle"));
        }
    }
    let mut current = key_package_bundles.write().map_err(|_| wasm_bindgen::JsValue::from_str("KeyPackage bundle storage lock poisoned"))?;
    if !current.is_empty() {
        return Err(wasm_bindgen::JsValue::from_str("KeyPackage bundle storage must be empty before restore"));
    }
    let entries_json = serde_json::to_string(&snapshot.openmls_entries).map_err(|error| wasm_bindgen::JsValue::from_str(&error.to_string()))?;
    restore_mls_values(storage, &entries_json)?;
    *current = restored_bundles;
    Ok(())
}

#[cfg(target_arch = "wasm32")]
fn restore_mls_values(
    storage: &MemoryStorage,
    snapshot_json: &str,
) -> Result<(), wasm_bindgen::JsValue> {
    const MAX_SNAPSHOT_BYTES: usize = 96 * 1024 * 1024;
    if snapshot_json.len() > MAX_SNAPSHOT_BYTES {
        return Err(wasm_bindgen::JsValue::from_str("MLS storage snapshot exceeds 96 MiB"));
    }
    let entries: Vec<(String, String)> = serde_json::from_str(snapshot_json).map_err(|error| {
        wasm_bindgen::JsValue::from_str(&format!("invalid MLS storage snapshot: {error}"))
    })?;
    let mut restored = HashMap::with_capacity(entries.len());
    let mut total_bytes = 0usize;
    for (key_hex, value_hex) in entries {
        let key = hex::decode(key_hex).map_err(|error| {
            wasm_bindgen::JsValue::from_str(&format!("invalid MLS storage key: {error}"))
        })?;
        let value = hex::decode(value_hex).map_err(|error| {
            wasm_bindgen::JsValue::from_str(&format!("invalid MLS storage value: {error}"))
        })?;
        total_bytes = total_bytes.saturating_add(key.len()).saturating_add(value.len());
        if total_bytes > MAX_SNAPSHOT_BYTES {
            return Err(wasm_bindgen::JsValue::from_str("MLS storage snapshot exceeds 96 MiB"));
        }
        if restored.insert(key, value).is_some() {
            return Err(wasm_bindgen::JsValue::from_str("MLS storage snapshot contains a duplicate key"));
        }
    }
    let mut values = storage.values.write().map_err(|_| {
        wasm_bindgen::JsValue::from_str("OpenMLS storage lock poisoned")
    })?;
    if !values.is_empty() {
        return Err(wasm_bindgen::JsValue::from_str("OpenMLS storage must be empty before restore"));
    }
    *values = restored;
    Ok(())
}

#[cfg(target_arch = "wasm32")]
#[wasm_bindgen::prelude::wasm_bindgen]
impl MarmotStorageHandle {
    #[wasm_bindgen::prelude::wasm_bindgen(constructor)]
    pub fn new(account_namespace: Option<String>) -> Result<MarmotStorageHandle, wasm_bindgen::JsValue> {
        let mut storage = WasmStubStorage::default();
        if let Some(namespace) = account_namespace {
            if namespace.len() != 64 || hex::decode(&namespace).map_or(true, |bytes| bytes.len() != 32) {
                return Err(wasm_bindgen::JsValue::from_str(
                    "account namespace must be a 32-byte hexadecimal public key",
                ));
            }
            storage.idb_namespace = namespace.to_ascii_lowercase();
        }
        Ok(MarmotStorageHandle(storage))
    }

    /// Install the account-bound AES-GCM key used for all IndexedDB mirror
    /// values. The browser host must unwrap it with the account signer first.
    pub async fn set_mirror_encryption_key(&self, mut raw_key: Vec<u8>) -> Result<(), wasm_bindgen::JsValue> {
        idb::set_encryption_key(&self.0.idb_namespace, &mut raw_key).await
    }

    /// Load whatever this origin's IndexedDB already holds. Call once,
    /// before anything else, on every page load.
    pub async fn hydrate(&self) -> Result<(), wasm_bindgen::JsValue> {
        self.0.hydrate().await
    }

    /// Restore previously exported private OpenMLS state before building an
    /// engine. The host must authenticate and decrypt this snapshot for the
    /// connected account before passing it here.
    pub fn restore_mls_storage_json(&self, snapshot_json: String) -> Result<(), wasm_bindgen::JsValue> {
        restore_private_mls_state(&self.0.mls, &self.0.key_package_bundles, &snapshot_json)
    }

    /// Export private OpenMLS state for immediate encryption by the host.
    /// Never persist or log this plaintext JSON.
    pub fn export_mls_storage_json(&self) -> Result<String, wasm_bindgen::JsValue> {
        serialize_private_mls_state(&self.0.mls, &self.0.key_package_bundles)
    }

    /// Synchronously prepare an exact account identity proof event for the
    /// browser's async signer. Returns `None` when a retained proof verifies for the
    /// current account and MLS key. Call after `hydrate()` and sign the event
    /// only through the account-bound host signer.
    pub fn prepare_account_identity_proof(
        &self,
        account_identity_hex: String,
        created_at: u64,
    ) -> Result<Option<String>, wasm_bindgen::JsValue> {
        if !self.0.idb_namespace.is_empty()
            && account_identity_hex.to_ascii_lowercase() != self.0.idb_namespace
        {
            return Err(wasm_bindgen::JsValue::from_str(
                "account identity does not match this storage namespace",
            ));
        }
        engine_session::prepare_account_identity_proof(
            &self.0,
            &account_identity_hex,
            created_at,
        )
        .map_err(|error| wasm_bindgen::JsValue::from_str(&error))
    }

    /// Verify the account-bound signer result against the outstanding proof
    /// request and retain the resulting current-profile component for engine
    /// construction.
    pub fn complete_account_identity_proof(
        &self,
        signed_event_json: String,
    ) -> Result<(), wasm_bindgen::JsValue> {
        engine_session::complete_account_identity_proof(&self.0, &signed_event_json)
            .map_err(|error| wasm_bindgen::JsValue::from_str(&error))
    }

    /// Smoke-test accessor: every stored group id, hex-encoded. Not the
    /// shape a real caller would want — just proof the wasm boundary is
    /// live and the in-memory cache behind it is reachable from JS.
    pub fn list_group_ids_hex(&self) -> Vec<String> {
        self.0
            .list_groups()
            .unwrap_or_default()
            .into_iter()
            .map(|id| id.to_string())
            .collect()
    }

    /// Consumes this storage handle to build an account-backed
    /// `cgka-engine` `Engine` over it. Call after `hydrate()` and after
    /// completing the account proof preflight if one was requested:
    /// `build()` reads from storage immediately (identity load-or-generate,
    /// pending-ref high water, pending application events), so an
    /// un-hydrated store looks like a brand new account to it. Consumes
    /// `self` (not `&self`) because `Engine<S>` takes ownership of its
    /// storage — the same `WasmStubStorage` can't back both a
    /// `MarmotStorageHandle` and a `MarmotEngineHandle` at once.
    pub fn into_engine(self) -> Result<MarmotEngineHandle, wasm_bindgen::JsValue> {
        let mls = self.0.mls.clone();
        let groups = self.0.groups.clone();
        let messages = self.0.messages.clone();
        let message_order = self.0.message_order.clone();
        let key_package_bundles = self.0.key_package_bundles.clone();
        engine_session::build_account_engine(self.0)
            .map(|engine| MarmotEngineHandle(engine, mls, groups, messages, message_order, key_package_bundles))
            .map_err(|error| wasm_bindgen::JsValue::from_str(&error))
    }

    /// Build a throwaway identity engine for smoke coverage only. This path
    /// must never be used for a real account or exposed as a connected client.
    pub fn into_ephemeral_engine_for_smoke(
        self,
    ) -> Result<MarmotEngineHandle, wasm_bindgen::JsValue> {
        let mls = self.0.mls.clone();
        let groups = self.0.groups.clone();
        let messages = self.0.messages.clone();
        let message_order = self.0.message_order.clone();
        let key_package_bundles = self.0.key_package_bundles.clone();
        engine_session::build_ephemeral_engine(self.0)
            .map(|engine| MarmotEngineHandle(engine, mls, groups, messages, message_order, key_package_bundles))
            .map_err(|error| wasm_bindgen::JsValue::from_str(&error))
    }
}

/// Second JS-facing surface: a real MLS engine, not just its storage layer.
/// Transport messages and engine events cross this boundary as JSON so the
/// browser-side transport can own relay I/O without duplicating engine
/// decisions or depending on Rust-specific value layouts.
#[cfg(target_arch = "wasm32")]
#[wasm_bindgen::prelude::wasm_bindgen]
pub struct MarmotEngineHandle(
    cgka_engine::engine::Engine<WasmStubStorage>,
    Arc<MemoryStorage>,
    Arc<RwLock<HashMap<GroupId, Group>>>,
    Arc<RwLock<HashMap<MessageId, MessageRecord>>>,
    Arc<RwLock<Vec<MessageId>>>,
    Arc<RwLock<HashMap<Vec<u8>, StoredKeyPackageBundle>>>,
);

#[cfg(target_arch = "wasm32")]
#[derive(Serialize)]
struct WasmKeyPackageMetadata {
    key_package_ref_hex: String,
    credential_identity_hex: String,
    protocol_profile: String,
    not_before: u64,
    not_after: u64,
    ciphersuite: u16,
    mls_extensions: Vec<u16>,
    mls_proposals: Vec<u16>,
    app_components: Vec<u16>,
    last_resort: bool,
}

#[cfg(target_arch = "wasm32")]
#[derive(Serialize)]
struct WasmGroupProjection {
    #[serde(flatten)]
    group: Group,
    hydration_quarantine_reason: Option<&'static str>,
    admin_pubkeys: Vec<String>,
    relays: Vec<String>,
    nostr_group_id: Vec<u8>,
    message_retention: u64,
    required_components: Vec<u16>,
    encrypted_media_policy_data: Option<Vec<u8>>,
    group_image_data: Option<Vec<u8>>,
}

#[cfg(target_arch = "wasm32")]
#[derive(Serialize)]
struct WasmGroupHydrationQuarantine {
    group_id_hex: String,
    reason: &'static str,
}

#[cfg(target_arch = "wasm32")]
#[wasm_bindgen::prelude::wasm_bindgen]
impl MarmotEngineHandle {
    /// Report how the group's negotiated MLS capabilities satisfy `feature`.
    /// Feature identifiers are interned once, and the bridge bounds both
    /// identifier length and the number of distinct identifiers accepted.
    pub fn feature_status_json(
        &self,
        group_id_hex: String,
        feature_name: String,
    ) -> Result<String, wasm_bindgen::JsValue> {
        use cgka_traits::engine::CgkaEngine;
        let group_id = decode_group_id_hex(&group_id_hex)?;
        let feature =
            cgka_traits::capabilities::Feature(intern_wasm_feature(&feature_name)?);
        let status = self
            .0
            .feature_status(&group_id, &feature)
            .map_err(|error| wasm_bindgen::JsValue::from_str(&error.to_string()))?;
        serde_json::to_string(&status).map_err(|error| {
            wasm_bindgen::JsValue::from_str(&format!("could not encode feature status: {error}"))
        })
    }

    /// Return the capability intersection for the supplied
    /// KeyPackages, using MDK's engine logic rather than a JS reimplementation.
    pub fn constructable_capabilities_json(
        &self,
        key_packages_json: String,
    ) -> Result<String, wasm_bindgen::JsValue> {
        use cgka_traits::engine::{CgkaEngine, KeyPackage};
        let key_packages: Vec<KeyPackage> =
            serde_json::from_str(&key_packages_json).map_err(|error| {
                wasm_bindgen::JsValue::from_str(&format!("invalid KeyPackage list: {error}"))
            })?;
        let capabilities = self
            .0
            .constructable_capabilities(&key_packages)
            .map_err(|error| wasm_bindgen::JsValue::from_str(&error.to_string()))?;
        serde_json::to_string(&capabilities).map_err(|error| {
            wasm_bindgen::JsValue::from_str(&format!(
                "could not encode constructable capabilities: {error}"
            ))
        })
    }

    /// Return capabilities all current group members support that are not
    /// yet required by the group.
    pub fn upgradeable_capabilities_json(
        &self,
        group_id_hex: String,
    ) -> Result<String, wasm_bindgen::JsValue> {
        use cgka_traits::engine::CgkaEngine;
        let group_id = decode_group_id_hex(&group_id_hex)?;
        let capabilities = self
            .0
            .upgradeable_capabilities(&group_id)
            .map_err(|error| wasm_bindgen::JsValue::from_str(&error.to_string()))?;
        serde_json::to_string(&capabilities).map_err(|error| {
            wasm_bindgen::JsValue::from_str(&format!(
                "could not encode upgradeable capabilities: {error}"
            ))
        })
    }

    /// Stage MDK's atomic capability upgrade. The returned SendResult must be
    /// published and confirmed through the ordinary publish lifecycle.
    pub async fn upgrade_group_capabilities_json(
        &mut self,
        group_id_hex: String,
    ) -> Result<String, wasm_bindgen::JsValue> {
        use cgka_traits::engine::CgkaEngine;
        let group_id = decode_group_id_hex(&group_id_hex)?;
        let result = self
            .0
            .upgrade_group_capabilities(&group_id)
            .await
            .map_err(|error| wasm_bindgen::JsValue::from_str(&error.to_string()))?;
        serde_json::to_string(&result).map_err(|error| {
            wasm_bindgen::JsValue::from_str(&format!(
                "could not encode capability upgrade result: {error}"
            ))
        })
    }

    /// Decode and validate a transported MLS KeyPackage, including its
    /// account identity proof, using the KeyPackage's advertised ciphersuite.
    /// This keeps the browser transport from maintaining a second parser.
    pub fn key_package_metadata_json(
        &self,
        key_package_json: String,
    ) -> Result<String, wasm_bindgen::JsValue> {
        use cgka_traits::engine::KeyPackage;

        let key_package: KeyPackage = serde_json::from_str(&key_package_json).map_err(|error| {
            wasm_bindgen::JsValue::from_str(&format!("invalid KeyPackage: {error}"))
        })?;
        let metadata = cgka_engine::key_package_metadata(&key_package)
            .map_err(|error| wasm_bindgen::JsValue::from_str(&error.to_string()))?;
        let projected = WasmKeyPackageMetadata {
            key_package_ref_hex: metadata.key_package_ref_hex.clone(),
            credential_identity_hex: metadata.credential_identity_hex,
            protocol_profile: match metadata.protocol_profile {
                cgka_traits::group::ProtocolProfile::Current => "current",
                cgka_traits::group::ProtocolProfile::Legacy => "legacy",
            }.to_string(),
            not_before: metadata.not_before,
            not_after: metadata.not_after,
            ciphersuite: metadata.ciphersuite,
            mls_extensions: metadata.mls_extensions,
            mls_proposals: metadata.mls_proposals.clone(),
            app_components: metadata.app_components.clone(),
            last_resort: metadata.last_resort,
        };
        serde_json::to_string(&projected).map_err(|error| {
            wasm_bindgen::JsValue::from_str(&format!("could not encode KeyPackage metadata: {error}"))
        })
    }

    /// Export private OpenMLS state for immediate encryption by the host.
    /// Never persist or log this plaintext JSON.
    pub fn export_mls_storage_json(&self) -> Result<String, wasm_bindgen::JsValue> {
        serialize_private_mls_state(&self.1, &self.5)
    }

    /// Stable Marmot account identity shared by every group on this client.
    /// This is public identity material and is exposed for account diagnostics.
    pub fn self_id_hex(&self) -> String {
        use cgka_traits::engine::CgkaEngine;
        self.0.self_id().to_string()
    }

    /// Public MLS signature key for this engine's local device identity.
    /// This is distinct from the account's Nostr public key.
    pub fn own_signature_key_hex(&self) -> String {
        use cgka_traits::engine::CgkaEngine;
        hex::encode(self.0.own_signature_key())
    }

    /// Smoke-test accessor proving the engine itself is alive, not just
    /// storage CRUD — every stored group id, hex-encoded.
    pub fn live_group_ids_hex(&self) -> Vec<String> {
        self.0
            .live_group_ids()
            .unwrap_or_default()
            .into_iter()
            .map(|id| id.to_string())
            .collect()
    }

    /// Return stored group records in stable id order for the browser's
    /// projection layer. Byte ids and protocol fields keep their serde shape.
    pub fn list_groups_json(&self) -> Result<String, wasm_bindgen::JsValue> {
        use cgka_traits::engine::CgkaEngine;

        let mut groups: Vec<Group> = self.2.read().unwrap().values().cloned().collect();
        groups.sort_by_key(|group| group.id.to_string());
        let quarantined: HashMap<_, _> = self.0.quarantined_groups().into_iter().collect();
        let mut projections = Vec::with_capacity(groups.len());
        for group in groups {
            let quarantine_reason = quarantined.get(&group.id).copied();
            let components = if quarantine_reason.is_some() {
                // Engine component access is gated while a group is
                // quarantined. Keep its stable group row visible without
                // touching the unavailable MLS state.
                vec![None; 6]
            } else {
                self.0.app_components(
                    &group.id,
                    &[
                        APP_COMPONENTS_COMPONENT_ID,
                        GROUP_ADMIN_POLICY_COMPONENT_ID,
                        NOSTR_ROUTING_COMPONENT_ID,
                        GROUP_MESSAGE_RETENTION_COMPONENT_ID,
                        GROUP_ENCRYPTED_MEDIA_V2_COMPONENT_ID,
                        GROUP_BLOSSOM_IMAGE_COMPONENT_ID,
                    ],
                ).map_err(|error| wasm_bindgen::JsValue::from_str(&error.to_string()))?
            };
            let mut required_components = Vec::new();
            if let Some(data) = components.first().and_then(Option::as_ref) {
                required_components.extend(
                    cgka_traits::app_components::decode_components_list(data)
                        .map_err(|error| wasm_bindgen::JsValue::from_str(&error))?,
                );
            }
            let mut admins = Vec::new();
            if let Some(data) = components.get(1).and_then(Option::as_ref) {
                admins = decode_admin_policy_component(data)
                    .map_err(|error| wasm_bindgen::JsValue::from_str(&error))?;
            }
            let routing = components.get(2).and_then(Option::as_ref).map(|data| {
                decode_nostr_routing_v1(data)
                    .map_err(|error| wasm_bindgen::JsValue::from_str(&error))
            }).transpose()?;
            let relays = routing.as_ref().map(|routing| routing.relays.clone()).unwrap_or_default();
            let nostr_group_id = routing.map(|routing| routing.nostr_group_id.to_vec()).unwrap_or_default();
            let message_retention = components.get(3).and_then(Option::as_ref)
                .map(|data| decode_message_retention_component(data)
                    .map_err(|error| wasm_bindgen::JsValue::from_str(&error)))
                .transpose()?.unwrap_or_default();
            let encrypted_media_policy_data = components.get(4).and_then(Clone::clone);
            let group_image_data = components.get(5).and_then(Clone::clone);
            projections.push(WasmGroupProjection {
                group,
                hydration_quarantine_reason: quarantine_reason.map(hydration_quarantine_reason_name),
                admin_pubkeys: admins,
                relays,
                nostr_group_id,
                message_retention,
                required_components,
                encrypted_media_policy_data,
                group_image_data,
            });
        }
        serde_json::to_string(&projections).map_err(|error| {
            wasm_bindgen::JsValue::from_str(&format!("could not encode groups: {error}"))
        })
    }

    /// Return recovery-blocked groups and their non-sensitive engine reason.
    pub fn quarantined_groups_json(&self) -> Result<String, wasm_bindgen::JsValue> {
        let mut groups: Vec<_> = self.0.quarantined_groups().into_iter().map(|(group_id, reason)| {
            WasmGroupHydrationQuarantine {
                group_id_hex: group_id.to_string(),
                reason: hydration_quarantine_reason_name(reason),
            }
        }).collect();
        groups.sort_by(|left, right| left.group_id_hex.cmp(&right.group_id_hex));
        serde_json::to_string(&groups).map_err(|error| {
            wasm_bindgen::JsValue::from_str(&format!("could not encode quarantined groups: {error}"))
        })
    }

    /// Export only the current epoch's encrypted-media secret to the host.
    /// The returned bytes are key material: callers must zero them after use
    /// and persist them only in account-encrypted storage.
    pub fn current_encrypted_media_secret(
        &self,
        group_id_hex: String,
    ) -> Result<Vec<u8>, wasm_bindgen::JsValue> {
        use cgka_traits::engine::CgkaEngine;

        let group_id = decode_group_id_hex(&group_id_hex)?;
        let context = self.0.group_context(&group_id).map_err(|error| {
            wasm_bindgen::JsValue::from_str(&error.to_string())
        })?;
        context.exporter_secret(GROUP_ENCRYPTED_MEDIA_EXPORTER_CACHE_KEY, 32)
            .map(|secret| secret.as_ref().to_vec())
            .ok_or_else(|| wasm_bindgen::JsValue::from_str("encrypted-media exporter is unavailable for this group"))
    }

    /// Export an encrypted-media secret only from the engine's retained
    /// canonical source epoch. It fails closed when that epoch is unavailable.
    pub fn retained_encrypted_media_secret(
        &self,
        group_id_hex: String,
        epoch: u64,
    ) -> Result<Vec<u8>, wasm_bindgen::JsValue> {
        use cgka_traits::types::EpochId;

        let group_id = decode_group_id_hex(&group_id_hex)?;
        self.0.retained_encrypted_media_exporter_secret(&group_id, EpochId(epoch))
            .map_err(|error| wasm_bindgen::JsValue::from_str(&error.to_string()))?
            .map(|secret| secret.as_ref().to_vec())
            .ok_or_else(|| wasm_bindgen::JsValue::from_str("encrypted-media source epoch is no longer retained"))
    }

    /// Return stored message records in the trait-required arrival order.
    pub fn list_messages_json(
        &self,
        group_id_hex: String,
    ) -> Result<String, wasm_bindgen::JsValue> {
        let group_id = decode_group_id_hex(&group_id_hex)?;
        let order = self.4.read().unwrap();
        let messages = self.3.read().unwrap();
        let records: Vec<MessageRecord> = order
            .iter()
            .filter_map(|id| messages.get(id))
            .filter(|record| record.group_id == group_id)
            .cloned()
            .collect();
        serde_json::to_string(&records).map_err(|error| {
            wasm_bindgen::JsValue::from_str(&format!("could not encode group messages: {error}"))
        })
    }

    /// Produce a fresh account-bound MLS KeyPackage. The returned public
    /// package is safe to hand to the browser transport; its matching private
    /// bundle remains inside the engine storage and encrypted MLS snapshot.
    pub async fn fresh_key_package_json(&mut self) -> Result<String, wasm_bindgen::JsValue> {
        use cgka_traits::engine::CgkaEngine;

        let key_package = self
            .0
            .fresh_key_package()
            .await
            .map_err(|error| wasm_bindgen::JsValue::from_str(&error.to_string()))?;
        serde_json::to_string(&key_package).map_err(|error| {
            wasm_bindgen::JsValue::from_str(&format!("could not encode KeyPackage: {error}"))
        })
    }

    /// Remove private bundle material for a KeyPackage that failed to
    /// publish. The host must call this on every failed publication path.
    pub async fn delete_key_package_json(
        &mut self,
        key_package_json: String,
    ) -> Result<(), wasm_bindgen::JsValue> {
        use cgka_traits::engine::{CgkaEngine, KeyPackage};

        let key_package: KeyPackage = serde_json::from_str(&key_package_json).map_err(|error| {
            wasm_bindgen::JsValue::from_str(&format!("invalid KeyPackage: {error}"))
        })?;
        self.0
            .delete_key_package(&key_package)
            .await
            .map_err(|error| wasm_bindgen::JsValue::from_str(&error.to_string()))
    }

    /// Validate a signed Nostr transport event and return the canonical
    /// `TransportMessage` envelope without ingesting it. The browser uses
    /// this only to hand a host-unsealed NIP-59 Welcome back to the engine.
    pub fn transport_message_json(
        &self,
        event_json: String,
    ) -> Result<String, wasm_bindgen::JsValue> {
        let event: transport_nostr_peeler::NostrTransportEvent =
            serde_json::from_str(&event_json).map_err(|error| {
                wasm_bindgen::JsValue::from_str(&format!("invalid Nostr event: {error}"))
            })?;
        event
            .to_verified_nostr_event()
            .map_err(|error| wasm_bindgen::JsValue::from_str(&error.to_string()))?;
        let message = event
            .to_transport_message()
            .map_err(|error| wasm_bindgen::JsValue::from_str(&error.to_string()))?;
        serde_json::to_string(&message).map_err(|error| {
            wasm_bindgen::JsValue::from_str(&format!("could not encode transport message: {error}"))
        })
    }

    /// Ingest a signed Nostr kind-445 event or NIP-59 gift wrap directly from
    /// a relay subscription. The event is authenticated and converted to the
    /// canonical transport envelope before it reaches the engine.
    pub async fn ingest_nostr_event_json(
        &mut self,
        event_json: String,
    ) -> Result<String, wasm_bindgen::JsValue> {
        use cgka_traits::engine::CgkaEngine;

        let event: transport_nostr_peeler::NostrTransportEvent =
            serde_json::from_str(&event_json).map_err(|error| {
                wasm_bindgen::JsValue::from_str(&format!("invalid Nostr event: {error}"))
            })?;
        event
            .to_verified_nostr_event()
            .map_err(|error| wasm_bindgen::JsValue::from_str(&error.to_string()))?;
        let message = event
            .to_transport_message()
            .map_err(|error| wasm_bindgen::JsValue::from_str(&error.to_string()))?;
        let outcome = self
            .0
            .ingest(message)
            .await
            .map_err(|error| wasm_bindgen::JsValue::from_str(&error.to_string()))?;
        serde_json::to_string(&outcome).map_err(|error| {
            wasm_bindgen::JsValue::from_str(&format!("could not encode ingest outcome: {error}"))
        })
    }

    /// Finish a sealed account-inbox delivery after the host has decrypted
    /// and authenticated its inner Marmot message. This is the second half of
    /// `ingest_nostr_event_json` when that call returns `InboxSealed`.
    pub async fn ingest_unsealed_json(
        &mut self,
        message_json: String,
        unsealed_json: String,
    ) -> Result<String, wasm_bindgen::JsValue> {
        use cgka_traits::engine::CgkaEngine;
        use cgka_traits::ingest::PeeledMessage;
        use cgka_traits::transport::TransportMessage;

        let message: TransportMessage = serde_json::from_str(&message_json).map_err(|error| {
            wasm_bindgen::JsValue::from_str(&format!("invalid transport message: {error}"))
        })?;
        let nostr_event: transport_nostr_peeler::NostrTransportEvent =
            serde_json::from_slice(&message.payload).map_err(|error| {
                wasm_bindgen::JsValue::from_str(&format!("invalid Nostr event payload: {error}"))
            })?;
        nostr_event
            .to_verified_nostr_event()
            .map_err(|error| wasm_bindgen::JsValue::from_str(&error.to_string()))?;
        if nostr_event
            .to_transport_message()
            .map_err(|error| wasm_bindgen::JsValue::from_str(&error.to_string()))?
            != message
        {
            return Err(wasm_bindgen::JsValue::from_str(
                "transport message does not match its signed Nostr event",
            ));
        }
        let unsealed: PeeledMessage = serde_json::from_str(&unsealed_json).map_err(|error| {
            wasm_bindgen::JsValue::from_str(&format!("invalid unsealed inbox message: {error}"))
        })?;
        let outcome = self
            .0
            .ingest_unsealed(message, Ok(unsealed))
            .await
            .map_err(|error| wasm_bindgen::JsValue::from_str(&error.to_string()))?;
        serde_json::to_string(&outcome).map_err(|error| {
            wasm_bindgen::JsValue::from_str(&format!("could not encode ingest outcome: {error}"))
        })
    }

    /// Creates a bare MLS group (no invitees, no required features or app
    /// components) and returns its id, hex-encoded.
    pub async fn create_group(&mut self, name: String) -> Result<String, wasm_bindgen::JsValue> {
        use cgka_traits::engine::{CgkaEngine, CreateGroupRequest};
        let request = CreateGroupRequest {
            name,
            description: String::new(),
            members: Vec::new(),
            required_features: Vec::new(),
            app_components: Vec::new(),
            initial_admins: Vec::new(),
        };
        let (group_id, _send_result) = self
            .0
            .create_group(request)
            .await
            .map_err(|error| wasm_bindgen::JsValue::from_str(&error.to_string()))?;
        Ok(group_id.to_string())
    }

    /// Create a group from a serialized `CreateGroupRequest` and return both
    /// its hexadecimal id and the exact `SendResult` publication obligations.
    /// The host must publish/acknowledge that result before treating a staged
    /// legacy-profile creation as complete.
    pub async fn create_group_json(
        &mut self,
        request_json: String,
    ) -> Result<String, wasm_bindgen::JsValue> {
        use cgka_traits::app_components::AppComponentData;
        use cgka_traits::capabilities::Feature;
        use cgka_traits::engine::{CgkaEngine, CreateGroupRequest, KeyPackage};
        use cgka_traits::types::MemberId;

        #[derive(Deserialize)]
        struct WasmCreateGroupRequest {
            name: String,
            #[serde(default)]
            description: String,
            #[serde(default)]
            members: Vec<KeyPackage>,
            #[serde(default)]
            required_features: Vec<String>,
            #[serde(default)]
            app_components: Vec<AppComponentData>,
            #[serde(default)]
            optional_app_components: Vec<AppComponentData>,
            #[serde(default)]
            initial_admins: Vec<MemberId>,
        }

        let request: WasmCreateGroupRequest =
            serde_json::from_str(&request_json).map_err(|error| {
                wasm_bindgen::JsValue::from_str(&format!("invalid create-group request: {error}"))
            })?;
        let (group_id, result) = self
            .0
            .create_group_with_optional_app_components(
                CreateGroupRequest {
                    name: request.name,
                    description: request.description,
                    members: request.members,
                    required_features: request
                        .required_features
                        .into_iter()
                        .map(|feature| Feature(Box::leak(feature.into_boxed_str())))
                        .collect(),
                    app_components: request.app_components,
                    initial_admins: request.initial_admins,
                },
                request.optional_app_components,
            )
            .await
            .map_err(|error| wasm_bindgen::JsValue::from_str(&error.to_string()))?;
        serde_json::to_string(&serde_json::json!({
            "group_id": group_id.to_string(),
            "send_result": result
        }))
        .map_err(|error| {
            wasm_bindgen::JsValue::from_str(&format!("could not encode group creation result: {error}"))
        })
    }

    /// Ingest a serialized Nostr `TransportMessage` and return the serialized
    /// `IngestOutcome`. The outer Nostr event signature is verified here, and
    /// its canonical transport conversion must match the supplied message.
    /// The engine then peels and validates the Marmot payload.
    pub async fn ingest_json(
        &mut self,
        message_json: String,
    ) -> Result<String, wasm_bindgen::JsValue> {
        use cgka_traits::engine::CgkaEngine;
        use cgka_traits::transport::TransportMessage;

        let message: TransportMessage = serde_json::from_str(&message_json).map_err(|error| {
            wasm_bindgen::JsValue::from_str(&format!("invalid transport message: {error}"))
        })?;
        let nostr_event: transport_nostr_peeler::NostrTransportEvent =
            serde_json::from_slice(&message.payload).map_err(|error| {
                wasm_bindgen::JsValue::from_str(&format!("invalid Nostr event payload: {error}"))
            })?;
        nostr_event
            .to_verified_nostr_event()
            .map_err(|error| wasm_bindgen::JsValue::from_str(&error.to_string()))?;
        let canonical_message = nostr_event
            .to_transport_message()
            .map_err(|error| wasm_bindgen::JsValue::from_str(&error.to_string()))?;
        if canonical_message != message {
            return Err(wasm_bindgen::JsValue::from_str(
                "transport message does not match its signed Nostr event",
            ));
        }
        let outcome = self
            .0
            .ingest(message)
            .await
            .map_err(|error| wasm_bindgen::JsValue::from_str(&error.to_string()))?;
        serde_json::to_string(&outcome).map_err(|error| {
            wasm_bindgen::JsValue::from_str(&format!("could not encode ingest outcome: {error}"))
        })
    }

    /// Accept a serialized Welcome transport envelope and its authenticated,
    /// unsealed `PeeledMessage`. The transport adapter must unseal the
    /// Welcome before calling this method.
    pub async fn join_welcome_json(
        &mut self,
        welcome_json: String,
        unsealed_json: String,
    ) -> Result<String, wasm_bindgen::JsValue> {
        use cgka_traits::engine::CgkaEngine;
        use cgka_traits::ingest::PeeledMessage;
        use cgka_traits::transport::TransportMessage;

        let welcome: TransportMessage = serde_json::from_str(&welcome_json).map_err(|error| {
            wasm_bindgen::JsValue::from_str(&format!("invalid Welcome transport message: {error}"))
        })?;
        let unsealed: PeeledMessage = serde_json::from_str(&unsealed_json).map_err(|error| {
            wasm_bindgen::JsValue::from_str(&format!("invalid unsealed Welcome: {error}"))
        })?;
        let group_id = self
            .0
            .join_welcome(welcome, unsealed)
            .await
            .map_err(|error| wasm_bindgen::JsValue::from_str(&error.to_string()))?;
        serde_json::to_string(&group_id).map_err(|error| {
            wasm_bindgen::JsValue::from_str(&format!("could not encode joined group id: {error}"))
        })
    }

    /// Submit a serialized `SendIntent` and return the serialized
    /// `SendResult`. Group evolution results require transport publication and
    /// acknowledgement through `confirm_published` or `publish_failed`.
    pub async fn send_json(&mut self, intent_json: String) -> Result<String, wasm_bindgen::JsValue> {
        use cgka_traits::engine::{CgkaEngine, SendIntent};

        let intent: SendIntent = serde_json::from_str(&intent_json).map_err(|error| {
            wasm_bindgen::JsValue::from_str(&format!("invalid send intent: {error}"))
        })?;
        let result = self
            .0
            .send(intent)
            .await
            .map_err(|error| wasm_bindgen::JsValue::from_str(&error.to_string()))?;
        serde_json::to_string(&result).map_err(|error| {
            wasm_bindgen::JsValue::from_str(&format!("could not encode send result: {error}"))
        })
    }

    /// Durably queue a plain application-message intent for later transport.
    /// The pinned engine deliberately limits this API to unrestricted app
    /// messages, so reject qualifiers that its queue method cannot preserve.
    pub async fn queue_app_message_json(
        &mut self,
        intent_json: String,
    ) -> Result<String, wasm_bindgen::JsValue> {
        use cgka_traits::engine::{CgkaEngine, SendIntent};

        let intent: SendIntent = serde_json::from_str(&intent_json).map_err(|error| {
            wasm_bindgen::JsValue::from_str(&format!("invalid app-message intent: {error}"))
        })?;
        let SendIntent::AppMessage {
            group_id,
            payload,
            expected_epoch,
            only_to_members,
        } = intent else {
            return Err(wasm_bindgen::JsValue::from_str(
                "only application-message intents can use the durable queue",
            ));
        };
        if expected_epoch.is_some() || only_to_members.is_some() {
            return Err(wasm_bindgen::JsValue::from_str(
                "the durable app-message queue does not support epoch or recipient restrictions",
            ));
        }
        let result = self
            .0
            .queue_app_message(group_id, payload)
            .await
            .map_err(|error| wasm_bindgen::JsValue::from_str(&error.to_string()))?;
        serde_json::to_string(&result).map_err(|error| {
            wasm_bindgen::JsValue::from_str(&format!("could not encode queued app-message result: {error}"))
        })
    }

    /// Advance convergence for the group id encoded as JSON (the serde form
    /// of `GroupId` is a byte array), returning publishable send results.
    pub async fn advance_convergence_json(
        &mut self,
        group_id_json: String,
    ) -> Result<String, wasm_bindgen::JsValue> {
        use cgka_traits::engine::CgkaEngine;
        use cgka_traits::types::GroupId;

        let group_id: GroupId = serde_json::from_str(&group_id_json).map_err(|error| {
            wasm_bindgen::JsValue::from_str(&format!("invalid group id: {error}"))
        })?;
        let results = self
            .0
            .advance_convergence(&group_id)
            .await
            .map_err(|error| wasm_bindgen::JsValue::from_str(&error.to_string()))?;
        serde_json::to_string(&results).map_err(|error| {
            wasm_bindgen::JsValue::from_str(&format!("could not encode convergence results: {error}"))
        })
    }

    /// Prepare a group's convergence pass and return the remaining timer delay
    /// in milliseconds, or JSON `null` when no pass is active.
    pub fn prepare_convergence_cutoff_delay_json(
        &mut self,
        group_id_json: String,
    ) -> Result<String, wasm_bindgen::JsValue> {
        use cgka_traits::types::GroupId;

        let group_id: GroupId = serde_json::from_str(&group_id_json).map_err(|error| {
            wasm_bindgen::JsValue::from_str(&format!("invalid group id: {error}"))
        })?;
        let delay = self
            .0
            .prepare_convergence_cutoff_delay_ms(&group_id)
            .map_err(|error| wasm_bindgen::JsValue::from_str(&error.to_string()))?;
        serde_json::to_string(&delay).map_err(|error| {
            wasm_bindgen::JsValue::from_str(&format!("could not encode convergence delay: {error}"))
        })
    }

    /// Confirm a published engine commit using its numeric pending reference.
    /// The engine applies the staged state only after this acknowledgement.
    pub async fn confirm_published_json(
        &mut self,
        pending_ref: u64,
    ) -> Result<String, wasm_bindgen::JsValue> {
        use cgka_traits::engine::CgkaEngine;
        use cgka_traits::engine_state::PendingStateRef;

        let event = self
            .0
            .confirm_published(PendingStateRef::new(pending_ref))
            .await
            .map_err(|error| wasm_bindgen::JsValue::from_str(&error.to_string()))?;
        serde_json::to_string(&event).map_err(|error| {
            wasm_bindgen::JsValue::from_str(&format!("could not encode confirmed event: {error}"))
        })
    }

    /// Roll back a staged engine commit after transport publication failed.
    pub async fn publish_failed(&mut self, pending_ref: u64) -> Result<(), wasm_bindgen::JsValue> {
        use cgka_traits::engine::CgkaEngine;
        use cgka_traits::engine_state::PendingStateRef;

        self.0
            .publish_failed(PendingStateRef::new(pending_ref))
            .await
            .map_err(|error| wasm_bindgen::JsValue::from_str(&error.to_string()))
    }

    /// Retire a durable queued outbound intent after the transport accepts its
    /// regenerated message or proposal. The message id is passed as JSON in
    /// the serde representation of `MessageId` (a byte array).
    pub fn confirm_queued_outbound_intent_json(
        &mut self,
        intent_id_json: String,
    ) -> Result<(), wasm_bindgen::JsValue> {
        use cgka_traits::engine::CgkaEngine;
        use cgka_traits::types::MessageId;

        let intent_id: MessageId = serde_json::from_str(&intent_id_json).map_err(|error| {
            wasm_bindgen::JsValue::from_str(&format!("invalid intent id: {error}"))
        })?;
        self.0
            .confirm_queued_outbound_intent(&intent_id)
            .map_err(|error| wasm_bindgen::JsValue::from_str(&error.to_string()))
    }

    /// Return the durable queued intent regenerated as a given outbound
    /// message, if any. The result is serialized as `[group_id, intent_id]`.
    pub fn regenerated_queued_intent_for_message_json(
        &self,
        message_id_json: String,
    ) -> Result<String, wasm_bindgen::JsValue> {
        use cgka_traits::types::MessageId;

        let message_id: MessageId = serde_json::from_str(&message_id_json).map_err(|error| {
            wasm_bindgen::JsValue::from_str(&format!("invalid message id: {error}"))
        })?;
        let result = self.0.regenerated_queued_intent_for_message(&message_id);
        serde_json::to_string(&result).map_err(|error| {
            wasm_bindgen::JsValue::from_str(&format!(
                "could not encode queued intent mapping: {error}"
            ))
        })
    }

    /// Re-arm a durable queued intent after it reached no transport endpoint.
    /// Both ids use their JSON serde forms (byte arrays).
    pub fn retry_queued_outbound_intent_json(
        &mut self,
        group_id_json: String,
        intent_id_json: String,
    ) -> Result<(), wasm_bindgen::JsValue> {
        use cgka_traits::engine::CgkaEngine;
        use cgka_traits::types::{GroupId, MessageId};

        let group_id: GroupId = serde_json::from_str(&group_id_json).map_err(|error| {
            wasm_bindgen::JsValue::from_str(&format!("invalid group id: {error}"))
        })?;
        let intent_id: MessageId = serde_json::from_str(&intent_id_json).map_err(|error| {
            wasm_bindgen::JsValue::from_str(&format!("invalid intent id: {error}"))
        })?;
        self.0.retry_queued_outbound_intent(&group_id, &intent_id);
        Ok(())
    }

    /// Drain ordered engine events as serialized JSON. Call after ingesting
    /// relay batches and process every event before draining again.
    pub fn drain_events_json(&mut self) -> Result<String, wasm_bindgen::JsValue> {
        use cgka_traits::engine::CgkaEngine;

        serde_json::to_string(&self.0.drain_events()).map_err(|error| {
            wasm_bindgen::JsValue::from_str(&format!("could not encode engine events: {error}"))
        })
    }

    /// Drain publish-before-apply obligations produced by inbound processing.
    /// The host must publish each returned message and report its outcome with
    /// `confirm_published` or `publish_failed` before treating its commit as
    /// locally applied.
    pub fn drain_auto_publish_json(&mut self) -> Result<String, wasm_bindgen::JsValue> {
        use cgka_traits::engine::CgkaEngine;

        serde_json::to_string(&self.0.drain_auto_publish()).map_err(|error| {
            wasm_bindgen::JsValue::from_str(&format!(
                "could not encode automatic publishes: {error}"
            ))
        })
    }

    /// Drain standalone proposals generated as a side effect of lifecycle
    /// repair. These messages have no pending reference and only need relay
    /// publication.
    pub fn drain_auto_proposals_json(&mut self) -> Result<String, wasm_bindgen::JsValue> {
        use cgka_traits::engine::CgkaEngine;

        serde_json::to_string(&self.0.drain_auto_proposals()).map_err(|error| {
            wasm_bindgen::JsValue::from_str(&format!(
                "could not encode automatic proposals: {error}"
            ))
        })
    }

    /// Drain group ids that need a scheduled convergence tick.
    pub fn drain_pending_convergence_groups_json(
        &mut self,
    ) -> Result<String, wasm_bindgen::JsValue> {
        use cgka_traits::engine::CgkaEngine;

        serde_json::to_string(&self.0.drain_pending_convergence_groups()).map_err(|error| {
            wasm_bindgen::JsValue::from_str(&format!(
                "could not encode convergence groups: {error}"
            ))
        })
    }

    /// Return the current members of a group. The id is hexadecimal; member
    /// records use their serde JSON representation for the JS translation
    /// layer.
    pub fn members_json(&self, group_id_hex: String) -> Result<String, wasm_bindgen::JsValue> {
        use cgka_traits::engine::CgkaEngine;
        let group_id = decode_group_id_hex(&group_id_hex)?;
        let members = self
            .0
            .members(&group_id)
            .map_err(|error| wasm_bindgen::JsValue::from_str(&error.to_string()))?;
        serde_json::to_string(&members).map_err(|error| {
            wasm_bindgen::JsValue::from_str(&format!("could not encode group members: {error}"))
        })
    }

    /// Return the current epoch number for a group identified by hex.
    pub fn epoch(&self, group_id_hex: String) -> Result<u64, wasm_bindgen::JsValue> {
        use cgka_traits::engine::CgkaEngine;
        let group_id = decode_group_id_hex(&group_id_hex)?;
        self.0
            .epoch(&group_id)
            .map(|epoch| epoch.0)
            .map_err(|error| wasm_bindgen::JsValue::from_str(&error.to_string()))
    }

    /// Return the branch-specific epoch pin. Unlike the epoch number alone,
    /// this distinguishes forks that reach the same epoch on different MLS
    /// authenticators.
    pub fn epoch_pin_json(&self, group_id_hex: String) -> Result<String, wasm_bindgen::JsValue> {
        use cgka_traits::engine::CgkaEngine;
        let group_id = decode_group_id_hex(&group_id_hex)?;
        let pin = self
            .0
            .epoch_pin(&group_id)
            .map_err(|error| wasm_bindgen::JsValue::from_str(&error.to_string()))?;
        serde_json::to_string(&pin).map_err(|error| {
            wasm_bindgen::JsValue::from_str(&format!("could not encode epoch pin: {error}"))
        })
    }

    /// Return the local leaf's MLS tree index. This is not its index in the
    /// committed member roster, which can differ after removals.
    pub fn own_leaf_index(&self, group_id_hex: String) -> Result<u32, wasm_bindgen::JsValue> {
        use cgka_traits::engine::CgkaEngine;
        let group_id = decode_group_id_hex(&group_id_hex)?;
        self.0
            .own_leaf_index(&group_id)
            .map_err(|error| wasm_bindgen::JsValue::from_str(&error.to_string()))
    }

    /// Read a bounded set of signed app components in request order. This is
    /// the non-secret counterpart to the deliberately unexposed generic MLS
    /// safe-export-secret API.
    pub fn app_components_json(
        &self,
        group_id_hex: String,
        component_ids_json: String,
    ) -> Result<String, wasm_bindgen::JsValue> {
        use cgka_traits::engine::CgkaEngine;

        const MAX_COMPONENT_IDS: usize = 256;
        const MAX_COMPONENT_ID_JSON_BYTES: usize = 2_048;
        let group_id = decode_group_id_hex(&group_id_hex)?;
        if component_ids_json.len() > MAX_COMPONENT_ID_JSON_BYTES {
            return Err(wasm_bindgen::JsValue::from_str(
                "component id list exceeds 2048 bytes",
            ));
        }
        let component_ids: Vec<u16> = serde_json::from_str(&component_ids_json).map_err(|error| {
            wasm_bindgen::JsValue::from_str(&format!("invalid component id list: {error}"))
        })?;
        if component_ids.len() > MAX_COMPONENT_IDS {
            return Err(wasm_bindgen::JsValue::from_str(
                "component id list exceeds 256 entries",
            ));
        }
        let components = self
            .0
            .app_components(&group_id, &component_ids)
            .map_err(|error| wasm_bindgen::JsValue::from_str(&error.to_string()))?;
        serde_json::to_string(&components).map_err(|error| {
            wasm_bindgen::JsValue::from_str(&format!("could not encode app components: {error}"))
        })
    }

    /// Return the current authenticated recovery source for one exact member
    /// device. Both public keys are hex encoded; the returned source contains
    /// branch and leaf hashes, never MLS private key material.
    pub fn group_recovery_source_json(
        &self,
        group_id_hex: String,
        member_id_hex: String,
        device_key_hash_hex: String,
    ) -> Result<String, wasm_bindgen::JsValue> {
        if group_id_hex.len() > 2_048 {
            return Err(wasm_bindgen::JsValue::from_str(
                "group id exceeds 1024 bytes",
            ));
        }
        if member_id_hex.len() != 64 {
            return Err(wasm_bindgen::JsValue::from_str(
                "member id must be exactly 32 bytes",
            ));
        }
        if device_key_hash_hex.len() != 64 {
            return Err(wasm_bindgen::JsValue::from_str(
                "device key hash must be exactly 32 bytes",
            ));
        }
        let group_id = decode_group_id_hex(&group_id_hex)?;
        let member_bytes = hex::decode(&member_id_hex).map_err(|error| {
            wasm_bindgen::JsValue::from_str(&format!("invalid member id hex: {error}"))
        })?;
        let device_key_hash = hex::decode(&device_key_hash_hex).map_err(|error| {
            wasm_bindgen::JsValue::from_str(&format!("invalid device key hash hex: {error}"))
        })?;
        let device_key_hash: [u8; 32] = device_key_hash.try_into().map_err(|_| {
            wasm_bindgen::JsValue::from_str("device key hash must be exactly 32 bytes")
        })?;
        let source = self
            .0
            .group_recovery_source(
                &group_id,
                &MemberId::new(member_bytes),
                &device_key_hash,
            )
            .map_err(|error| wasm_bindgen::JsValue::from_str(&error.to_string()))?;
        serde_json::to_string(&source).map_err(|error| {
            wasm_bindgen::JsValue::from_str(&format!("could not encode recovery source: {error}"))
        })
    }

    /// Retry hydration for a group quarantined during session startup. The
    /// engine refuses retries whose live state cannot safely be restored.
    pub fn retry_group_hydration_json(
        &mut self,
        group_id_hex: String,
    ) -> Result<bool, wasm_bindgen::JsValue> {
        let group_id = decode_group_id_hex(&group_id_hex)?;
        self.0
            .retry_hydrate_quarantined_group(&group_id)
            .map_err(|error| wasm_bindgen::JsValue::from_str(&error.to_string()))
    }
}

#[cfg(target_arch = "wasm32")]
fn hydration_quarantine_reason_name(reason: GroupHydrationQuarantineReason) -> &'static str {
    match reason {
        GroupHydrationQuarantineReason::OpenMlsLoadFailed => "openmls_load_failed",
        GroupHydrationQuarantineReason::OpenMlsGroupMissing => "openmls_group_missing",
        GroupHydrationQuarantineReason::MemberValidationFailed => "member_validation_failed",
        GroupHydrationQuarantineReason::GroupRecordLoadFailed => "group_record_load_failed",
        GroupHydrationQuarantineReason::PendingCommitRecoveryFailed => "pending_commit_recovery_failed",
        GroupHydrationQuarantineReason::RewindRestoreFailed => "rewind_restore_failed",
    }
}

#[cfg(target_arch = "wasm32")]
fn intern_wasm_feature(value: &str) -> Result<&'static str, wasm_bindgen::JsValue> {
    use std::sync::OnceLock;

    const MAX_FEATURE_NAME_BYTES: usize = 128;
    const MAX_FEATURE_NAMES: usize = 256;
    static FEATURE_NAMES: OnceLock<RwLock<HashMap<String, &'static str>>> = OnceLock::new();

    if value.is_empty()
        || value.len() > MAX_FEATURE_NAME_BYTES
        || value.chars().any(char::is_control)
    {
        return Err(wasm_bindgen::JsValue::from_str(
            "feature name must be 1..128 bytes without control characters",
        ));
    }

    let names = FEATURE_NAMES.get_or_init(|| RwLock::new(HashMap::new()));
    if let Some(existing) = names.read().unwrap().get(value) {
        return Ok(*existing);
    }
    let mut names = names.write().unwrap();
    if let Some(existing) = names.get(value) {
        return Ok(*existing);
    }
    if names.len() >= MAX_FEATURE_NAMES {
        return Err(wasm_bindgen::JsValue::from_str(
            "too many distinct feature names",
        ));
    }
    let interned: &'static str = Box::leak(value.to_owned().into_boxed_str());
    names.insert(value.to_owned(), interned);
    Ok(interned)
}

#[cfg(target_arch = "wasm32")]
fn decode_group_id_hex(value: &str) -> Result<cgka_traits::types::GroupId, wasm_bindgen::JsValue> {
    let bytes = hex::decode(value)
        .map_err(|error| wasm_bindgen::JsValue::from_str(&format!("invalid group id hex: {error}")))?;
    Ok(cgka_traits::types::GroupId::new(bytes))
}

#[cfg(test)]
mod tests {
    use super::*;
    use cgka_traits::capabilities::GroupCapabilities;

    fn group_id(byte: u8) -> GroupId {
        GroupId::new(vec![byte])
    }

    fn sample_group(id: GroupId) -> Group {
        Group {
            id,
            name: "test".into(),
            description: String::new(),
            epoch: EpochId(0),
            members: Vec::new(),
            required_capabilities: GroupCapabilities::default(),
            protocol_profile: Default::default(),
            removed: false,
            unrecoverable: false,
            disbanded: None,
            join_epoch: EpochId(0),
            local_copy_install_epoch: EpochId(0),
            self_removed_sibling_slots: Default::default(),
            local_copy_welcome_created_at: None,
            device_roster_departures: Vec::new(),
        }
    }

    #[cfg(target_arch = "wasm32")]
    wasm_bindgen_test::wasm_bindgen_test_configure!(run_in_browser);

    #[cfg(target_arch = "wasm32")]
    #[wasm_bindgen_test::wasm_bindgen_test]
    async fn account_mirror_encrypts_and_hydrates_through_browser_indexeddb() {
        let namespace = format!("{:064x}", js_sys::Date::now() as u64);
        let mut storage = WasmStubStorage::default();
        storage.idb_namespace = namespace.clone();

        let id = group_id(43);
        let group = sample_group(id.clone());
        storage
            .put_group_with_roster(&group, &CommittedMembers::from_ids(Vec::new()))
            .unwrap();
        idb::flush(&namespace).await.unwrap();

        let old_rows = idb::get_all(&namespace, "groups").await.unwrap();
        assert_eq!(old_rows.len(), 1);
        assert!(!old_rows[0].1.starts_with(b"NCCMIRR1"));

        let mut restored = WasmStubStorage::default();
        restored.idb_namespace = namespace.clone();
        let mut restore_key = [0x35; 32];
        idb::set_encryption_key(&namespace, &mut restore_key).await.unwrap();
        restored.hydrate().await.unwrap();
        assert_eq!(restored.get_group(&id).unwrap(), group);
        let encrypted_rows = idb::get_all(&namespace, "groups").await.unwrap();
        assert!(encrypted_rows[0].1.starts_with(b"NCCMIRR1"));
    }

    #[cfg(target_arch = "wasm32")]
    #[wasm_bindgen_test::wasm_bindgen_test]
    async fn account_device_history_key_is_encrypted_and_hydrated() {
        use cgka_traits::storage::AccountDeviceHistoryKeyStorage;
        use zeroize::Zeroizing;

        let namespace = format!("history-key-{:064x}", js_sys::Date::now() as u64);
        let identity = MemberId::new(vec![0x41, 0x42]);
        let mut storage = WasmStubStorage::default();
        storage.idb_namespace = namespace.clone();
        let mut mirror_key = [0x5A; 32];
        idb::set_encryption_key(&namespace, &mut mirror_key)
            .await
            .unwrap();

        let device_key = AccountDeviceHistoryKey {
            marmot_identity: identity.clone(),
            ciphersuite: 0x0001,
            public_key: vec![0xAA, 0xBB],
            private_key: Zeroizing::new(vec![0xCC, 0xDD]),
        };
        storage
            .put_account_device_history_key_if_absent(&device_key)
            .unwrap();
        idb::flush(&namespace).await.unwrap();

        let rows = idb::get_all(&namespace, "account_device_history_keys")
            .await
            .unwrap();
        assert_eq!(rows.len(), 1);
        assert!(rows[0].1.starts_with(b"NCCMIRR1"));
        assert!(!rows[0].1.windows(2).any(|window| window == [0xCC, 0xDD]));

        let mut restored = WasmStubStorage::default();
        restored.idb_namespace = namespace.clone();
        let mut restore_key = [0x5A; 32];
        idb::set_encryption_key(&namespace, &mut restore_key)
            .await
            .unwrap();
        restored.hydrate().await.unwrap();
        let restored_key = restored
            .account_device_history_key(&identity)
            .unwrap()
            .unwrap();
        assert_eq!(restored_key.public_key, device_key.public_key);
        assert_eq!(restored_key.private_key.as_slice(), &[0xCC, 0xDD]);
    }

    #[cfg(target_arch = "wasm32")]
    #[wasm_bindgen_test::wasm_bindgen_test]
    async fn missing_openmls_group_is_visible_and_retryable_from_wasm() {
        // A group record without its corresponding OpenMLS state models a
        // partial IndexedDB restore. Seed the ordinary storage provider
        // directly so this exercises EngineBuilder's real hydration path
        // without a production fault-injection API.
        let storage = WasmStubStorage::default();
        let id = group_id(0x2b);
        storage
            .groups
            .write()
            .unwrap()
            .insert(id.clone(), sample_group(id.clone()));

        let mls = storage.mls.clone();
        let groups = storage.groups.clone();
        let messages = storage.messages.clone();
        let message_order = storage.message_order.clone();
        let key_package_bundles = storage.key_package_bundles.clone();
        let mut engine = engine_session::build_ephemeral_engine(storage).unwrap();
        engine.hydrate_all_stored_groups().unwrap();
        let mut handle = MarmotEngineHandle(
            engine,
            mls,
            groups,
            messages,
            message_order,
            key_package_bundles,
        );

        let groups: serde_json::Value =
            serde_json::from_str(&handle.list_groups_json().unwrap()).unwrap();
        assert_eq!(groups[0]["hydration_quarantine_reason"], "openmls_group_missing");
        let quarantine: serde_json::Value =
            serde_json::from_str(&handle.quarantined_groups_json().unwrap()).unwrap();
        assert_eq!(quarantine[0]["group_id_hex"], id.to_string());
        assert_eq!(quarantine[0]["reason"], "openmls_group_missing");

        assert!(!handle.retry_group_hydration_json(id.to_string()).unwrap());
        let quarantine_after_retry: serde_json::Value =
            serde_json::from_str(&handle.quarantined_groups_json().unwrap()).unwrap();
        assert_eq!(quarantine_after_retry, quarantine);
    }

    #[test]
    fn put_then_get_group_round_trips() {
        let storage = WasmStubStorage::default();
        let id = group_id(1);
        let group = sample_group(id.clone());
        let committed = CommittedMembers::from_ids(Vec::new());
        storage.put_group_with_roster(&group, &committed).unwrap();
        assert_eq!(storage.get_group(&id).unwrap(), group);
        assert_eq!(storage.list_groups().unwrap(), vec![id.clone()]);
        storage.delete_group(&id).unwrap();
        assert!(matches!(storage.get_group(&id), Err(StorageError::NotFound)));
    }

    #[test]
    fn list_messages_preserves_arrival_order_and_filters() {
        let storage = WasmStubStorage::default();
        let group_a = group_id(1);
        let group_b = group_id(2);
        let make = |id: u8, group: &GroupId, epoch: u64| MessageRecord {
            id: MessageId::new(vec![id]),
            group_id: group.clone(),
            epoch: EpochId(epoch),
            state: MessageState::Created,
            payload: Vec::new(),
            deferred_peel: None,
        };
        storage.put_message(&make(1, &group_a, 0)).unwrap();
        storage.put_message(&make(2, &group_b, 0)).unwrap();
        storage.put_message(&make(3, &group_a, 1)).unwrap();

        let a_messages = storage.list_messages(&group_a, EpochId(0)).unwrap();
        assert_eq!(
            a_messages.iter().map(|m| m.id.clone()).collect::<Vec<_>>(),
            vec![MessageId::new(vec![1]), MessageId::new(vec![3])]
        );
        let a_from_epoch_1 = storage.list_messages(&group_a, EpochId(1)).unwrap();
        assert_eq!(a_from_epoch_1.len(), 1);
    }

    #[test]
    fn snapshot_round_trip_restores_group_and_messages() {
        let storage = WasmStubStorage::default();
        let id = group_id(9);
        let group = sample_group(id.clone());
        storage
            .put_group_with_roster(&group, &CommittedMembers::from_ids(Vec::new()))
            .unwrap();
        let record = MessageRecord {
            id: MessageId::new(vec![42]),
            group_id: id.clone(),
            epoch: EpochId(0),
            state: MessageState::Created,
            payload: b"hi".to_vec(),
            deferred_peel: None,
        };
        storage.put_message(&record).unwrap();
        storage.create_group_snapshot(&id, "pre-change").unwrap();

        storage.delete_message(&record.id).unwrap();
        storage.delete_group(&id).unwrap();
        assert!(storage.get_group(&id).is_err());

        storage.rollback_group_to_snapshot(&id, "pre-change").unwrap();
        assert_eq!(storage.get_group(&id).unwrap(), group);
        assert_eq!(storage.get_message(&record.id).unwrap(), record);
    }

    #[test]
    fn pending_event_rejects_unsupported_variant() {
        let storage = WasmStubStorage::default();
        let event = GroupEvent::LocalGroupCopyRestored {
            group_id: group_id(1),
        };
        assert!(storage.put_pending_application_event(&event).is_err());
    }

    #[test]
    fn put_committed_roster_reports_recorded_unchanged_then_replaced() {
        let storage = WasmStubStorage::default();
        let id = group_id(1);
        let alice = CommittedMembers::from_ids(vec![MemberId::new(vec![1])]);
        let both = CommittedMembers::from_ids(vec![MemberId::new(vec![1]), MemberId::new(vec![2])]);

        let first = storage.put_committed_roster(&id, &alice).unwrap();
        assert!(matches!(first, CommittedRosterWrite::Recorded(_)));

        let second = storage.put_committed_roster(&id, &alice).unwrap();
        assert!(matches!(second, CommittedRosterWrite::Unchanged(_)));
        assert_eq!(
            storage.committed_roster_revision(&id).unwrap(),
            Some(match second {
                CommittedRosterWrite::Unchanged(revision) => revision,
                _ => unreachable!(),
            })
        );

        let third = storage.put_committed_roster(&id, &both).unwrap();
        assert!(matches!(third, CommittedRosterWrite::Replaced(_)));
        assert_eq!(
            storage.committed_roster(&id).unwrap().unwrap().members,
            both
        );
    }

    #[test]
    fn roster_revisions_never_repeat_even_across_delete_and_recreate() {
        let storage = WasmStubStorage::default();
        let id = group_id(1);
        let group = sample_group(id.clone());
        let members = CommittedMembers::from_ids(vec![MemberId::new(vec![1])]);

        storage.put_group_with_roster(&group, &members).unwrap();
        let first_revision = storage.committed_roster_revision(&id).unwrap().unwrap();

        storage.delete_group(&id).unwrap();
        assert_eq!(storage.committed_roster(&id).unwrap(), None);

        storage.put_group_with_roster(&group, &members).unwrap();
        let second_revision = storage.committed_roster_revision(&id).unwrap().unwrap();
        assert_ne!(first_revision, second_revision);
    }

    #[test]
    fn hydrate_from_rows_restores_groups_messages_and_rosters() {
        let id = group_id(5);
        let group = sample_group(id.clone());
        let record = MessageRecord {
            id: MessageId::new(vec![7]),
            group_id: id.clone(),
            epoch: EpochId(0),
            state: MessageState::Created,
            payload: b"hydrated".to_vec(),
            deferred_peel: None,
        };
        let roster = CommittedRoster {
            revision: RosterRevision(41),
            members: CommittedMembers::from_ids(vec![MemberId::new(vec![9])]),
        };

        let mut rows_by_store = HashMap::new();
        rows_by_store.insert(
            "groups",
            vec![(id.as_slice().to_vec(), serde_json::to_vec(&group).unwrap())],
        );
        rows_by_store.insert(
            "messages",
            vec![(
                record.id.as_slice().to_vec(),
                serde_json::to_vec(&(1u64, &record)).unwrap(),
            )],
        );
        rows_by_store.insert(
            "rosters",
            vec![(
                id.as_slice().to_vec(),
                serde_json::to_vec(&StoredRoster::from(&roster)).unwrap(),
            )],
        );

        let storage = WasmStubStorage::default();
        storage.hydrate_from_rows(rows_by_store).unwrap();

        assert_eq!(storage.get_group(&id).unwrap(), group);
        assert_eq!(storage.get_message(&record.id).unwrap(), record);
        assert_eq!(storage.committed_roster(&id).unwrap().unwrap(), roster);

        // The next revision minted after hydration must not collide with
        // the restored one (41), which is the whole point of restoring
        // `next_roster_revision` rather than leaving it at its zero default.
        let new_members = CommittedMembers::from_ids(vec![MemberId::new(vec![1])]);
        let write = storage.put_committed_roster(&id, &new_members).unwrap();
        match write {
            CommittedRosterWrite::Replaced(revision) => assert!(revision.0 > 41),
            other => panic!("expected Replaced, got {other:?}"),
        }
    }

    #[test]
    fn hydrate_from_rows_restores_every_new_mirrored_store() {
        use cgka_traits::storage::{
            AccountDeviceSignerStorage, CapabilityStorage, ConvergencePolicyStorage,
            DeviceGroupWelcomeStorage, DisbandTombstoneStorage, LeaveRequestStorage,
        };

        let id = group_id(3);

        // Value-keyed store (the common case): the record carries its own
        // `group_id`, no raw-key decoding needed.
        let leave_request = LeaveRequest {
            group_id: id.clone(),
            requested_at_ms: 1,
            last_proposed_epoch: None,
            blocked: None,
        };

        // Raw-key-keyed store: `DisbandTombstone` has no `group_id` field of
        // its own, so the IndexedDB key is the only source of it.
        let tombstone = DisbandTombstone {
            epoch: EpochId(0),
            actor: MemberId::new(vec![1]),
            origin_commit_id: None,
            commit_digest: [0u8; 32],
            local_was_committer_leaf: false,
            former_members: Vec::new(),
            announced: true,
        };

        // Opaque-bytes store, also raw-key-keyed.
        let policy_bytes = vec![1, 2, 3];

        // `Feature(&'static str)`'s `Box::leak` reconstruction path.
        use cgka_traits::capabilities::{Capability, RequirementLevel};
        let requirement = CapabilityRequirement {
            requires: Capability::Proposal(1),
            level: RequirementLevel::Required,
            description: "test",
        };

        let mut rows_by_store = HashMap::new();
        rows_by_store.insert(
            "leave_requests",
            vec![(
                id.as_slice().to_vec(),
                serde_json::to_vec(&leave_request).unwrap(),
            )],
        );
        rows_by_store.insert(
            "disband_tombstones",
            vec![(
                id.as_slice().to_vec(),
                serde_json::to_vec(&tombstone).unwrap(),
            )],
        );
        rows_by_store.insert(
            "convergence_policies",
            vec![(
                id.as_slice().to_vec(),
                serde_json::to_vec(&policy_bytes).unwrap(),
            )],
        );
        rows_by_store.insert(
            "capability_requirements",
            vec![(
                b"hydrated-feature".to_vec(),
                serde_json::to_vec(&requirement).unwrap(),
            )],
        );

        let storage = WasmStubStorage::default();
        storage.hydrate_from_rows(rows_by_store).unwrap();

        assert_eq!(storage.leave_request(&id).unwrap(), Some(leave_request));
        assert_eq!(storage.disband_tombstone(&id).unwrap(), Some(tombstone));
        assert_eq!(storage.convergence_policy(&id).unwrap(), Some(policy_bytes));
        assert_eq!(
            storage
                .feature_requirement(&Feature("hydrated-feature"))
                .unwrap(),
            Some(requirement)
        );

        // Device-group welcome expectations and account-device signers are
        // untouched by this hydration call — a store with no rows for it
        // must come back empty, not panic (`unwrap_or_default` inside `take`).
        assert_eq!(
            storage.device_group_welcome_expectation(&id).unwrap(),
            None
        );
        assert_eq!(
            storage.account_device_signer(&MemberId::new(vec![1])).unwrap(),
            None
        );
    }

    #[test]
    fn disband_tombstone_preserves_announced_marker_across_overwrite() {
        use cgka_traits::storage::DisbandTombstoneStorage;
        let storage = WasmStubStorage::default();
        let id = group_id(1);
        let tombstone = DisbandTombstone {
            epoch: EpochId(0),
            actor: MemberId::new(vec![1]),
            origin_commit_id: None,
            commit_digest: [0u8; 32],
            local_was_committer_leaf: false,
            former_members: Vec::new(),
            announced: false,
        };
        storage.put_disband_tombstone(&id, &tombstone).unwrap();
        storage.mark_disband_tombstone_announced(&id).unwrap();
        assert!(storage.disband_tombstone(&id).unwrap().unwrap().announced);

        // A later write of the *same* unannounced tombstone value must not
        // un-announce it — the trait doc is explicit that `put` preserves
        // an already-set marker rather than taking it from the argument.
        storage.put_disband_tombstone(&id, &tombstone).unwrap();
        assert!(storage.disband_tombstone(&id).unwrap().unwrap().announced);

        // Deleting the group's other local state must not remove the
        // tombstone: it has "no foreign key" by design.
        storage.delete_group(&id).unwrap();
        assert!(storage.disband_tombstone(&id).unwrap().is_some());
    }

    #[test]
    fn change_not_delivered_keeps_first_record_for_a_commit() {
        use cgka_traits::storage::{ChangeOrigin, OutboundIntentStorage};
        let storage = WasmStubStorage::default();
        let id = group_id(1);
        let commit_id = MessageId::new(vec![7]);
        let first = ChangeNotDelivered {
            group_id: id.clone(),
            commit_id: commit_id.clone(),
            origin: ChangeOrigin::Direct,
            intent_kind: "update_group_data".into(),
            reason: "not_delivered".into(),
            at_ms: 1,
        };
        let second = ChangeNotDelivered {
            at_ms: 2,
            reason: "refused".into(),
            ..first.clone()
        };
        storage.put_change_not_delivered(&first).unwrap();
        storage.put_change_not_delivered(&second).unwrap();

        let rows = storage.changes_not_delivered(&id).unwrap();
        assert_eq!(rows, vec![first]);

        assert!(storage.delete_change_not_delivered(&id, &commit_id).unwrap());
        assert!(!storage.delete_change_not_delivered(&id, &commit_id).unwrap());
        assert_eq!(storage.changes_not_delivered(&id).unwrap(), Vec::new());
    }

    #[test]
    fn account_device_history_key_is_stored_only_once() {
        use cgka_traits::storage::AccountDeviceHistoryKeyStorage;
        use zeroize::Zeroizing;
        let storage = WasmStubStorage::default();
        let identity = MemberId::new(vec![1]);
        let first = AccountDeviceHistoryKey {
            marmot_identity: identity.clone(),
            ciphersuite: 1,
            public_key: vec![0xAA],
            private_key: Zeroizing::new(vec![1, 2, 3]),
        };
        let second = AccountDeviceHistoryKey {
            public_key: vec![0xBB],
            private_key: Zeroizing::new(vec![9, 9, 9]),
            ..first.clone()
        };

        let stored_first = storage
            .put_account_device_history_key_if_absent(&first)
            .unwrap();
        assert_eq!(stored_first.public_key, first.public_key);

        // Second call must return the *first* key, unchanged.
        let stored_second = storage
            .put_account_device_history_key_if_absent(&second)
            .unwrap();
        assert_eq!(stored_second.public_key, first.public_key);
        assert_eq!(
            storage
                .account_device_history_key(&identity)
                .unwrap()
                .unwrap()
                .public_key,
            first.public_key
        );
    }

    #[test]
    fn hydrate_restores_account_device_history_key() {
        let identity = MemberId::new(vec![0x11, 0x22]);
        let stored = StoredAccountDeviceHistoryKey {
            ciphersuite: 0x0001,
            public_key: vec![0xAA, 0xBB],
            private_key: vec![0xCC, 0xDD],
        };
        let row = serde_json::to_vec(&stored).unwrap();
        let storage = WasmStubStorage::default();
        let mut rows = HashMap::new();
        rows.insert(
            "account_device_history_keys",
            vec![(identity.as_slice().to_vec(), row)],
        );

        storage.hydrate_from_rows(rows).unwrap();
        let restored = storage
            .account_device_history_key(&identity)
            .unwrap()
            .unwrap();
        assert_eq!(restored.ciphersuite, stored.ciphersuite);
        assert_eq!(restored.public_key, stored.public_key);
        assert_eq!(restored.private_key.as_slice(), stored.private_key.as_slice());
    }

    #[test]
    fn hydrate_from_rows_restores_message_order_by_sequence_not_key_order() {
        // Message ids deliberately chosen so ascending *key* (id byte)
        // order is the exact reverse of arrival order — the case that
        // sorting by `get_all`'s row order (what `take` hands back) would
        // get wrong, and sorting by the mirrored sequence gets right.
        let group = group_id(1);
        let make = |id: u8| MessageRecord {
            id: MessageId::new(vec![id]),
            group_id: group.clone(),
            epoch: EpochId(0),
            state: MessageState::Created,
            payload: Vec::new(),
            deferred_peel: None,
        };
        let first_arrived = make(9); // highest key byte, arrived first
        let second_arrived = make(1); // lowest key byte, arrived second

        let mut rows_by_store = HashMap::new();
        rows_by_store.insert(
            "messages",
            vec![
                (
                    first_arrived.id.as_slice().to_vec(),
                    serde_json::to_vec(&(1u64, &first_arrived)).unwrap(),
                ),
                (
                    second_arrived.id.as_slice().to_vec(),
                    serde_json::to_vec(&(2u64, &second_arrived)).unwrap(),
                ),
            ],
        );

        let storage = WasmStubStorage::default();
        storage.hydrate_from_rows(rows_by_store).unwrap();

        let restored = storage.list_messages(&group, EpochId(0)).unwrap();
        assert_eq!(
            restored.iter().map(|m| m.id.clone()).collect::<Vec<_>>(),
            vec![first_arrived.id.clone(), second_arrived.id.clone()],
            "must come back in arrival (sequence) order, not ascending id order"
        );
    }

    #[test]
    fn mirror_sequence_for_reuses_the_sequence_already_assigned_to_an_id() {
        // The exact mechanism `update_message_state` and `put_outbound_fanout`
        // rely on to avoid moving an already-mirrored row in arrival order
        // when it's rewritten: same id must get the same sequence back,
        // every time, while a genuinely new id gets a fresh, larger one.
        let storage = WasmStubStorage::default();
        let id = MessageId::new(vec![1]);

        let first_call = storage.mirror_sequence_for(&storage.message_sequences, &id);
        let second_call = storage.mirror_sequence_for(&storage.message_sequences, &id);
        assert_eq!(
            first_call, second_call,
            "re-requesting the same id's sequence must not mint a new one"
        );

        let other_id = MessageId::new(vec![2]);
        let other_sequence = storage.mirror_sequence_for(&storage.message_sequences, &other_id);
        assert_ne!(first_call, other_sequence);

        // The two sequence tables share one counter (`next_mirror_sequence`)
        // by design, so a fanout id must not collide with a message id's
        // already-assigned value either.
        let fanout_id = MessageId::new(vec![3]);
        let fanout_sequence = storage.mirror_sequence_for(&storage.fanout_sequences, &fanout_id);
        assert_ne!(fanout_sequence, first_call);
        assert_ne!(fanout_sequence, other_sequence);
    }

    #[test]
    fn intern_static_str_reuses_the_same_allocation_for_equal_content() {
        let storage = WasmStubStorage::default();
        let first = storage.intern_static_str("marmot.feature.example.v1");
        let second = storage.intern_static_str("marmot.feature.example.v1");
        // Pointer equality, not just `==`: the whole point of interning by
        // content is that equal content gets back the *same* leaked
        // allocation rather than a fresh one, which is what actually bounds
        // the leak to "one per distinct name ever seen".
        assert_eq!(first.as_ptr(), second.as_ptr());

        let different = storage.intern_static_str("marmot.feature.other.v1");
        assert_ne!(first.as_ptr(), different.as_ptr());
    }

    #[test]
    fn hydrating_the_same_feature_twice_does_not_leak_a_second_allocation() {
        use cgka_traits::capabilities::{Capability, RequirementLevel};
        let requirement = CapabilityRequirement {
            requires: Capability::Proposal(1),
            level: RequirementLevel::Required,
            description: "test",
        };
        let rows = || {
            let mut rows_by_store = HashMap::new();
            rows_by_store.insert(
                "capability_requirements",
                vec![(
                    b"repeated-feature".to_vec(),
                    serde_json::to_vec(&requirement).unwrap(),
                )],
            );
            rows_by_store
        };

        let storage = WasmStubStorage::default();
        storage.hydrate_from_rows(rows()).unwrap();
        let first = storage
            .feature_requirement(&Feature("repeated-feature"))
            .unwrap()
            .unwrap();

        // Hydrating again (e.g. a second `hydrate()` call in one session)
        // must reuse the already-interned `&'static str` for this feature
        // name, not mint and leak a second one for the same content.
        storage.hydrate_from_rows(rows()).unwrap();
        let second = storage
            .feature_requirement(&Feature("repeated-feature"))
            .unwrap()
            .unwrap();

        // Two distinct strings go through the pool here (the feature name
        // "repeated-feature" and the description "test"), so the pool
        // holds two entries — the assertion is that hydrating twice does
        // NOT grow it to four, not that it's a singleton.
        assert_eq!(
            storage.feature_name_pool.read().unwrap().len(),
            2,
            "hydrating the same content twice must not grow the intern pool"
        );
        assert_eq!(first.description.as_ptr(), second.description.as_ptr());
    }

    #[test]
    fn record_roster_tag_keys_keeps_later_time_and_unions_held_as_removed() {
        let storage = WasmStubStorage::default();
        let id = group_id(1);
        let slot = [7u8; 32];
        let key_a = RosterTagKey {
            slot,
            tag_signature_key: vec![1],
            held_as_removed: false,
        };

        storage.record_roster_tag_keys(&id, &[key_a.clone()], 10).unwrap();
        // Same (slot, tag_signature_key) pair, earlier time and not held as
        // removed this call — the trait doc says the pair "keeps the later
        // of the two times, and is held as removed once either sighting
        // was", so neither of these must downgrade the stored entry.
        let key_a_removed = RosterTagKey {
            held_as_removed: true,
            ..key_a.clone()
        };
        storage.record_roster_tag_keys(&id, &[key_a_removed], 5).unwrap();

        let stored = storage.roster_tag_keys(&id, 0).unwrap();
        assert_eq!(stored.len(), 1);
        assert!(stored[0].held_as_removed);

        // Seen again later still extends the time even though it's already
        // held as removed.
        storage
            .record_roster_tag_keys(&id, &[key_a.clone()], 20)
            .unwrap();
        assert_eq!(storage.roster_tag_keys(&id, 15).unwrap().len(), 1);
        assert_eq!(storage.roster_tag_keys(&id, 25).unwrap().len(), 0);
    }

    #[test]
    fn prune_roster_tag_keys_respects_per_slot_limit_and_removed_exception() {
        let storage = WasmStubStorage::default();
        let id = group_id(1);
        let slot = [1u8; 32];
        // Four keys in one slot, seen at times 10..40; `per_slot` below
        // keeps only the two most recent by rank (30, 40) — except key at
        // time 10 is held-as-removed and is this slot's most-recently-seen
        // held-as-removed key, so it must survive the rank cutoff anyway.
        let removed_key = RosterTagKey {
            slot,
            tag_signature_key: vec![10],
            held_as_removed: true,
        };
        storage
            .record_roster_tag_keys(&id, &[removed_key.clone()], 10)
            .unwrap();
        for seen_at in [20u64, 30, 40] {
            let key = RosterTagKey {
                slot,
                tag_signature_key: vec![seen_at as u8],
                held_as_removed: false,
            };
            storage.record_roster_tag_keys(&id, &[key], seen_at).unwrap();
        }

        storage.prune_roster_tag_keys(0, 2).unwrap();

        let remaining = storage.roster_tag_keys(&id, 0).unwrap();
        let remaining_tags: Vec<Vec<u8>> = remaining
            .iter()
            .map(|key| key.tag_signature_key.clone())
            .collect();
        assert_eq!(remaining.len(), 3, "rank-2 plus the removed exception");
        assert!(remaining_tags.contains(&vec![10]), "removed exception kept");
        assert!(remaining_tags.contains(&vec![30]));
        assert!(remaining_tags.contains(&vec![40]));
        assert!(!remaining_tags.contains(&vec![20]), "ranked out, no exception");
    }

    #[test]
    fn prune_roster_tag_keys_drops_by_time_even_the_removed_exception() {
        // "that one goes only by time" — the removed-exception entry is
        // exempt from the per-slot RANK cutoff, not from the `before` time
        // cutoff.
        let storage = WasmStubStorage::default();
        let id = group_id(1);
        let slot = [2u8; 32];
        let removed_key = RosterTagKey {
            slot,
            tag_signature_key: vec![1],
            held_as_removed: true,
        };
        storage.record_roster_tag_keys(&id, &[removed_key], 5).unwrap();

        storage.prune_roster_tag_keys(10, 100).unwrap();

        assert_eq!(storage.roster_tag_keys(&id, 0).unwrap(), Vec::new());
    }

    #[test]
    fn renew_roster_tag_keys_extends_only_keys_at_or_after_since() {
        let storage = WasmStubStorage::default();
        let id = group_id(1);
        let slot = [3u8; 32];
        let old_key = RosterTagKey {
            slot,
            tag_signature_key: vec![1],
            held_as_removed: false,
        };
        let recent_key = RosterTagKey {
            slot,
            tag_signature_key: vec![2],
            held_as_removed: false,
        };
        storage.record_roster_tag_keys(&id, &[old_key], 5).unwrap();
        storage.record_roster_tag_keys(&id, &[recent_key], 50).unwrap();

        storage.renew_roster_tag_keys(&id, &slot, 20, 100).unwrap();

        // Only the key already at or after `since` (50) gets renewed to
        // 100; the older one (5) is untouched and still prunes at before=10.
        storage.prune_roster_tag_keys(10, 100).unwrap();
        let remaining: Vec<Vec<u8>> = storage
            .roster_tag_keys(&id, 0)
            .unwrap()
            .into_iter()
            .map(|key| key.tag_signature_key)
            .collect();
        assert_eq!(remaining, vec![vec![2]]);
    }

    #[test]
    fn sibling_add_retention_and_forget_unless_recorded_since() {
        let storage = WasmStubStorage::default();
        let id = group_id(1);
        let slot_a = [1u8; 32];
        let slot_b = [2u8; 32];

        storage.record_sibling_adds(&id, &[slot_a], 1_000).unwrap();
        // A later call with a much later `added_at` prunes anything older
        // than `added_at - SIBLING_ADD_RETENTION_SECS`.
        let later = 1_000 + SIBLING_ADD_RETENTION_SECS + 10;
        storage.record_sibling_adds(&id, &[slot_b], later).unwrap();

        let remaining = storage.sibling_adds().unwrap();
        assert_eq!(remaining.len(), 1);
        assert_eq!(remaining[0].slot, slot_b);

        // Re-recording slot_b bumps its time; forgetting the stale
        // (pre-bump) record must then be a no-op.
        let stale = SiblingAdd {
            group_id: id.clone(),
            slot: slot_b,
            added_at: later,
        };
        storage.record_sibling_adds(&id, &[slot_b], later + 5).unwrap();
        storage.forget_sibling_add(&stale).unwrap();
        assert_eq!(storage.sibling_adds().unwrap().len(), 1, "not forgotten — recorded again since");

        let current = SiblingAdd {
            group_id: id,
            slot: slot_b,
            added_at: later + 5,
        };
        storage.forget_sibling_add(&current).unwrap();
        assert_eq!(storage.sibling_adds().unwrap(), Vec::new());
    }

    #[test]
    fn issued_private_key_packages_list_oldest_first() {
        use cgka_traits::storage::IssuedPrivateKeyPackage;
        let storage = WasmStubStorage::default();
        let make = |key_package_ref: u8, issued_at: u64| IssuedPrivateKeyPackage {
            key_package_ref: vec![key_package_ref],
            recipient_slot: [0u8; 32],
            not_before: 0,
            not_after: 0,
            key_package: Vec::new(),
            issued_at,
            hand_off_queued: false,
            counted: true,
            request_id: None,
        };
        storage.put_issued_private_key_package(&make(2, 20)).unwrap();
        storage.put_issued_private_key_package(&make(1, 10)).unwrap();

        let listed = storage.list_issued_private_key_packages().unwrap();
        assert_eq!(
            listed.iter().map(|r| r.key_package_ref.clone()).collect::<Vec<_>>(),
            vec![vec![1], vec![2]]
        );

        storage.delete_issued_private_key_package(&[1]).unwrap();
        assert_eq!(storage.list_issued_private_key_packages().unwrap().len(), 1);
    }

    #[test]
    fn hydrate_from_rows_restores_every_optional_accessor_store() {
        use cgka_traits::maintenance::{
            DurableGroupEvolution, GroupEvolutionPhase, GroupEvolutionSemantic,
            GroupMaintenanceState, KeyPackageLifecycleState, MaintenanceObligation,
            MaintenancePhase, MaintenanceTrigger, PeriodicMaintenancePolicy,
        };
        use cgka_traits::storage::{IssuedPrivateKeyPackage, MaintenanceStorage, SiblingAddStorage};
        use cgka_traits::transport::Timestamp;

        let id = group_id(4);
        let message = MessageId::new(vec![1]);

        let lifecycle = KeyPackageLifecycleState {
            stable_slot_id: "slot".into(),
            phase: MaintenancePhase::Complete,
            current_key_package: None,
            current_key_package_ref: None,
            current_not_before: None,
            current_not_after: None,
            authored_event_id: None,
            authored_event_created_at: None,
            authored_signed_event: None,
            publication_targets: Vec::new(),
            refresh_at: None,
            upgrade_rotation_recorded: false,
            generation_revision: 0,
            last_consumed_key_package_ref: None,
            last_consumed_at: None,
            retained_private_material: Vec::new(),
            pending_replacement: None,
            unusable_artifact_replaced_by: None,
            slot_withdrawn_at: None,
        };
        let group_maintenance = GroupMaintenanceState {
            group_id: id.clone(),
            enrolled_at: Some(Timestamp(1)),
            periodic_enrolled: true,
            last_own_leaf_rotation_at: None,
            next_periodic_rotation_at: None,
            leaf_refresh_due_at: None,
            post_join_history: None,
        };
        let obligation = MaintenanceObligation {
            id: message.clone(),
            group_id: id.clone(),
            trigger: MaintenanceTrigger::Manual,
            phase: MaintenancePhase::Complete,
            created_at: Timestamp(1),
            operational_target_at: None,
            overdue: false,
            eose_deadline_at: None,
            grace_until: None,
            quiet_since: None,
            own_leaf_baseline_hash: None,
            sampled_jitter_ms: 0,
            not_before: None,
            attempt_count: 0,
            semantic_rearm_count: 0,
            last_failure_code: None,
        };
        let evolution = DurableGroupEvolution {
            id: message.clone(),
            group_id: id.clone(),
            source_epoch: EpochId(0),
            target_epoch: EpochId(1),
            phase: GroupEvolutionPhase::Preparing,
            semantic: GroupEvolutionSemantic::Invite,
            own_leaf_before_hash: None,
            removal_members: Vec::new(),
            signed_message_id: None,
            pending_ref: None,
        };
        // `DurableTransportFanout` is deliberately not exercised here: its
        // fields (`TransportMessage`, `TransportPublishTarget`) have no
        // `Default` and constructing valid ones isn't worth the cost for a
        // test of plain id-keyed CRUD — the same shape already proven by
        // `group_evolutions`/`maintenance_obligations` above.
        let policy = PeriodicMaintenancePolicy::Disabled;
        let issued = IssuedPrivateKeyPackage {
            key_package_ref: vec![9],
            recipient_slot: [0u8; 32],
            not_before: 0,
            not_after: 0,
            key_package: Vec::new(),
            issued_at: 1,
            hand_off_queued: false,
            counted: true,
            request_id: None,
        };
        let slot = [5u8; 32];
        let roster_key = RosterTagKey {
            slot,
            tag_signature_key: vec![1, 2, 3],
            held_as_removed: false,
        };

        let mut rows_by_store = HashMap::new();
        rows_by_store.insert(
            "key_package_lifecycle",
            vec![(b"singleton".to_vec(), serde_json::to_vec(&lifecycle).unwrap())],
        );
        rows_by_store.insert(
            "periodic_maintenance_policy",
            vec![(b"singleton".to_vec(), serde_json::to_vec(&policy).unwrap())],
        );
        rows_by_store.insert(
            "group_maintenance",
            vec![(
                id.as_slice().to_vec(),
                serde_json::to_vec(&group_maintenance).unwrap(),
            )],
        );
        rows_by_store.insert(
            "maintenance_obligations",
            vec![(message.as_slice().to_vec(), serde_json::to_vec(&obligation).unwrap())],
        );
        rows_by_store.insert(
            "group_evolutions",
            vec![(message.as_slice().to_vec(), serde_json::to_vec(&evolution).unwrap())],
        );
        rows_by_store.insert(
            "issued_private_key_packages",
            vec![(vec![9], serde_json::to_vec(&issued).unwrap())],
        );
        rows_by_store.insert(
            "roster_tag_keys",
            vec![(
                group_slot_key(&id, &slot),
                serde_json::to_vec(&vec![(StoredRosterTagKey::from(&roster_key), 42u64)]).unwrap(),
            )],
        );
        rows_by_store.insert(
            "sibling_adds",
            vec![(group_slot_key(&id, &slot), serde_json::to_vec(&77u64).unwrap())],
        );

        let storage = WasmStubStorage::default();
        storage.hydrate_from_rows(rows_by_store).unwrap();

        assert_eq!(storage.key_package_lifecycle().unwrap(), Some(lifecycle));
        assert_eq!(storage.periodic_maintenance_policy().unwrap(), policy);
        assert_eq!(
            storage.group_maintenance(&id).unwrap(),
            Some(group_maintenance)
        );
        assert_eq!(
            storage.maintenance_obligation(&message).unwrap(),
            Some(obligation)
        );
        assert_eq!(storage.group_evolution(&message).unwrap(), Some(evolution));
        assert_eq!(
            storage.issued_private_key_package(&[9]).unwrap(),
            Some(issued)
        );
        // The real test of `decode_group_slot_key`: both the group id and
        // the slot had to be recovered correctly from the raw IndexedDB
        // key, not from the stored value (sibling_adds' value is a bare
        // u64 with no identifying information at all).
        assert_eq!(storage.roster_tag_keys(&id, 0).unwrap(), vec![roster_key]);
        assert_eq!(
            storage.sibling_adds().unwrap(),
            vec![SiblingAdd {
                group_id: id,
                slot,
                added_at: 77
            }]
        );
    }
}
