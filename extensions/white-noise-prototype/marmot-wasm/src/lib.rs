//! Scoped stub: real, correct in-memory `GroupStorage` + `MessageStorage`,
//! with a best-effort async IndexedDB mirror for durability across reloads.
//! Every other required `StorageProvider` sub-trait stays `unimplemented!()`
//! — this is one step of a larger implementation, not a working backend.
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
//! on a fire-and-forget async task for crash/reload durability. A real
//! deployment must also *load* this cache from IndexedDB asynchronously
//! before handing the engine its storage — see `WasmStubStorage::hydrate`
//! (wasm32) and `hydrate_from_rows` (the pure, host-testable core it calls).

use cgka_traits::engine::GroupEvent;
use cgka_traits::group::{Group, InvitationAdmission};
use cgka_traits::message::{MessageRecord, MessageState};
use cgka_traits::storage::{
    CommittedMembers, CommittedRoster, CommittedRosterStorage, CommittedRosterWrite,
    GroupStateCheckpointRef, GroupStorage, MessageStorage, RosterRevision, StorageError,
    StorageResult,
};
use cgka_traits::types::{EpochId, GroupId, MemberId, MessageId};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::RwLock;

#[cfg(target_arch = "wasm32")]
mod idb;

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

#[derive(Default)]
pub struct WasmStubStorage {
    groups: RwLock<HashMap<GroupId, Group>>,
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
    /// ordering guarantee the trait requires.
    message_order: RwLock<Vec<MessageId>>,
    messages: RwLock<HashMap<MessageId, MessageRecord>>,
    pending_events: RwLock<Vec<(MessageId, GroupEvent)>>,
    ingress_dedup: RwLock<HashSet<MessageId>>,
    processed_transport_ids: RwLock<HashSet<MessageId>>,
    snapshots: RwLock<HashMap<(GroupId, String), GroupSnapshot>>,
    checkpoints: RwLock<HashMap<(GroupId, String), (GroupStateCheckpointRef, GroupSnapshot)>>,
}

impl WasmStubStorage {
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
        idb_mirror_group(group);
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
        idb_mirror_group(group);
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
        idb_mirror_delete_group(id);
        // "deleting the group deletes [the committed roster]" — trait doc.
        self.committed_rosters.write().unwrap().remove(id);
        idb_mirror_delete_roster(id);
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
                idb_mirror_roster(group_id, &roster);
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
        idb_mirror_message(record);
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
        idb_mirror_delete_message(id);
        Ok(())
    }

    fn update_message_state(&self, id: &MessageId, new_state: MessageState) -> StorageResult<()> {
        let mut messages = self.messages.write().unwrap();
        let record = messages.get_mut(id).ok_or(StorageError::NotFound)?;
        record.state = new_state;
        idb_mirror_message(record);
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
    ) -> StorageResult<Vec<cgka_traits::app_event::PendingAppMessageAuthority>> {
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

#[cfg(target_arch = "wasm32")]
fn idb_mirror_group(group: &Group) {
    if let Ok(bytes) = serde_json::to_vec(group) {
        idb::mirror_put("groups", group.id.as_slice().to_vec(), bytes);
    }
}
#[cfg(not(target_arch = "wasm32"))]
fn idb_mirror_group(_group: &Group) {}

#[cfg(target_arch = "wasm32")]
fn idb_mirror_delete_group(id: &GroupId) {
    idb::mirror_delete("groups", id.as_slice().to_vec());
}
#[cfg(not(target_arch = "wasm32"))]
fn idb_mirror_delete_group(_id: &GroupId) {}

#[cfg(target_arch = "wasm32")]
fn idb_mirror_message(record: &MessageRecord) {
    if let Ok(bytes) = serde_json::to_vec(record) {
        idb::mirror_put("messages", record.id.as_slice().to_vec(), bytes);
    }
}
#[cfg(not(target_arch = "wasm32"))]
fn idb_mirror_message(_record: &MessageRecord) {}

#[cfg(target_arch = "wasm32")]
fn idb_mirror_delete_message(id: &MessageId) {
    idb::mirror_delete("messages", id.as_slice().to_vec());
}
#[cfg(not(target_arch = "wasm32"))]
fn idb_mirror_delete_message(_id: &MessageId) {}

#[cfg(target_arch = "wasm32")]
fn idb_mirror_roster(group_id: &GroupId, roster: &CommittedRoster) {
    if let Ok(bytes) = serde_json::to_vec(&StoredRoster::from(roster)) {
        idb::mirror_put("rosters", group_id.as_slice().to_vec(), bytes);
    }
}
#[cfg(not(target_arch = "wasm32"))]
fn idb_mirror_roster(_group_id: &GroupId, _roster: &CommittedRoster) {}

#[cfg(target_arch = "wasm32")]
fn idb_mirror_delete_roster(group_id: &GroupId) {
    idb::mirror_delete("rosters", group_id.as_slice().to_vec());
}
#[cfg(not(target_arch = "wasm32"))]
fn idb_mirror_delete_roster(_group_id: &GroupId) {}

impl WasmStubStorage {
    /// Pure hydration core: given each store's rows as raw `(key, value)`
    /// IndexedDB bytes, repopulate the in-memory cache. Kept separate from
    /// the actual IndexedDB fetch (`hydrate`, wasm32-only, unverifiable
    /// without a browser) so this — the part most likely to have bugs — runs
    /// under `cargo test` on a normal host.
    ///
    /// Restores `next_roster_revision` to one past the highest persisted
    /// revision, not zero: the trait requires a `(group, revision)` pair
    /// never repeat, including across a reload, so resuming the counter
    /// where it left off is load-bearing, not an optimization.
    #[cfg_attr(not(target_arch = "wasm32"), allow(dead_code))]
    fn hydrate_from_rows(
        &self,
        group_rows: Vec<(Vec<u8>, Vec<u8>)>,
        message_rows: Vec<(Vec<u8>, Vec<u8>)>,
        roster_rows: Vec<(Vec<u8>, Vec<u8>)>,
    ) -> Result<(), serde_json::Error> {
        let mut groups = self.groups.write().unwrap();
        for (_, bytes) in group_rows {
            let group: Group = serde_json::from_slice(&bytes)?;
            groups.insert(group.id.clone(), group);
        }
        drop(groups);

        let mut messages = self.messages.write().unwrap();
        let mut order = self.message_order.write().unwrap();
        for (_, bytes) in message_rows {
            let record: MessageRecord = serde_json::from_slice(&bytes)?;
            if !messages.contains_key(&record.id) {
                order.push(record.id.clone());
            }
            messages.insert(record.id.clone(), record);
        }
        drop(messages);
        drop(order);

        let mut rosters = self.committed_rosters.write().unwrap();
        let mut max_revision = 0u64;
        for (key, bytes) in roster_rows {
            let stored: StoredRoster = serde_json::from_slice(&bytes)?;
            max_revision = max_revision.max(stored.revision);
            let roster: CommittedRoster = stored.into();
            rosters.insert(GroupId::new(key), roster);
        }
        drop(rosters);
        self.next_roster_revision
            .fetch_max(max_revision.saturating_add(1), Ordering::SeqCst);

        Ok(())
    }

    /// Load every persisted group, message and committed-roster row from
    /// IndexedDB into the in-memory cache. Must be called — and awaited —
    /// before this storage is handed to `EngineBuilder`; without it, a fresh
    /// page load starts from an empty cache regardless of what IndexedDB
    /// holds (the gap flagged in this module's earlier version).
    #[cfg(target_arch = "wasm32")]
    pub async fn hydrate(&self) -> Result<(), wasm_bindgen::JsValue> {
        let group_rows = idb::get_all("groups").await?;
        let message_rows = idb::get_all("messages").await?;
        let roster_rows = idb::get_all("rosters").await?;
        self.hydrate_from_rows(group_rows, message_rows, roster_rows)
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
pub struct MarmotStorageHandle(WasmStubStorage);

#[cfg(target_arch = "wasm32")]
#[wasm_bindgen::prelude::wasm_bindgen]
impl MarmotStorageHandle {
    #[wasm_bindgen::prelude::wasm_bindgen(constructor)]
    pub fn new() -> MarmotStorageHandle {
        MarmotStorageHandle(WasmStubStorage::default())
    }

    /// Load whatever this origin's IndexedDB already holds. Call once,
    /// before anything else, on every page load.
    pub async fn hydrate(&self) -> Result<(), wasm_bindgen::JsValue> {
        self.0.hydrate().await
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

        let group_rows = vec![(
            id.as_slice().to_vec(),
            serde_json::to_vec(&group).unwrap(),
        )];
        let message_rows = vec![(
            record.id.as_slice().to_vec(),
            serde_json::to_vec(&record).unwrap(),
        )];
        let roster_rows = vec![(
            id.as_slice().to_vec(),
            serde_json::to_vec(&StoredRoster::from(&roster)).unwrap(),
        )];

        let storage = WasmStubStorage::default();
        storage
            .hydrate_from_rows(group_rows, message_rows, roster_rows)
            .unwrap();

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
}
