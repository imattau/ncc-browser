//! NCC Browser host adapter for the high-level MarmotApp runtime.
//!
//! Account keys remain in NCC's signer. The runtime receives an external
//! signer whose requests are delivered to the host over a duplex channel.

use std::{fmt, future::Future, path::Path, pin::Pin};

use cgka_traits::app_components::{
    EncryptedMediaPolicyV2, GROUP_ENCRYPTED_MEDIA_V2_COMPONENT_ID, NOSTR_ROUTING_COMPONENT_ID,
    NostrRoutingV1, encode_encrypted_media_policy_v2, encode_nostr_routing_v1,
};
use cgka_traits::{GroupId, TransportEndpoint};
use marmot_account::{AccountHome, AccountHomeError};
use marmot_app::{
    AccountIdentityProofRequest, AccountIdentityProofSigner, AppCreateGroupOptions, AppError,
    AppGroupHydrationQuarantineReason, AppInitialGroupImage, ChatListCondition, ChatListFilter,
    ChatListView, ChatListViewQuery, MarmotApp, MarmotAppConfig, MarmotAppEvent, MarmotAppRuntime,
    MediaDownloadResult, MediaUploadAttachmentRequest, MediaUploadRequest, OnboardingAction,
    OnboardingOptions, OnboardingSnapshot, OnboardingStep, RuntimeEventsSubscription,
    TimelineAttachmentType, TimelineMessageQuery, TimelinePage, TimelinePagination,
    UserProfileMetadata,
};
use nostr::prelude::{Event, PublicKey, UnsignedEvent};
use serde::{Deserialize, Serialize};
use tokio::sync::{mpsc, oneshot};
use transport_nostr_peeler::{MarmotNostrSigner, MarmotSignerError, SignerFuture};
use url::Url;

static NEXT_SIGNER_REQUEST_ID: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);

#[cfg(test)]
mod smart_folder_query_tests {
    use super::compile_smart_folder_filter;
    use marmot_app::{ChatListCondition as C, ChatListFilter as F};
    use serde_json::json;

    fn filter(condition: serde_json::Value) -> serde_json::Value {
        json!({"version": 1, "root": {"kind": "group", "all": true, "not": false, "children": [condition]}})
    }

    fn condition(field: &str, mode: &str, not: bool) -> serde_json::Value {
        json!({"kind": "condition", "field": field, "mode": mode, "values": [], "not": not})
    }

    #[test]
    fn compiles_supported_native_conditions_and_negation() {
        assert_eq!(
            compile_smart_folder_filter(&filter(condition("UNREAD", "PRESENT", false))).unwrap(),
            F::All(vec![F::Condition(C::Unread)])
        );
        assert_eq!(
            compile_smart_folder_filter(&filter(condition("MUTED", "NONE", false))).unwrap(),
            F::All(vec![F::Not(Box::new(F::Condition(C::Muted)))])
        );
        assert_eq!(
            compile_smart_folder_filter(&filter(condition("TYPE", "GROUP", true))).unwrap(),
            F::All(vec![F::Not(Box::new(F::Condition(C::Group)))])
        );
    }

    #[test]
    fn accepted_maps_to_pending_and_departure_states() {
        let accepted = F::All(vec![
            F::Not(Box::new(F::Condition(C::PendingInvite))),
            F::Not(Box::new(F::Condition(C::Left))),
            F::Not(Box::new(F::Condition(C::PendingLeave))),
            F::Not(Box::new(F::Condition(C::Disbanding))),
        ]);
        assert_eq!(
            compile_smart_folder_filter(&filter(condition("ACCEPTED", "PRESENT", false))).unwrap(),
            F::All(vec![accepted.clone()])
        );
        assert_eq!(
            compile_smart_folder_filter(&filter(condition("ACCEPTED", "NONE", false))).unwrap(),
            F::All(vec![F::Any(vec![
                F::Condition(C::PendingInvite),
                F::Condition(C::Left),
                F::Condition(C::PendingLeave),
                F::Condition(C::Disbanding)
            ])])
        );
    }

    #[test]
    fn rejects_unsupported_and_malformed_filter_trees() {
        assert!(compile_smart_folder_filter(&filter(
            json!({"kind":"condition","field":"TITLE","mode":"CONTAINS","values":["x"],"not":false})
        ))
        .is_err());
        assert!(compile_smart_folder_filter(&filter(json!({"kind":"condition","field":"PARTICIPANTS","mode":"ANY_OF","values":["a".repeat(64)],"not":false}))).is_err());
        assert!(
            compile_smart_folder_filter(&filter(condition("UNREAD", "DIRECT", false))).is_err()
        );
        assert!(
            compile_smart_folder_filter(&json!({"version":2,"root":{"kind":"group"}})).is_err()
        );
    }
}

fn parse_timeline_attachment_type(value: Option<&str>) -> Result<TimelineAttachmentType, AppError> {
    match value.unwrap_or("any") {
        "any" => Ok(TimelineAttachmentType::Any),
        "image" => Ok(TimelineAttachmentType::Image),
        "video" => Ok(TimelineAttachmentType::Video),
        "audio" => Ok(TimelineAttachmentType::Audio),
        "file" => Ok(TimelineAttachmentType::File),
        "attachment" => Ok(TimelineAttachmentType::Attachment),
        _ => Err(AppError::Storage(
            cgka_traits::storage::StorageError::Backend(
                "unsupported timeline attachment type".to_owned(),
            ),
        )),
    }
}

fn normalize_invite_public_keys(
    account_ref: &str,
    member_ids_hex: &[String],
    initial_admin_ids_hex: &[String],
) -> Result<(Vec<String>, Vec<String>), AppError> {
    fn parse_list(values: &[String], field: &str) -> Result<Vec<String>, AppError> {
        let mut normalized = Vec::with_capacity(values.len());
        for value in values {
            if value.len() != 64 || !value.bytes().all(|byte| byte.is_ascii_hexdigit()) {
                return Err(std::io::Error::new(
                    std::io::ErrorKind::InvalidInput,
                    format!("{field} must contain 64-character hexadecimal public keys"),
                )
                .into());
            }
            let public_key = PublicKey::parse(value)
                .ok()
                .filter(|public_key| public_key.xonly().is_ok())
                .ok_or_else(|| {
                    std::io::Error::new(
                        std::io::ErrorKind::InvalidInput,
                        format!("{field} contains an invalid public key"),
                    )
                })?;
            normalized.push(public_key.to_hex());
        }
        let unique = normalized.iter().collect::<std::collections::HashSet<_>>();
        if unique.len() != normalized.len() {
            return Err(std::io::Error::new(
                std::io::ErrorKind::InvalidInput,
                format!("{field} must not contain duplicate public keys"),
            )
            .into());
        }
        Ok(normalized)
    }

    let members = parse_list(member_ids_hex, "member_ids_hex")?;
    if members.is_empty() {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            "member_ids_hex must contain at least one recipient",
        )
        .into());
    }
    let account_id = account_ref.to_ascii_lowercase();
    if members.iter().any(|member| member == &account_id) {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            "the active account cannot invite itself",
        )
        .into());
    }
    let admins = parse_list(initial_admin_ids_hex, "initial_admin_ids_hex")?;
    if admins.iter().any(|admin| !members.contains(admin)) {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            "initial admins must be selected from the invitation recipients",
        )
        .into());
    }
    Ok((members, admins))
}

fn normalize_member_public_key(value: &str) -> Result<String, AppError> {
    if value.len() != 64 || !value.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            "member_id_hex must be a 64-character hexadecimal public key",
        )
        .into());
    }
    PublicKey::parse(value)
        .ok()
        .filter(|public_key| public_key.xonly().is_ok())
        .map(|public_key| public_key.to_hex())
        .ok_or_else(|| {
            std::io::Error::new(
                std::io::ErrorKind::InvalidInput,
                "member_id_hex is not a valid public key",
            )
            .into()
        })
}

fn normalize_other_member_public_key(value: &str, account_ref: &str) -> Result<String, AppError> {
    let member = normalize_member_public_key(value)?;
    if member == account_ref.to_ascii_lowercase() {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            "member actions cannot target the active account",
        )
        .into());
    }
    Ok(member)
}

fn parse_group_id_hex(value: &str) -> Result<GroupId, AppError> {
    // MarmotApp's GroupId is an opaque byte string. OpenMLS-created group ids
    // are commonly 16 bytes (32 hex characters), while imported/runtime ids may
    // use other lengths. Do not confuse the MLS group id with the 32-byte
    // Nostr transport group id.
    if value.is_empty()
        || value.len() > 2_048
        || value.len() % 2 != 0
        || !value.bytes().all(|byte| byte.is_ascii_hexdigit())
    {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            "group_id_hex must be a non-empty, bounded hexadecimal group id",
        )
        .into());
    }
    Ok(GroupId::new(hex::decode(value)?))
}

fn parse_group_id_hex_page(values: &[String]) -> Result<Vec<GroupId>, AppError> {
    if values.len() > 64 {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            "group_ids_hex must contain at most 64 group ids",
        )
        .into());
    }
    let mut normalized = Vec::with_capacity(values.len());
    let mut ids = Vec::with_capacity(values.len());
    for value in values {
        let id = parse_group_id_hex(value)?;
        let canonical = id.to_string();
        if normalized.contains(&canonical) {
            return Err(std::io::Error::new(
                std::io::ErrorKind::InvalidInput,
                "group_ids_hex must not contain duplicates",
            )
            .into());
        }
        normalized.push(canonical);
        ids.push(id);
    }
    Ok(ids)
}

fn normalize_event_id_hex(value: &str, field: &str) -> Result<String, AppError> {
    if value.len() != 64 || !value.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            format!("{field} must be a 64-character hexadecimal event id"),
        )
        .into());
    }
    Ok(value.to_ascii_lowercase())
}

#[cfg(test)]
mod group_id_validation_tests {
    use super::{normalize_event_id_hex, parse_group_id_hex, parse_group_id_hex_page};

    #[test]
    fn group_ids_accept_opaque_marmot_group_id_lengths() {
        assert!(parse_group_id_hex(&"ab".repeat(16)).is_ok());
        assert!(parse_group_id_hex(&"ab".repeat(32)).is_ok());
        assert!(parse_group_id_hex(&"AB".repeat(32)).is_ok());
        assert!(parse_group_id_hex("").is_err());
        assert!(parse_group_id_hex("abc").is_err());
        assert!(parse_group_id_hex(&"g".repeat(32)).is_err());
        assert!(parse_group_id_hex(&"ab".repeat(1_025)).is_err());
    }

    #[test]
    fn event_ids_require_exactly_32_hex_bytes_and_are_normalized() {
        assert_eq!(
            normalize_event_id_hex(&"AB".repeat(32), "event_id_hex").unwrap(),
            "ab".repeat(32)
        );
        assert!(normalize_event_id_hex("", "event_id_hex").is_err());
        assert!(normalize_event_id_hex(&"ab".repeat(31), "event_id_hex").is_err());
        assert!(normalize_event_id_hex(&"g".repeat(32), "event_id_hex").is_err());
    }

    #[test]
    fn group_id_pages_are_bounded_validated_and_duplicate_free() {
        let id = "ab".repeat(32);
        assert_eq!(parse_group_id_hex_page(&[id.clone()]).unwrap().len(), 1);
        assert!(parse_group_id_hex_page(&[id.clone(), id]).is_err());
        assert!(parse_group_id_hex_page(&["short".into()]).is_err());
        assert!(parse_group_id_hex_page(&vec!["ab".repeat(32); 65]).is_err());
    }
}

#[cfg(test)]
mod invite_input_tests {
    use super::{
        normalize_invite_public_keys, normalize_member_public_key,
        normalize_other_member_public_key,
    };
    use nostr::prelude::Keys;

    fn key() -> String {
        Keys::generate().public_key().to_hex()
    }

    #[test]
    fn normalizes_valid_recipients_and_initial_admins() {
        let account = key();
        let recipient = key();
        let member = recipient.to_ascii_uppercase();
        let (members, admins) =
            normalize_invite_public_keys(&account, &[member], &[recipient.clone()]).unwrap();
        assert_eq!(members, vec![recipient.clone()]);
        assert_eq!(admins, vec![recipient]);
    }

    #[test]
    fn rejects_self_invites_and_duplicate_recipients() {
        let account = key();
        assert!(normalize_invite_public_keys(&account, &[account.clone()], &[]).is_err());
        let recipient = key();
        assert!(
            normalize_invite_public_keys(&account, &[recipient.clone(), recipient], &[]).is_err()
        );
    }

    #[test]
    fn rejects_invalid_public_keys() {
        assert!(normalize_invite_public_keys(&key(), &["g".repeat(64)], &[]).is_err());
        assert!(normalize_invite_public_keys(&key(), &["short".into()], &[]).is_err());
        assert!(normalize_invite_public_keys(&key(), &["00".repeat(32)], &[]).is_err());
    }

    #[test]
    fn rejects_duplicate_or_unselected_initial_admins() {
        let account = key();
        let first = key();
        let second = key();
        assert!(normalize_invite_public_keys(&account, &[first.clone()], &[second]).is_err());
        assert!(
            normalize_invite_public_keys(&account, &[first.clone()], &[first.clone(), first])
                .is_err()
        );
    }

    #[test]
    fn rejects_an_empty_recipient_list() {
        assert!(normalize_invite_public_keys(&key(), &[], &[]).is_err());
    }

    #[test]
    fn member_mutation_keys_are_normalized_and_validated() {
        let member = key();
        assert_eq!(normalize_member_public_key(&member).unwrap(), member);
        assert_eq!(
            normalize_member_public_key(&member.to_ascii_uppercase()).unwrap(),
            member
        );
        assert!(normalize_member_public_key("short").is_err());
        assert!(normalize_member_public_key(&"g".repeat(64)).is_err());
        assert!(normalize_member_public_key(&"00".repeat(32)).is_err());
    }

    #[test]
    fn member_mutations_cannot_target_the_active_account() {
        let account = key();
        assert!(normalize_other_member_public_key(&account, &account).is_err());
        assert!(
            normalize_other_member_public_key(&account.to_ascii_uppercase(), &account).is_err()
        );
        let other = key();
        assert_eq!(
            normalize_other_member_public_key(&other, &account).unwrap(),
            other
        );
    }
}

fn compile_smart_folder_node(
    node: &serde_json::Value,
    depth: usize,
    count: &mut usize,
) -> Result<ChatListFilter, AppError> {
    if depth > 4 || *count >= 64 {
        return Err(AppError::Storage(
            cgka_traits::storage::StorageError::Backend(
                "smart-folder filter exceeds limits".into(),
            ),
        ));
    }
    *count += 1;
    let invalid = || {
        AppError::Storage(cgka_traits::storage::StorageError::Backend(
            "invalid or unsupported smart-folder filter".into(),
        ))
    };
    let negated = node
        .get("not")
        .and_then(serde_json::Value::as_bool)
        .ok_or_else(invalid)?;
    let filter = match node.get("kind").and_then(serde_json::Value::as_str) {
        Some("group") => {
            let all = node
                .get("all")
                .and_then(serde_json::Value::as_bool)
                .ok_or_else(invalid)?;
            let children = node
                .get("children")
                .and_then(serde_json::Value::as_array)
                .ok_or_else(invalid)?;
            if children.is_empty() || children.len() > 64 {
                return Err(invalid());
            }
            let compiled = children
                .iter()
                .map(|child| compile_smart_folder_node(child, depth + 1, count))
                .collect::<Result<Vec<_>, _>>()?;
            if all {
                ChatListFilter::All(compiled)
            } else {
                ChatListFilter::Any(compiled)
            }
        }
        Some("condition") => {
            let field = node
                .get("field")
                .and_then(serde_json::Value::as_str)
                .ok_or_else(invalid)?;
            let mode = node
                .get("mode")
                .and_then(serde_json::Value::as_str)
                .ok_or_else(invalid)?;
            let values = node
                .get("values")
                .and_then(serde_json::Value::as_array)
                .ok_or_else(invalid)?;
            if values.len() > 64 {
                return Err(invalid());
            }
            let condition = match field {
                "UNREAD" if matches!(mode, "PRESENT" | "NONE") => ChatListCondition::Unread,
                "MENTIONS" if matches!(mode, "PRESENT" | "NONE") => ChatListCondition::Mention,
                "DRAFT" if matches!(mode, "PRESENT" | "NONE") => ChatListCondition::HasDraft,
                "PENDING_SEND" if matches!(mode, "PRESENT" | "NONE") => {
                    ChatListCondition::PendingSend
                }
                "MUTED" if matches!(mode, "PRESENT" | "NONE") => ChatListCondition::Muted,
                "ARCHIVED" if matches!(mode, "PRESENT" | "NONE") => ChatListCondition::Archived,
                "PINNED" if matches!(mode, "PRESENT" | "NONE") => ChatListCondition::Pinned,
                "TYPE" if mode == "DIRECT" => ChatListCondition::Direct,
                "TYPE" if mode == "GROUP" => ChatListCondition::Group,
                "ACCEPTED" => {
                    let accepted = if mode == "NONE" {
                        ChatListFilter::Any(vec![
                            ChatListFilter::Condition(ChatListCondition::PendingInvite),
                            ChatListFilter::Condition(ChatListCondition::Left),
                            ChatListFilter::Condition(ChatListCondition::PendingLeave),
                            ChatListFilter::Condition(ChatListCondition::Disbanding),
                        ])
                    } else if mode == "PRESENT" {
                        ChatListFilter::All(vec![
                            ChatListFilter::Not(Box::new(ChatListFilter::Condition(
                                ChatListCondition::PendingInvite,
                            ))),
                            ChatListFilter::Not(Box::new(ChatListFilter::Condition(
                                ChatListCondition::Left,
                            ))),
                            ChatListFilter::Not(Box::new(ChatListFilter::Condition(
                                ChatListCondition::PendingLeave,
                            ))),
                            ChatListFilter::Not(Box::new(ChatListFilter::Condition(
                                ChatListCondition::Disbanding,
                            ))),
                        ])
                    } else {
                        return Err(invalid());
                    };
                    if !values.is_empty() {
                        return Err(invalid());
                    }
                    return Ok(if negated {
                        ChatListFilter::Not(Box::new(accepted))
                    } else {
                        accepted
                    });
                }
                "TITLE" | "PARTICIPANTS" => {
                    return Err(AppError::Storage(
                        cgka_traits::storage::StorageError::Backend(
                            "smart-folder filter requires loaded sidebar data".into(),
                        ),
                    ));
                }
                _ => return Err(invalid()),
            };
            if !values.is_empty()
                || !matches!(mode, "PRESENT" | "NONE" | "DIRECT" | "GROUP")
                || (field != "TYPE" && matches!(mode, "DIRECT" | "GROUP"))
                || (field == "TYPE" && matches!(mode, "PRESENT" | "NONE"))
            {
                return Err(invalid());
            }
            if mode == "NONE" {
                ChatListFilter::Not(Box::new(ChatListFilter::Condition(condition)))
            } else {
                ChatListFilter::Condition(condition)
            }
        }
        _ => return Err(invalid()),
    };
    Ok(if negated {
        ChatListFilter::Not(Box::new(filter))
    } else {
        filter
    })
}

fn compile_smart_folder_filter(value: &serde_json::Value) -> Result<ChatListFilter, AppError> {
    if value.get("version").and_then(serde_json::Value::as_u64) != Some(1)
        || value
            .get("root")
            .and_then(|root| root.get("kind"))
            .and_then(serde_json::Value::as_str)
            != Some("group")
    {
        return Err(AppError::Storage(
            cgka_traits::storage::StorageError::Backend(
                "invalid smart-folder filter version or root".into(),
            ),
        ));
    }
    compile_smart_folder_node(&value["root"], 0, &mut 0)
}

fn group_routing_component_data(
    nostr_group_id_hex: &str,
    relays: Vec<String>,
) -> Result<Vec<u8>, AppError> {
    let transport_id: [u8; 32] = hex::decode(nostr_group_id_hex)
        .map_err(|error| AppError::InvalidNostrRouting(error.to_string()))?
        .try_into()
        .map_err(|_| {
            AppError::InvalidNostrRouting("the current group transport id must be 32 bytes".into())
        })?;
    let routing =
        NostrRoutingV1::new(transport_id, relays).map_err(AppError::InvalidNostrRouting)?;
    encode_nostr_routing_v1(&routing).map_err(AppError::InvalidNostrRouting)
}

fn group_encrypted_media_component_data(servers: Vec<String>) -> Result<Vec<u8>, AppError> {
    for server in &servers {
        let url = Url::parse(server.trim())
            .map_err(|error| AppError::InvalidEncryptedMedia(error.to_string()))?;
        if url.scheme() != "https" {
            return Err(AppError::InvalidEncryptedMedia(
                "encrypted media Blossom endpoints must use HTTPS".into(),
            ));
        }
    }
    let policy = EncryptedMediaPolicyV2::blossom_default(servers)
        .map_err(AppError::InvalidEncryptedMedia)?;
    encode_encrypted_media_policy_v2(&policy).map_err(AppError::InvalidEncryptedMedia)
}

pub type HostFuture<T> = Pin<Box<dyn Future<Output = Result<T, String>> + Send>>;

/// Operations that MarmotApp needs from NCC's NIP-07 signer.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(tag = "operation", rename_all = "snake_case")]
pub enum SignerOperation {
    SignEvent { unsigned_event: String },
    Nip04Encrypt { peer: String, plaintext: String },
    Nip04Decrypt { peer: String, ciphertext: String },
    Nip44Encrypt { peer: String, plaintext: String },
    Nip44Decrypt { peer: String, ciphertext: String },
}

/// Duplex host callback. The NCC process forwards requests to its existing
/// NIP-07 service and sends the result back by request id.
pub struct SignerRequest {
    pub id: u64,
    pub account_id: String,
    pub operation: SignerOperation,
    response: oneshot::Sender<Result<String, String>>,
}

impl fmt::Debug for SignerRequest {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("SignerRequest")
            .field("id", &self.id)
            .field("account_id", &self.account_id)
            .field("operation", &self.operation)
            .finish_non_exhaustive()
    }
}

impl SignerRequest {
    pub fn respond(self, result: Result<String, String>) {
        let _ = self.response.send(result);
    }

    pub fn into_parts(
        self,
    ) -> (
        u64,
        String,
        SignerOperation,
        oneshot::Sender<Result<String, String>>,
    ) {
        (self.id, self.account_id, self.operation, self.response)
    }
}

struct HostSigner {
    account_id: String,
    public_key: PublicKey,
    requests: mpsc::UnboundedSender<SignerRequest>,
}

impl fmt::Debug for HostSigner {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("HostSigner")
            .field("account_id", &self.account_id)
            .finish_non_exhaustive()
    }
}

impl HostSigner {
    async fn request(&self, operation: SignerOperation) -> Result<String, MarmotSignerError> {
        let id = NEXT_SIGNER_REQUEST_ID.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let (response, receiver) = oneshot::channel();
        self.requests
            .send(SignerRequest {
                id,
                account_id: self.account_id.clone(),
                operation,
                response,
            })
            .map_err(|_| MarmotSignerError::new("NCC signer host is unavailable"))?;
        receiver
            .await
            .map_err(|_| MarmotSignerError::new("NCC signer request was cancelled"))?
            .map_err(MarmotSignerError::new)
    }

    fn request_proof(&self, request: &AccountIdentityProofRequest) -> Result<[u8; 64], String> {
        let event = request.proof_event()?;
        let receiver = self
            .request_sender(
                SignerOperation::SignEvent {
                    unsigned_event: event.as_json(),
                },
                request.account_identity.as_slice(),
            )
            .map_err(|error| error.to_string())?;
        let signed = wait_for_host_response(receiver).map_err(|error| error.to_string())?;
        let event = Event::from_json(signed).map_err(|error| error.to_string())?;
        request.signature_from_signed_event(event)
    }

    fn request_sender(
        &self,
        operation: SignerOperation,
        account_identity: &[u8],
    ) -> Result<oneshot::Receiver<Result<String, String>>, MarmotSignerError> {
        if account_identity != self.public_key.to_bytes().as_slice() {
            return Err(MarmotSignerError::new(
                "Marmot account changed during signing",
            ));
        }
        let id = NEXT_SIGNER_REQUEST_ID.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let (response, receiver) = oneshot::channel();
        self.requests
            .send(SignerRequest {
                id,
                account_id: self.account_id.clone(),
                operation,
                response,
            })
            .map_err(|_| MarmotSignerError::new("NCC signer host is unavailable"))?;
        Ok(receiver)
    }
}

fn wait_for_host_response(
    receiver: oneshot::Receiver<Result<String, String>>,
) -> Result<String, MarmotSignerError> {
    let result = if let Ok(handle) = tokio::runtime::Handle::try_current() {
        tokio::task::block_in_place(|| handle.block_on(receiver))
    } else {
        receiver.blocking_recv()
    };
    result
        .map_err(|_| MarmotSignerError::new("NCC signer request was cancelled"))?
        .map_err(MarmotSignerError::new)
}

impl MarmotNostrSigner for HostSigner {
    fn get_public_key(&self) -> SignerFuture<'_, Result<PublicKey, MarmotSignerError>> {
        Box::pin(async { Ok(self.public_key) })
    }

    fn sign_event(
        &self,
        unsigned: UnsignedEvent,
    ) -> SignerFuture<'_, Result<Event, MarmotSignerError>> {
        Box::pin(async move {
            let expected_id = unsigned.id;
            let expected_key = unsigned.pubkey;
            let signed = self
                .request(SignerOperation::SignEvent {
                    unsigned_event: unsigned.as_json(),
                })
                .await?;
            let event = Event::from_json(signed)
                .map_err(|error| MarmotSignerError::new(error.to_string()))?;
            if event.pubkey != expected_key || expected_id.is_some_and(|id| event.id != id) {
                return Err(MarmotSignerError::new(
                    "NCC signer returned a different event",
                ));
            }
            Ok(event)
        })
    }

    fn nip04_encrypt<'a>(
        &'a self,
        public_key: &'a PublicKey,
        content: &'a str,
    ) -> SignerFuture<'a, Result<String, MarmotSignerError>> {
        Box::pin(async move {
            self.request(SignerOperation::Nip04Encrypt {
                peer: public_key.to_hex(),
                plaintext: content.to_owned(),
            })
            .await
        })
    }

    fn nip04_decrypt<'a>(
        &'a self,
        public_key: &'a PublicKey,
        payload: &'a str,
    ) -> SignerFuture<'a, Result<String, MarmotSignerError>> {
        Box::pin(async move {
            self.request(SignerOperation::Nip04Decrypt {
                peer: public_key.to_hex(),
                ciphertext: payload.to_owned(),
            })
            .await
        })
    }

    fn nip44_encrypt<'a>(
        &'a self,
        public_key: &'a PublicKey,
        content: &'a str,
    ) -> SignerFuture<'a, Result<String, MarmotSignerError>> {
        Box::pin(async move {
            self.request(SignerOperation::Nip44Encrypt {
                peer: public_key.to_hex(),
                plaintext: content.to_owned(),
            })
            .await
        })
    }

    fn nip44_decrypt<'a>(
        &'a self,
        public_key: &'a PublicKey,
        payload: &'a str,
    ) -> SignerFuture<'a, Result<String, MarmotSignerError>> {
        Box::pin(async move {
            self.request(SignerOperation::Nip44Decrypt {
                peer: public_key.to_hex(),
                ciphertext: payload.to_owned(),
            })
            .await
        })
    }
}

impl AccountIdentityProofSigner for HostSigner {
    fn sign_account_identity_proof(
        &self,
        request: &AccountIdentityProofRequest,
    ) -> Result<[u8; 64], String> {
        self.request_proof(request)
    }
}

pub struct MarmotHost {
    _app: MarmotApp,
    runtime: MarmotAppRuntime,
    runtime_events: tokio::sync::Mutex<RuntimeEventsSubscription>,
    signer_requests: tokio::sync::Mutex<mpsc::UnboundedReceiver<SignerRequest>>,
    onboarding_mutations: tokio::sync::Mutex<()>,
    _signer_request_tx: mpsc::UnboundedSender<SignerRequest>,
}

fn invite_deliveries_json(deliveries: Vec<marmot_app::InviteDelivery>) -> serde_json::Value {
    serde_json::Value::Array(
        deliveries
            .into_iter()
            .map(|delivery| {
                serde_json::json!({
                    "group_id_hex": delivery.group_id_hex,
                    "recipient_hex": delivery.recipient_hex,
                    "invite_id_hex": delivery.invite_id_hex,
                    "state": delivery.state,
                    "device_count": delivery.device_count,
                    "accepted_device_count": delivery.accepted_device_count,
                    "devices": delivery.devices.into_iter().map(|device| serde_json::json!({
                        "delivery_id_hex": device.delivery_id_hex,
                        "state": device.state,
                        "created_at": device.created_at,
                        "deliver_until": device.deliver_until,
                        "attempt_count": device.attempt_count,
                        "last_attempt_at": device.last_attempt_at,
                        "accepted_at": device.accepted_at,
                        "relays": device.relays
                    })).collect::<Vec<_>>()
                })
            })
            .collect(),
    )
}

#[cfg(test)]
mod invite_delivery_json_tests {
    use super::invite_deliveries_json;

    #[test]
    fn projects_all_device_ids_and_states() {
        let value = invite_deliveries_json(vec![marmot_app::InviteDelivery {
            group_id_hex: "group".into(),
            recipient_hex: "recipient".into(),
            invite_id_hex: None,
            state: marmot_app::WelcomeDeliveryState::Waiting,
            device_count: 1,
            accepted_device_count: 0,
            devices: vec![marmot_app::InviteDeviceDelivery {
                delivery_id_hex: "welcome".into(),
                state: marmot_app::WelcomeDeliveryState::Waiting,
                created_at: 10,
                deliver_until: Some(20),
                attempt_count: 2,
                last_attempt_at: Some(15),
                accepted_at: None,
                relays: Default::default(),
            }],
        }]);
        assert_eq!(value[0]["devices"][0]["delivery_id_hex"], "welcome");
        assert_eq!(
            value[0]["devices"][0]["state"],
            serde_json::json!("waiting")
        );
        assert_eq!(value[0]["group_id_hex"], "group");
    }
}

impl MarmotHost {
    pub fn open(root: impl AsRef<Path>, relays: Vec<String>) -> Result<Self, AppError> {
        let account_home = AccountHome::open(root.as_ref());
        let config = marmot_app_config(&relays);
        let app = MarmotApp::try_with_relays_and_account_home_and_config(
            root,
            relays,
            account_home,
            config,
        )?;
        let runtime = app.runtime();
        let runtime_events = runtime.subscribe_events();
        let (signer_request_tx, signer_requests) = mpsc::unbounded_channel();
        Ok(Self {
            _app: app,
            runtime,
            runtime_events: tokio::sync::Mutex::new(runtime_events),
            signer_requests: tokio::sync::Mutex::new(signer_requests),
            onboarding_mutations: tokio::sync::Mutex::new(()),
            _signer_request_tx: signer_request_tx,
        })
    }

    pub async fn start(&self) -> Result<(), AppError> {
        self.runtime.start().await
    }

    pub async fn shutdown(&self) {
        let _ = self.runtime.shutdown_and_close().await;
    }

    pub async fn wait_for_update(&self) -> serde_json::Value {
        let mut events = self.runtime_events.lock().await;
        match tokio::time::timeout(std::time::Duration::from_secs(10), events.recv()).await {
            Ok(Some(event)) => {
                let (event_type, account_id_hex) = match &event {
                    MarmotAppEvent::GroupJoined { account_id_hex, .. } => {
                        ("group_joined", Some(account_id_hex.as_str()))
                    }
                    MarmotAppEvent::GroupStateUpdated { account_id_hex, .. } => {
                        ("group_state_updated", Some(account_id_hex.as_str()))
                    }
                    MarmotAppEvent::MessageReceived(update) => {
                        ("message_received", Some(update.account_id_hex.as_str()))
                    }
                    MarmotAppEvent::ProjectionUpdated(update) => {
                        ("projection_updated", Some(update.account_id_hex.as_str()))
                    }
                    MarmotAppEvent::GroupEvent(update) => {
                        ("group_event", Some(update.account_id_hex.as_str()))
                    }
                    MarmotAppEvent::AccountError(update) => {
                        ("account_error", Some(update.account_id_hex.as_str()))
                    }
                    MarmotAppEvent::WelcomeDeliveryPending { account_id_hex, .. } => {
                        ("welcome_delivery_pending", Some(account_id_hex.as_str()))
                    }
                    MarmotAppEvent::InviteDeliveryChanged { account_id_hex, .. } => {
                        ("invite_delivery_changed", Some(account_id_hex.as_str()))
                    }
                    _ => ("other", None),
                };
                serde_json::json!({
                    "updated": true,
                    "event_type": event_type,
                    "account_id_hex": account_id_hex
                })
            }
            _ => serde_json::json!({ "updated": false }),
        }
    }

    pub fn list_accounts(&self) -> Result<Vec<marmot_app::ManagedAccount>, AppError> {
        self.runtime.accounts().managed_accounts()
    }

    pub async fn attach_external_signer(&self, public_key: &str) -> Result<String, AppError> {
        let account_id = AccountHome::account_id_for_public_key(public_key)?;
        let parsed_key = PublicKey::parse(public_key)
            .map_err(|_| AppError::from(AccountHomeError::InvalidPublicKey))?;
        self.runtime
            .register_external_signer(&account_id, self.signer_for(account_id.clone(), parsed_key))
            .await?;
        self.runtime.reconcile_accounts().await?;
        Ok(account_id)
    }

    pub async fn linked_devices(
        &self,
        account_ref: &str,
    ) -> Result<Vec<marmot_app::LinkedDevice>, AppError> {
        self.runtime.linked_devices(account_ref).await
    }

    pub async fn device_link_snapshot(
        &self,
        account_ref: &str,
    ) -> Result<serde_json::Value, AppError> {
        let snapshot = self.runtime.device_link_snapshot(account_ref).await?;
        Ok(device_link_snapshot_json(snapshot))
    }

    pub async fn start_device_link(
        &self,
        account_ref: &str,
    ) -> Result<serde_json::Value, AppError> {
        let snapshot = self.runtime.start_device_link(account_ref).await?;
        Ok(device_link_snapshot_json(snapshot))
    }

    pub async fn confirm_device_link_match(
        &self,
        account_ref: &str,
    ) -> Result<serde_json::Value, AppError> {
        let snapshot = self.runtime.confirm_device_link_match(account_ref).await?;
        Ok(device_link_snapshot_json(snapshot))
    }

    pub async fn cancel_device_link(
        &self,
        account_ref: &str,
    ) -> Result<serde_json::Value, AppError> {
        let snapshot = self.runtime.cancel_device_link(account_ref).await?;
        Ok(device_link_snapshot_json(snapshot))
    }

    pub async fn link_device(
        &self,
        account_ref: &str,
        prompt_id: &str,
        label: String,
        add_to_all_chats: bool,
        bring_history: bool,
    ) -> Result<serde_json::Value, AppError> {
        let choices = marmot_app::DeviceLinkChoices {
            label,
            add_to_all_chats,
            bring_history,
        };
        let snapshot = self
            .runtime
            .link_device(account_ref, prompt_id, choices)
            .await?;
        Ok(device_link_snapshot_json(snapshot))
    }

    pub async fn decline_device_link(
        &self,
        account_ref: &str,
        prompt_id: &str,
    ) -> Result<serde_json::Value, AppError> {
        let snapshot = self
            .runtime
            .decline_device_link(account_ref, prompt_id)
            .await?;
        Ok(device_link_snapshot_json(snapshot))
    }

    pub async fn rename_linked_device(
        &self,
        account_ref: &str,
        slot_id_hex: String,
        label: String,
    ) -> Result<(), AppError> {
        self.runtime
            .rename_linked_device(account_ref, slot_id_hex, label)
            .await
    }

    pub async fn update_linked_device_settings(
        &self,
        account_ref: &str,
        slot_id_hex: String,
        add_to_all_chats: Option<bool>,
        bring_history: Option<bool>,
        keep_while_inactive: Option<bool>,
    ) -> Result<(), AppError> {
        self.runtime
            .update_linked_device_settings(
                account_ref,
                slot_id_hex,
                add_to_all_chats,
                bring_history,
                keep_while_inactive,
            )
            .await
    }

    pub async fn remove_linked_device(
        &self,
        account_ref: &str,
        slot_id_hex: String,
    ) -> Result<(), AppError> {
        self.runtime
            .remove_linked_device(account_ref, slot_id_hex)
            .await
    }

    /// A small account-scoped view backed entirely by MarmotApp projections.
    /// This lets the sidebar verify the native runtime's groups and invites
    /// without reading or migrating the compatibility WASM store.
    pub async fn account_overview(&self, account_ref: &str) -> Result<serde_json::Value, AppError> {
        let chats = self.runtime.presented_chat_list(account_ref, true).await?;
        let devices = self.runtime.linked_devices(account_ref).await?;
        Ok(serde_json::json!({
            "available": true,
            // AccountHome keys accounts by the public Nostr identity. The
            // account identity proof binds this key to Marmot's stable self ID.
            "marmot_identity_hex": account_ref,
            "chat_count": chats.rows.len(),
            "group_ids": chats.rows.iter().map(|row| row.row.group_id_hex.clone()).collect::<Vec<_>>(),
            // Keep the sidebar's stable chat summary explicit. In addition to
            // the row, include the selected preview needed by local smart
            // folders (draft and pending-send) without fetching timelines or
            // group rosters for every conversation.
            "chats": chats.rows.into_iter().map(|chat| {
                let preview = match &chat.preview {
                    marmot_app::SelectedChatPreview::Draft(draft) => serde_json::json!({
                        "kind": "draft",
                        "text": draft.text,
                        "attachment_count": draft.attachment_count,
                        "attachment_kind": draft.attachment_kind,
                    }),
                    marmot_app::SelectedChatPreview::Message => serde_json::json!({"kind": "message"}),
                    marmot_app::SelectedChatPreview::Invitation => serde_json::json!({"kind": "invitation"}),
                    marmot_app::SelectedChatPreview::Empty => serde_json::json!({"kind": "empty"}),
                };
                let row = &chat.row;
                serde_json::json!({
                    "row": row,
                    "presentation": chat.presentation,
                    "preview": preview,
                    "actions": chat.actions,
                    "derived": {
                        "unread": row.has_unread || row.manually_marked_unread || row.unread_count > 0,
                        "mentions": row.has_unread_mention || row.unread_mention_count > 0,
                        "pending_send": row.last_message.as_ref().is_some_and(|message| {
                            !message.deleted && matches!(message.delivery_state, marmot_app::ChatListMessageDeliveryState::Pending)
                        }),
                        "has_draft": matches!(chat.preview, marmot_app::SelectedChatPreview::Draft(_)),
                    }
                })
            }).collect::<Vec<_>>(),
            "devices": devices.into_iter().map(|device| serde_json::json!({
                "slot_id_hex": device.slot_id_hex,
                "is_this_device": device.is_this_device,
                "label": device.label,
                "client": device.client,
                "platform": device.platform,
                "linked_at": device.linked_at,
                "linked_by_slot_id_hex": device.linked_by_slot_id_hex,
                "status": format!("{:?}", device.status),
                "add_to_all_chats": device.add_to_all_chats,
                "bring_history": device.bring_history,
                "keep_while_inactive": device.keep_while_inactive,
                "last_active_at": device.last_active_at,
                "inactive": device.inactive,
                "removal_pending": device.removal_pending
            })).collect::<Vec<_>>()
        }))
    }

    pub async fn check_account_relays(
        &self,
        account_ref: &str,
    ) -> Result<serde_json::Value, AppError> {
        let health = self.runtime.check_account_relays(account_ref).await?;
        Ok(serde_json::json!({
            "inbox_list": format!("{:?}", health.inbox_list),
            "falls_back_to_defaults": health.falls_back_to_defaults,
            "highest_severity": health.highest_severity.map(|value| format!("{value:?}")),
            "rows": health.rows.into_iter().map(|row| serde_json::json!({
                "url": row.url,
                "roles": row.roles.into_iter().map(|value| format!("{value:?}")).collect::<Vec<_>>(),
                "state": format!("{:?}", row.state),
                "fault": row.fault.map(|value| format!("{value:?}")),
                "liveness": format!("{:?}", row.liveness),
                "checked_at_unix": row.checked_at_unix,
                "checking": row.checking
            })).collect::<Vec<_>>(),
            "warnings": health.warnings.into_iter().map(|warning| serde_json::json!({
                "kind": format!("{:?}", warning.kind),
                "severity": format!("{:?}", warning.severity),
                "relays": warning.relays,
                "actions": warning.actions.into_iter().map(|action| format!("{action:?}")).collect::<Vec<_>>()
            })).collect::<Vec<_>>()
        }))
    }

    pub async fn reconnect_account_relay(
        &self,
        account_ref: &str,
        url: &str,
    ) -> Result<serde_json::Value, AppError> {
        let relay = self.runtime.reconnect_relay(account_ref, url).await?;
        Ok(serde_json::json!({
            "url": relay.url,
            "status": format!("{:?}", relay.status),
            "last_attempt_unix": relay.last_attempt_unix,
            "last_error": relay.last_error
        }))
    }

    pub async fn timeline_messages(
        &self,
        account_ref: &str,
        group_id_hex: &str,
        limit: usize,
        before: Option<u64>,
        before_message_id: Option<String>,
        attachment_type: Option<&str>,
    ) -> Result<TimelinePage, AppError> {
        let group_id_hex = parse_group_id_hex(group_id_hex)?.to_string();
        let before_message_id = before_message_id
            .map(|message_id| normalize_event_id_hex(&message_id, "before_message_id"))
            .transpose()?;
        let attachment_type = parse_timeline_attachment_type(attachment_type)?;
        let query = TimelineMessageQuery {
            group_id_hex: Some(group_id_hex),
            attachment_type,
            pagination: TimelinePagination {
                before,
                before_message_id,
                limit: Some(limit.clamp(1, 200)),
                ..TimelinePagination::default()
            },
            ..TimelineMessageQuery::default()
        };
        self.runtime
            .timeline_messages_with_query(account_ref, query)
    }

    pub async fn group_details(
        &self,
        account_ref: &str,
        group_id_hex: &str,
    ) -> Result<serde_json::Value, AppError> {
        let group_id = parse_group_id_hex(group_id_hex)?;
        let snapshot = self
            .runtime
            .group_conversation_snapshot(account_ref, &group_id)
            .await?;
        let roster = self.runtime.group_roster(account_ref, &group_id).await?;
        let self_is_admin = roster
            .members
            .iter()
            .any(|member| member.is_self && member.is_admin);
        let members = roster
            .members
            .into_iter()
            .map(|member| {
                serde_json::json!({
                    "member_id_hex": member.member_id_hex,
                    "local": member.local,
                    "device_count": member.device_count,
                    "is_admin": member.is_admin,
                    "is_self": member.is_self,
                    "display_name": member.display_name
                })
            })
            .collect::<Vec<_>>();
        Ok(serde_json::json!({
            "group_id_hex": snapshot.group.group_id_hex,
            "name": snapshot.group.profile.name,
            "description": snapshot.group.profile.description,
            "image_present": snapshot.group.image.present,
            "image_hash_hex": snapshot.group.image.image_hash_hex,
            "image_media_type": snapshot.group.image.media_type,
            "relays": snapshot.group.nostr_routing.relays,
            "retention_seconds": snapshot.group.message_retention.disappearing_message_secs,
            "media_enabled": snapshot.group.encrypted_media.required,
            "media_locator_kinds": snapshot.group.encrypted_media.allowed_locator_kinds,
            "self_is_admin": self_is_admin,
            "epoch": roster.epoch,
            "member_count": roster.member_count,
            "members": members
        }))
    }

    pub async fn quarantined_groups(
        &self,
        account_ref: &str,
    ) -> Result<Vec<serde_json::Value>, AppError> {
        let rows = self.runtime.quarantined_groups(account_ref).await?;
        Ok(rows
            .into_iter()
            .map(|row| {
                let reason = match row.reason {
                    AppGroupHydrationQuarantineReason::OpenMlsLoadFailed => "openmls_load_failed",
                    AppGroupHydrationQuarantineReason::OpenMlsGroupMissing => {
                        "openmls_group_missing"
                    }
                    AppGroupHydrationQuarantineReason::MemberValidationFailed => {
                        "member_validation_failed"
                    }
                    AppGroupHydrationQuarantineReason::GroupRecordLoadFailed => {
                        "group_record_load_failed"
                    }
                    AppGroupHydrationQuarantineReason::PendingCommitRecoveryFailed => {
                        "pending_commit_recovery_failed"
                    }
                    AppGroupHydrationQuarantineReason::RewindRestoreFailed => {
                        "rewind_restore_failed"
                    }
                };
                serde_json::json!({ "group_id_hex": row.group_id_hex, "reason": reason })
            })
            .collect())
    }

    pub async fn retry_group_hydration(
        &self,
        account_ref: &str,
        group_id_hex: &str,
    ) -> Result<bool, AppError> {
        let group_id = parse_group_id_hex(group_id_hex)?;
        self.runtime
            .retry_hydrate_quarantined_group(account_ref, &group_id)
            .await
    }

    /// Read identifier-only member rosters for a bounded batch of chats.
    /// Used by participant smart folders without fetching profile-enriched
    /// group details for every chat.
    pub async fn group_member_ids_page(
        &self,
        account_ref: &str,
        group_ids_hex: &[String],
    ) -> Result<Vec<marmot_app::AppGroupMemberIds>, AppError> {
        let ids = parse_group_id_hex_page(group_ids_hex)?;
        self.runtime.group_member_ids_page(account_ref, &ids).await
    }

    pub async fn smart_folder_chat_ids(
        &self,
        account_ref: &str,
        filter: &serde_json::Value,
    ) -> Result<Vec<String>, AppError> {
        let filter = compile_smart_folder_filter(filter)?;
        let mut ids = self
            .runtime
            .chat_list_ids(
                account_ref,
                ChatListViewQuery {
                    view: ChatListView::Chats,
                    filter: Some(filter.clone()),
                },
            )
            .await?;
        ids.extend(
            self.runtime
                .chat_list_ids(
                    account_ref,
                    ChatListViewQuery {
                        view: ChatListView::Archived,
                        filter: Some(filter),
                    },
                )
                .await?,
        );
        Ok(ids)
    }

    pub async fn update_group_relays(
        &self,
        account_ref: &str,
        group_id_hex: &str,
        relays: Vec<String>,
    ) -> Result<marmot_app::SendSummary, AppError> {
        let group_id = parse_group_id_hex(group_id_hex)?;
        let roster = self.runtime.group_roster(account_ref, &group_id).await?;
        if !roster
            .members
            .iter()
            .any(|member| member.is_self && member.is_admin)
        {
            return Err(AppError::InvalidNostrRouting(
                "only an active group admin can change the shared relay list".into(),
            ));
        }
        let snapshot = self
            .runtime
            .group_conversation_snapshot(account_ref, &group_id)
            .await?;
        let component =
            group_routing_component_data(&snapshot.group.nostr_routing.nostr_group_id_hex, relays)?;
        self.runtime
            .update_app_component(
                account_ref,
                &group_id,
                NOSTR_ROUTING_COMPONENT_ID,
                component,
            )
            .await
    }

    pub async fn enable_group_media(
        &self,
        account_ref: &str,
        group_id_hex: &str,
        servers: Vec<String>,
    ) -> Result<marmot_app::SendSummary, AppError> {
        let group_id = parse_group_id_hex(group_id_hex)?;
        let roster = self.runtime.group_roster(account_ref, &group_id).await?;
        if !roster
            .members
            .iter()
            .any(|member| member.is_self && member.is_admin)
        {
            return Err(AppError::InvalidEncryptedMedia(
                "only an active group admin can enable encrypted media".into(),
            ));
        }
        let snapshot = self
            .runtime
            .group_conversation_snapshot(account_ref, &group_id)
            .await?;
        if snapshot.group.encrypted_media.required {
            return Err(AppError::InvalidEncryptedMedia(
                "encrypted media is already enabled for this group".into(),
            ));
        }
        let component = group_encrypted_media_component_data(servers)?;
        self.runtime
            .update_app_component(
                account_ref,
                &group_id,
                GROUP_ENCRYPTED_MEDIA_V2_COMPONENT_ID,
                component,
            )
            .await
    }

    pub async fn update_group_image(
        &self,
        account_ref: &str,
        group_id_hex: &str,
        plaintext: Vec<u8>,
        media_type: String,
    ) -> Result<marmot_app::SendSummary, AppError> {
        let group_id = parse_group_id_hex(group_id_hex)?;
        self.runtime
            .update_group_image(account_ref, &group_id, plaintext, media_type)
            .await
    }

    pub async fn download_group_image(
        &self,
        account_ref: &str,
        group_id_hex: &str,
    ) -> Result<Vec<u8>, AppError> {
        let group_id = parse_group_id_hex(group_id_hex)?;
        self.runtime
            .download_group_blossom_image(account_ref, &group_id)
            .await
    }

    pub async fn update_group_profile(
        &self,
        account_ref: &str,
        group_id_hex: &str,
        name: String,
        description: String,
    ) -> Result<marmot_app::SendSummary, AppError> {
        let group_id = parse_group_id_hex(group_id_hex)?;
        self.runtime
            .update_group_profile(account_ref, &group_id, Some(name), Some(description))
            .await
    }

    pub async fn update_message_retention(
        &self,
        account_ref: &str,
        group_id_hex: &str,
        disappearing_message_secs: u64,
    ) -> Result<marmot_app::SendSummary, AppError> {
        let group_id = parse_group_id_hex(group_id_hex)?;
        self.runtime
            .update_message_retention(account_ref, &group_id, disappearing_message_secs)
            .await
    }

    pub async fn remove_group_member(
        &self,
        account_ref: &str,
        group_id_hex: &str,
        member_id_hex: String,
    ) -> Result<marmot_app::SendSummary, AppError> {
        let group_id = parse_group_id_hex(group_id_hex)?;
        let member_id_hex = normalize_other_member_public_key(&member_id_hex, account_ref)?;
        self.runtime
            .remove_members(account_ref, &group_id, &[member_id_hex])
            .await
    }

    pub async fn set_group_member_admin(
        &self,
        account_ref: &str,
        group_id_hex: &str,
        member_id_hex: &str,
        is_admin: bool,
    ) -> Result<marmot_app::SendSummary, AppError> {
        let group_id = parse_group_id_hex(group_id_hex)?;
        let member_id_hex = normalize_other_member_public_key(member_id_hex, account_ref)?;
        if is_admin {
            self.runtime
                .promote_admin(account_ref, &group_id, &member_id_hex)
                .await
        } else {
            self.runtime
                .demote_admin(account_ref, &group_id, &member_id_hex)
                .await
        }
    }

    pub async fn invite_group_members(
        &self,
        account_ref: &str,
        group_id_hex: &str,
        member_ids_hex: Vec<String>,
        initial_admin_ids_hex: Vec<String>,
    ) -> Result<serde_json::Value, AppError> {
        let group_id = parse_group_id_hex(group_id_hex)?;
        let (member_ids_hex, initial_admin_ids_hex) =
            normalize_invite_public_keys(account_ref, &member_ids_hex, &initial_admin_ids_hex)?;
        let result = self
            .runtime
            .invite_members_with_initial_admins(
                account_ref,
                &group_id,
                &member_ids_hex,
                &initial_admin_ids_hex,
                marmot_app::MemberResolutionPolicy::Partial,
            )
            .await?;
        Ok(serde_json::json!({
            "operation": result.operation,
            "member_outcomes": result.member_outcomes
        }))
    }

    pub async fn group_invite_deliveries(
        &self,
        account_ref: &str,
        group_id_hex: &str,
    ) -> Result<serde_json::Value, AppError> {
        let group_id = parse_group_id_hex(group_id_hex)?;
        let deliveries = self
            .runtime
            .invite_deliveries(account_ref, Some(&group_id))
            .await?;
        Ok(invite_deliveries_json(deliveries))
    }

    pub async fn all_invite_deliveries(
        &self,
        account_ref: &str,
    ) -> Result<serde_json::Value, AppError> {
        let deliveries = self.runtime.invite_deliveries(account_ref, None).await?;
        Ok(invite_deliveries_json(deliveries))
    }

    pub async fn pending_welcome_deliveries(
        &self,
        account_ref: &str,
    ) -> Result<serde_json::Value, AppError> {
        let pending = self.runtime.pending_welcome_deliveries(account_ref).await?;
        Ok(serde_json::Value::Array(
            pending
                .into_iter()
                .map(|delivery| {
                    serde_json::json!({
                        "group_id_hex": delivery.group_id_hex,
                        "message_id_hex": delivery.message_id_hex,
                        "recipient_hex": delivery.recipient_hex,
                        "recorded_at": delivery.recorded_at,
                        "size_class": delivery.size_class
                    })
                })
                .collect(),
        ))
    }

    pub async fn redeliver_welcome(
        &self,
        account_ref: &str,
        message_id_hex: &str,
    ) -> Result<marmot_app::SendSummary, AppError> {
        self.runtime
            .redeliver_welcome(account_ref, message_id_hex)
            .await
    }

    pub async fn send_text(
        &self,
        account_ref: &str,
        group_id_hex: &str,
        content: String,
        tags: Vec<Vec<String>>,
        reply_to_message_id: Option<String>,
    ) -> Result<marmot_app::SendSummary, AppError> {
        let group_id = parse_group_id_hex(group_id_hex)?;
        if let Some(parent) = reply_to_message_id {
            let parent = normalize_event_id_hex(&parent, "reply_to_message_id")?;
            self.runtime
                .reply_to_message(account_ref, &group_id, &parent, &content)
                .await
        } else {
            self.runtime
                .send_tagged_text(account_ref, &group_id, content, tags)
                .await
        }
    }

    pub async fn upload_media(
        &self,
        account_ref: &str,
        group_id_hex: &str,
        attachments: Vec<MediaUploadAttachmentRequest>,
        caption: Option<String>,
        message_tags: Vec<Vec<String>>,
    ) -> Result<marmot_app::MediaUploadResult, AppError> {
        let group_id = parse_group_id_hex(group_id_hex)?;
        self.runtime
            .upload_media(
                account_ref,
                &group_id,
                MediaUploadRequest {
                    attachments,
                    caption,
                    send: true,
                    blossom_server: None,
                    message_tags,
                },
            )
            .await
    }

    pub async fn download_media(
        &self,
        account_ref: &str,
        group_id_hex: &str,
        tag: Vec<String>,
        source_epoch: u64,
    ) -> Result<MediaDownloadResult, AppError> {
        let group_id = parse_group_id_hex(group_id_hex)?;
        let reference =
            marmot_app::media_attachment_from_imeta_tag(&tag, Some(source_epoch), false)?;
        self.runtime
            .download_media(account_ref, &group_id, reference)
            .await
    }

    pub async fn create_group(
        &self,
        account_ref: &str,
        name: &str,
        description: String,
        disappearing_message_secs: u64,
        initial_image: Option<AppInitialGroupImage>,
    ) -> Result<serde_json::Value, AppError> {
        let result = self
            .runtime
            .create_group_with_options(
                account_ref,
                name,
                &[],
                AppCreateGroupOptions {
                    description,
                    disappearing_message_secs,
                    initial_image,
                    ..Default::default()
                },
            )
            .await?;
        Ok(serde_json::json!({
            "group_id_hex": result.operation.map(|group_id| group_id.to_string()),
            "member_outcomes": result.member_outcomes
        }))
    }

    pub async fn start_direct_conversation(
        &self,
        account_ref: &str,
        peer_account_id: &str,
    ) -> Result<String, AppError> {
        let group_id = self
            .runtime
            .start_direct_conversation(account_ref, peer_account_id)
            .await?;
        Ok(group_id.to_string())
    }

    pub async fn publish_key_package(&self, account_ref: &str) -> Result<usize, AppError> {
        self.runtime.publish_key_package(account_ref).await
    }

    pub async fn create_poll(
        &self,
        account_ref: &str,
        group_id_hex: &str,
        question: String,
        options: Vec<String>,
        poll_type: cgka_traits::PollType,
    ) -> Result<marmot_app::SendSummary, AppError> {
        let group_id = parse_group_id_hex(group_id_hex)?;
        let summary = self
            .runtime
            .create_poll(account_ref, &group_id, question, options, poll_type, None)
            .await?;
        Ok(summary)
    }

    pub async fn cast_poll_vote(
        &self,
        account_ref: &str,
        group_id_hex: &str,
        poll_event_id: String,
        option_ids: Vec<String>,
    ) -> Result<marmot_app::SendSummary, AppError> {
        let group_id = parse_group_id_hex(group_id_hex)?;
        let poll_event_id = normalize_event_id_hex(&poll_event_id, "poll_event_id")?;
        let summary = self
            .runtime
            .cast_poll_vote(account_ref, &group_id, poll_event_id, option_ids)
            .await?;
        Ok(summary)
    }

    pub async fn delete_message(
        &self,
        account_ref: &str,
        group_id_hex: &str,
        target_message_id: &str,
    ) -> Result<marmot_app::SendSummary, AppError> {
        let group_id = parse_group_id_hex(group_id_hex)?;
        let target_message_id = normalize_event_id_hex(target_message_id, "target_message_id")?;
        self.runtime
            .delete_message(account_ref, &group_id, &target_message_id)
            .await
    }

    pub async fn discard_failed_send(
        &self,
        account_ref: &str,
        group_id_hex: &str,
        message_id_hex: &str,
    ) -> Result<serde_json::Value, AppError> {
        let group_id = parse_group_id_hex(group_id_hex)?;
        let message_id_hex = normalize_event_id_hex(message_id_hex, "message_id_hex")?;
        let result = self
            .runtime
            .discard_failed_send(account_ref, &group_id, &message_id_hex)
            .await?;
        let outcome = match result.outcome {
            marmot_app::DiscardFailedSendOutcome::Discarded => "discarded",
            marmot_app::DiscardFailedSendOutcome::StillSending => "still_sending",
            marmot_app::DiscardFailedSendOutcome::NotFailedSend => "not_failed_send",
        };
        Ok(serde_json::json!({
            "outcome": outcome,
            "media_ciphertext_sha256": result.media_ciphertext_sha256,
            "erasure_pending": result.erasure_pending,
        }))
    }

    pub async fn react_to_message(
        &self,
        account_ref: &str,
        group_id_hex: &str,
        target_message_id: &str,
        emoji: &str,
    ) -> Result<marmot_app::SendSummary, AppError> {
        let group_id = parse_group_id_hex(group_id_hex)?;
        let target_message_id = normalize_event_id_hex(target_message_id, "target_message_id")?;
        self.runtime
            .react_to_message(account_ref, &group_id, &target_message_id, emoji)
            .await
    }

    pub async fn unreact_from_message(
        &self,
        account_ref: &str,
        group_id_hex: &str,
        target_message_id: &str,
        emoji: &str,
    ) -> Result<marmot_app::SendSummary, AppError> {
        let group_id = parse_group_id_hex(group_id_hex)?;
        let target_message_id = normalize_event_id_hex(target_message_id, "target_message_id")?;
        self.runtime
            .unreact_from_message_matching(account_ref, &group_id, &target_message_id, Some(emoji))
            .await
    }

    pub fn poll_votes(
        &self,
        account_ref: &str,
        group_id_hex: &str,
        poll_event_id: &str,
        after: Option<(u64, String)>,
        limit: usize,
    ) -> Result<marmot_app::PollVotePage, AppError> {
        let group_id_hex = parse_group_id_hex(group_id_hex)?.to_string();
        let poll_event_id = normalize_event_id_hex(poll_event_id, "poll_event_id")?;
        self.runtime.poll_votes(
            account_ref,
            &group_id_hex,
            &poll_event_id,
            after,
            limit.clamp(1, 100),
        )
    }

    pub async fn chat_action(
        &self,
        account_ref: &str,
        group_id_hex: &str,
        action: &str,
        enabled: bool,
        message_id_hex: Option<String>,
    ) -> Result<serde_json::Value, AppError> {
        let group_id_hex = parse_group_id_hex(group_id_hex)?.to_string();
        let message_id_hex = message_id_hex
            .map(|message_id| normalize_event_id_hex(&message_id, "message_id_hex"))
            .transpose()?;
        let result = match action {
            "mark_read" => {
                let row = if let Some(message_id) = message_id_hex {
                    self.runtime.mark_timeline_message_read(
                        account_ref,
                        &group_id_hex,
                        &message_id,
                    )?
                } else {
                    self.runtime
                        .initialize_chat_read_state(account_ref, &group_id_hex)?
                };
                self.runtime
                    .set_chat_manually_unread(account_ref, &group_id_hex, false)?
                    .or(row)
            }
            "mark_unread" => {
                self.runtime
                    .set_chat_manually_unread(account_ref, &group_id_hex, enabled)?
            }
            "pin" => {
                return Ok(serde_json::to_value(self.runtime.set_chat_pinned(
                    account_ref,
                    &group_id_hex,
                    enabled,
                )?)?);
            }
            "mute" => {
                if enabled {
                    self.runtime
                        .set_chat_muted(account_ref, &group_id_hex, None)?;
                } else {
                    self.runtime.clear_chat_muted(account_ref, &group_id_hex)?;
                }
                self.runtime.chat_list_row(account_ref, &group_id_hex)?
            }
            "archive" => {
                self.runtime
                    .set_group_archived(account_ref, &group_id_hex, enabled)
                    .await?;
                self.runtime.chat_list_row(account_ref, &group_id_hex)?
            }
            "accept_invite" => {
                let group_id = parse_group_id_hex(&group_id_hex)?;
                self.runtime
                    .accept_group_invite(account_ref, &group_id)
                    .await?;
                return Ok(serde_json::json!({ "ok": true }));
            }
            "decline_invite" => {
                let group_id = parse_group_id_hex(&group_id_hex)?;
                self.runtime
                    .decline_group_invite(account_ref, &group_id)
                    .await?;
                return Ok(serde_json::json!({ "ok": true }));
            }
            "leave" => {
                let group_id = parse_group_id_hex(&group_id_hex)?;
                let summary = self.runtime.leave_group(account_ref, &group_id).await?;
                return Ok(serde_json::to_value(summary)?);
            }
            "delete_local" => {
                let group_id = parse_group_id_hex(&group_id_hex)?;
                let deleted = self
                    .runtime
                    .delete_group_local(account_ref, &group_id)
                    .await?;
                return Ok(serde_json::json!({ "deleted": deleted }));
            }
            _ => {
                return Err(std::io::Error::new(
                    std::io::ErrorKind::InvalidInput,
                    "unsupported Marmot chat action",
                )
                .into());
            }
        };
        Ok(serde_json::to_value(result)?)
    }

    pub async fn next_signer_request(&self) -> Option<SignerRequest> {
        self.signer_requests.lock().await.recv().await
    }

    pub async fn begin_external_signer_onboarding(
        &self,
        public_key: String,
        options: OnboardingOptions,
    ) -> Result<OnboardingSnapshot, AppError> {
        let account_id = AccountHome::account_id_for_public_key(&public_key)?;
        let parsed_key = PublicKey::parse(&public_key)
            .map_err(|_| AppError::from(AccountHomeError::InvalidPublicKey))?;
        let signer = self.signer_for(account_id, parsed_key);
        let _mutation = self.onboarding_mutations.lock().await;
        self.runtime
            .account_setup()
            .begin_external_signer_onboarding(public_key, signer, options)
            .await
    }

    pub fn onboarding_snapshot(
        &self,
        account_ref: &str,
    ) -> Result<Option<OnboardingSnapshot>, AppError> {
        self.runtime
            .account_setup()
            .onboarding_snapshot(account_ref)
    }

    /// Return the inbox relays currently persisted by MarmotApp for this account.
    pub fn account_inbox_relays(&self, account_ref: &str) -> Result<Vec<String>, AppError> {
        self.runtime.account_inbox_relays(account_ref)
    }

    /// Republish the persisted inbox relay declaration using the same relays as bootstrap.
    pub async fn republish_account_inbox_relays(
        &self,
        account_ref: &str,
    ) -> Result<marmot_app::AccountRelayListStatus, AppError> {
        let relays = self.runtime.account_inbox_relays(account_ref)?;
        if relays.is_empty() {
            return Err(AppError::Storage(
                cgka_traits::storage::StorageError::Backend(
                    "No Inbox relays are configured for this account".to_owned(),
                ),
            ));
        }
        let endpoints = relays
            .into_iter()
            .map(TransportEndpoint)
            .collect::<Vec<_>>();
        self.runtime
            .set_account_inbox_relays(account_ref, endpoints.clone(), endpoints)
            .await
    }

    /// Set the account's Inbox relay declaration and publish it through MarmotApp.
    pub async fn set_account_inbox_relays(
        &self,
        account_ref: &str,
        relays: Vec<String>,
    ) -> Result<marmot_app::AccountRelayListStatus, AppError> {
        if relays.is_empty() {
            return Err(AppError::Storage(
                cgka_traits::storage::StorageError::Backend(
                    "At least one Inbox relay is required".to_owned(),
                ),
            ));
        }
        let mut unique_relays = std::collections::HashSet::new();
        if relays.iter().any(|relay| !unique_relays.insert(relay.as_str())) {
            return Err(AppError::Storage(
                cgka_traits::storage::StorageError::Backend(
                    "Inbox relays must not contain duplicates".to_owned(),
                ),
            ));
        }
        let endpoints = relays
            .into_iter()
            .map(TransportEndpoint)
            .collect::<Vec<_>>();
        self.runtime
            .set_account_inbox_relays(account_ref, endpoints.clone(), endpoints)
            .await
    }

    pub async fn run_onboarding(
        &self,
        account_ref: &str,
        public_key: String,
    ) -> Result<OnboardingSnapshot, AppError> {
        let account_id = AccountHome::account_id_for_public_key(&public_key)?;
        if account_id != account_ref.to_lowercase() {
            return Err(AppError::from(AccountHomeError::InvalidPublicKey));
        }
        let parsed_key = PublicKey::parse(&public_key)
            .map_err(|_| AppError::from(AccountHomeError::InvalidPublicKey))?;
        let _mutation = self.onboarding_mutations.lock().await;
        self.runtime
            .register_external_signer(account_ref, self.signer_for(account_id, parsed_key))
            .await?;
        self.runtime.reconcile_accounts().await?;
        self.runtime
            .account_setup()
            .run_onboarding(account_ref)
            .await
    }

    pub async fn acknowledge_onboarding_single_device(
        &self,
        account_ref: &str,
        revision: u64,
        recovery_epoch: Option<String>,
    ) -> Result<marmot_app::OnboardingSnapshot, AppError> {
        let _mutation = self.onboarding_mutations.lock().await;
        let setup = self.runtime.account_setup();
        let snapshot = setup
            .onboarding_snapshot(account_ref)?
            .ok_or(AppError::OnboardingActionUnavailable)?;
        if !onboarding_action_matches_snapshot(
            &snapshot,
            "ContinueAnyway",
            OnboardingStep::SingleDevice,
            revision,
            recovery_epoch.as_deref(),
        ) {
            return Err(AppError::OnboardingActionUnavailable);
        }
        match recovery_epoch {
            Some(epoch) => {
                setup
                    .acknowledge_onboarding_single_device_in_epoch(account_ref, revision, &epoch)
                    .await
            }
            None => {
                setup
                    .acknowledge_onboarding_single_device(account_ref, revision)
                    .await
            }
        }
    }

    pub async fn onboarding_action(
        &self,
        account_ref: &str,
        action: &str,
        step: &str,
        revision: u64,
        recovery_epoch: Option<String>,
        edit: Option<serde_json::Value>,
    ) -> Result<OnboardingSnapshot, AppError> {
        let _mutation = self.onboarding_mutations.lock().await;
        let step = match step {
            "Profile" => OnboardingStep::Profile,
            "Follows" => OnboardingStep::Follows,
            "Relays" => OnboardingStep::Relays,
            "InboxRelays" => OnboardingStep::InboxRelays,
            "SingleDevice" => OnboardingStep::SingleDevice,
            "KeyPackage" => OnboardingStep::KeyPackage,
            _ => return Err(AppError::OnboardingActionUnavailable),
        };
        let setup = self.runtime.account_setup();
        let snapshot = setup
            .onboarding_snapshot(account_ref)?
            .ok_or(AppError::OnboardingActionUnavailable)?;
        if !onboarding_action_matches_snapshot(
            &snapshot,
            action,
            step,
            revision,
            recovery_epoch.as_deref(),
        ) {
            return Err(AppError::InvalidAppMessagePayload(format!(
                "NCC host rejected stale onboarding action {action} for {step:?} at revision {revision}"
            )));
        }
        match action {
            "Retry" | "ReconnectSigner" => setup.retry_onboarding_step(account_ref, step).await,
            "ContinueWithout" => setup.continue_onboarding_without(account_ref, step).await,
            "ContinueAnyway" => match recovery_epoch {
                Some(epoch) => {
                    setup
                        .acknowledge_onboarding_single_device_in_epoch(
                            account_ref,
                            revision,
                            &epoch,
                        )
                        .await
                }
                None => {
                    setup
                        .acknowledge_onboarding_single_device(account_ref, revision)
                        .await
                }
            },
            "ApproveRepair" => match recovery_epoch {
                Some(epoch) => {
                    setup
                        .approve_onboarding_repair_in_epoch(account_ref, revision, &epoch)
                        .await
                }
                None => setup.approve_onboarding_repair(account_ref, revision).await,
            },
            "CancelRepair" => setup.cancel_onboarding_repair(account_ref).await,
            "UseRecommendedRelays" | "RemoveUnusableRelays" => {
                setup
                    .propose_onboarding_relay_repair(account_ref, step)
                    .await
            }
            "EditProfile" => {
                let edit = edit.ok_or(AppError::OnboardingActionUnavailable)?;
                let profile = onboarding_profile_edit(edit)?;
                setup.propose_onboarding_profile(account_ref, profile).await
            }
            "EditRelays" => {
                let selection = if let Some(edit) = edit {
                    let read_relays = edit
                        .get("read_relays")
                        .and_then(serde_json::Value::as_array)
                        .ok_or(AppError::OnboardingActionUnavailable)?
                        .iter()
                        .map(|value| {
                            value
                                .as_str()
                                .map(str::to_owned)
                                .ok_or(AppError::OnboardingActionUnavailable)
                        })
                        .collect::<Result<Vec<_>, _>>()?;
                    let write_relays = edit
                        .get("write_relays")
                        .and_then(serde_json::Value::as_array)
                        .ok_or(AppError::OnboardingActionUnavailable)?
                        .iter()
                        .map(|value| {
                            value
                                .as_str()
                                .map(str::to_owned)
                                .ok_or(AppError::OnboardingActionUnavailable)
                        })
                        .collect::<Result<Vec<_>, _>>()?;
                    Some((read_relays, write_relays))
                } else {
                    None
                };
                setup
                    .propose_onboarding_relays(account_ref, step, selection)
                    .await
            }
            "EditDiscoveryRelays" => {
                let edit = edit.ok_or(AppError::OnboardingActionUnavailable)?;
                let relays = edit
                    .get("discovery_relays")
                    .and_then(serde_json::Value::as_array)
                    .ok_or(AppError::OnboardingActionUnavailable)?
                    .iter()
                    .map(|value| {
                        value
                            .as_str()
                            .map(str::to_owned)
                            .ok_or(AppError::OnboardingActionUnavailable)
                    })
                    .collect::<Result<Vec<_>, _>>()?;
                setup
                    .set_onboarding_discovery_relays(account_ref, relays)
                    .await
            }
            "EditFollows" => {
                let edit = edit.ok_or(AppError::OnboardingActionUnavailable)?;
                let follows = edit
                    .get("follows")
                    .and_then(serde_json::Value::as_array)
                    .ok_or(AppError::OnboardingActionUnavailable)?
                    .iter()
                    .map(|value| {
                        value
                            .as_str()
                            .map(str::to_owned)
                            .ok_or(AppError::OnboardingActionUnavailable)
                    })
                    .collect::<Result<Vec<_>, _>>()?;
                setup.propose_onboarding_follows(account_ref, follows).await
            }
            _ => Err(AppError::OnboardingActionUnavailable),
        }
    }

    fn signer_for(&self, account_id: String, public_key: PublicKey) -> HostSigner {
        HostSigner {
            account_id,
            public_key,
            requests: self._signer_request_tx.clone(),
        }
    }

    pub async fn cancel_onboarding(&self, account_ref: &str) -> Result<(), AppError> {
        let _mutation = self.onboarding_mutations.lock().await;
        self.runtime
            .account_setup()
            .cancel_onboarding(account_ref)
            .await
    }
}

/// MarmotApp's profile patch writer preserves unknown profile fields only
/// when they are in the flattened `extra` map. `website` is not a typed field
/// in this pinned binding, but onboarding validates it as a URL. Keep the
/// sidebar's explicit website edit in `extra` so it survives the Rust writer;
/// blank/null explicitly clears a legacy website value.
fn onboarding_profile_edit(edit: serde_json::Value) -> Result<UserProfileMetadata, AppError> {
    let Some(mut object) = edit.as_object().cloned() else {
        return Err(AppError::OnboardingActionUnavailable);
    };
    let website = object.remove("website");
    let mut profile = serde_json::from_value::<UserProfileMetadata>(
        serde_json::Value::Object(object),
    )
    .map_err(|_| AppError::OnboardingActionUnavailable)?;
    if let Some(website) = website {
        match website {
            serde_json::Value::String(value) if !value.trim().is_empty() => {
                profile.extra.insert(
                    "website".to_owned(),
                    serde_json::Value::String(value.trim().to_owned()),
                );
            }
            serde_json::Value::Null | serde_json::Value::String(_) => {
                profile.extra.insert("website".to_owned(), serde_json::Value::Null);
            }
            _ => return Err(AppError::OnboardingActionUnavailable),
        }
    }
    Ok(profile)
}

#[cfg(test)]
mod onboarding_profile_edit_tests {
    use super::onboarding_profile_edit;
    use serde_json::json;

    #[test]
    fn website_edit_survives_the_pinned_marmot_profile_projection() {
        let profile = onboarding_profile_edit(json!({
            "name": "Alice",
            "website": "https://example.org"
        }))
        .unwrap();
        assert_eq!(profile.name.as_deref(), Some("Alice"));
        assert_eq!(
            profile.extra.get("website"),
            Some(&json!("https://example.org"))
        );
    }

    #[test]
    fn website_edit_can_clear_an_unsupported_legacy_value() {
        let profile = onboarding_profile_edit(json!({
            "name": "Alice",
            "website": null
        }))
        .unwrap();
        assert_eq!(profile.extra.get("website"), Some(&serde_json::Value::Null));
    }

    #[test]
    fn website_edit_rejects_non_string_values() {
        assert!(onboarding_profile_edit(json!({ "website": false })).is_err());
    }
}

fn marmot_app_config(operational_relays: &[String]) -> MarmotAppConfig {
    let mut config = MarmotAppConfig::white_noise().with_device_groups(true);
    // MarmotApp's member resolver reads kind-10002/kind-10050 through the
    // directory relay set, which otherwise defaults to only operational
    // relays. Include this deployment's discovery indexers so metadata
    // published away from those relays can still be resolved for invitations.
    // These remain directory reads; account and group sync use `operational_relays`.
    let directory_relays = directory_read_relays(
        operational_relays,
        &config.deployment.discovery_indexer_relays,
    );
    config = config.with_directory_relay_urls(directory_relays);
    config
}

fn directory_read_relays(operational: &[String], discovery_indexers: &[String]) -> Vec<String> {
    let mut relays = operational.to_vec();
    for relay in discovery_indexers {
        if !relays.contains(relay) {
            relays.push(relay.clone());
        }
    }
    relays
}

#[cfg(test)]
mod directory_read_relay_tests {
    use super::marmot_app_config;
    use marmot_app::MarmotApp;
    use std::collections::HashSet;

    #[test]
    fn host_directory_uses_operational_and_deployment_indexer_relays() {
        let operational = vec![
            "wss://relay.eu.whitenoise.chat".to_owned(),
            "wss://relay.us.whitenoise.chat".to_owned(),
            "wss://relay.ditto.pub".to_owned(),
        ];
        let root = std::env::temp_dir().join(format!(
            "ncc-marmot-directory-relays-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .expect("system clock should be after UNIX epoch")
                .as_nanos()
        ));
        std::fs::create_dir_all(&root).expect("temporary MarmotApp root should be created");
        let config = marmot_app_config(&operational);
        let discovery_indexers = config.deployment.discovery_indexer_relays.clone();
        let app = MarmotApp::with_relays_and_config(&root, operational.clone(), config);
        let directory_relays = app
            .directory()
            .directory_source_relays(&[])
            .iter()
            .map(|relay| relay.0.clone())
            .collect::<HashSet<_>>();

        assert!(operational
            .iter()
            .all(|relay| directory_relays.contains(relay)));
        assert!(discovery_indexers
            .iter()
            .all(|relay| directory_relays.contains(relay)));
        assert_eq!(
            directory_relays.len(),
            app.directory().directory_source_relays(&[]).len(),
            "directory relay configuration should not contain duplicates"
        );
        drop(app);
        std::fs::remove_dir_all(root).expect("temporary MarmotApp root should be removed");
    }
}

fn onboarding_action_step_is_valid(action: &str, step: OnboardingStep) -> bool {
    match action {
        "ContinueAnyway" => step == OnboardingStep::SingleDevice,
        // MarmotApp offers this recovery action on whichever onboarding step
        // encountered the discovery failure; the current snapshot still gates it.
        "EditDiscoveryRelays" => true,
        "EditProfile" => step == OnboardingStep::Profile,
        "EditFollows" => step == OnboardingStep::Follows,
        "EditRelays" | "UseRecommendedRelays" | "RemoveUnusableRelays" => {
            matches!(step, OnboardingStep::Relays | OnboardingStep::InboxRelays)
        }
        _ => true,
    }
}

fn onboarding_action_from_str(action: &str) -> Option<OnboardingAction> {
    Some(match action {
        "Retry" => OnboardingAction::Retry,
        "ReconnectSigner" => OnboardingAction::ReconnectSigner,
        "ContinueWithout" => OnboardingAction::ContinueWithout,
        "ContinueAnyway" => OnboardingAction::ContinueAnyway,
        "ApproveRepair" => OnboardingAction::ApproveRepair,
        "CancelRepair" => OnboardingAction::CancelRepair,
        "UseRecommendedRelays" => OnboardingAction::UseRecommendedRelays,
        "RemoveUnusableRelays" => OnboardingAction::RemoveUnusableRelays,
        "EditRelays" => OnboardingAction::EditRelays,
        "EditProfile" => OnboardingAction::EditProfile,
        "EditFollows" => OnboardingAction::EditFollows,
        "EditDiscoveryRelays" => OnboardingAction::EditDiscoveryRelays,
        _ => return None,
    })
}

fn onboarding_action_matches_snapshot(
    snapshot: &OnboardingSnapshot,
    action: &str,
    step: OnboardingStep,
    revision: u64,
    recovery_epoch: Option<&str>,
) -> bool {
    let Some(requested_action) = onboarding_action_from_str(action) else {
        return false;
    };
    snapshot.revision == revision
        && snapshot.recovery_epoch.as_deref() == recovery_epoch
        && onboarding_action_step_is_valid(action, step)
        && snapshot
            .steps
            .iter()
            .any(|state| state.step == step && state.actions.contains(&requested_action))
}

#[cfg(test)]
mod group_relay_tests {
    use super::group_routing_component_data;
    use cgka_traits::app_components::{NostrRoutingV1, decode_nostr_routing_v1};

    #[test]
    fn relay_update_preserves_the_existing_transport_id_and_validates_relays() {
        let id: [u8; 32] = std::array::from_fn(|index| index as u8);
        let encoded = group_routing_component_data(
            &hex::encode(id),
            vec!["wss://relay.example".into(), "wss://relay2.example".into()],
        )
        .unwrap();
        assert_eq!(
            decode_nostr_routing_v1(&encoded).unwrap(),
            NostrRoutingV1::new(
                id,
                vec!["wss://relay.example".into(), "wss://relay2.example".into()]
            )
            .unwrap()
        );
        assert!(
            group_routing_component_data(&hex::encode(id), vec!["https://relay.example".into()])
                .is_err()
        );
        assert!(group_routing_component_data("abcd", vec!["wss://relay.example".into()]).is_err());
    }
}

#[cfg(test)]
mod group_encrypted_media_tests {
    use super::group_encrypted_media_component_data;
    use cgka_traits::app_components::{EncryptedMediaPolicyV2, decode_encrypted_media_policy_v2};

    #[test]
    fn enable_media_encodes_a_validated_blossom_v2_policy() {
        let servers = vec![
            "https://media.example".into(),
            "https://backup.example/".into(),
        ];
        let encoded = group_encrypted_media_component_data(servers.clone()).unwrap();
        assert_eq!(
            decode_encrypted_media_policy_v2(&encoded).unwrap(),
            EncryptedMediaPolicyV2::blossom_default(servers).unwrap()
        );
        assert!(group_encrypted_media_component_data(vec!["http://media.example".into()]).is_err());
        assert!(group_encrypted_media_component_data(Vec::new()).is_err());
    }
}

#[cfg(test)]
mod onboarding_action_tests {
    use super::{
        OnboardingStep, TimelineAttachmentType, onboarding_action_from_str,
        onboarding_action_matches_snapshot, onboarding_action_step_is_valid,
    };
    use marmot_app::{OnboardingAction, OnboardingSnapshot, OnboardingStatus, OnboardingStepState};

    fn snapshot(revision: u64, recovery_epoch: Option<&str>) -> OnboardingSnapshot {
        OnboardingSnapshot {
            account_id_hex: "account".into(),
            recovery_epoch: recovery_epoch.map(str::to_owned),
            revision,
            ready: false,
            steps: vec![OnboardingStepState {
                step: OnboardingStep::Profile,
                status: OnboardingStatus::NeedsInput,
                findings: vec![],
                actions: vec![
                    OnboardingAction::EditProfile,
                    OnboardingAction::EditDiscoveryRelays,
                ],
                checked_at: None,
            }],
            proposal: None,
            single_device_notice: None,
            created_inbox_list: None,
            cancellation_pending: false,
        }
    }

    #[test]
    fn onboarding_actions_require_current_revision_epoch_step_and_offer() {
        let current = snapshot(9, Some("epoch-a"));
        assert!(onboarding_action_matches_snapshot(
            &current,
            "EditProfile",
            OnboardingStep::Profile,
            9,
            Some("epoch-a")
        ));
        assert!(!onboarding_action_matches_snapshot(
            &current,
            "EditProfile",
            OnboardingStep::Profile,
            8,
            Some("epoch-a")
        ));
        assert!(onboarding_action_matches_snapshot(
            &current,
            "EditDiscoveryRelays",
            OnboardingStep::Profile,
            9,
            Some("epoch-a")
        ));
        assert!(!onboarding_action_matches_snapshot(
            &current,
            "EditProfile",
            OnboardingStep::Profile,
            9,
            Some("epoch-b")
        ));
        assert!(!onboarding_action_matches_snapshot(
            &current,
            "Retry",
            OnboardingStep::Profile,
            9,
            Some("epoch-a")
        ));
        assert!(!onboarding_action_matches_snapshot(
            &current,
            "EditProfile",
            OnboardingStep::Follows,
            9,
            Some("epoch-a")
        ));

        let mut device_notice = snapshot(10, Some("epoch-b"));
        device_notice.steps[0].step = OnboardingStep::SingleDevice;
        device_notice.steps[0].actions = vec![OnboardingAction::ContinueAnyway];
        assert!(onboarding_action_matches_snapshot(
            &device_notice,
            "ContinueAnyway",
            OnboardingStep::SingleDevice,
            10,
            Some("epoch-b")
        ));
        assert!(!onboarding_action_matches_snapshot(
            &device_notice,
            "ContinueAnyway",
            OnboardingStep::SingleDevice,
            10,
            None
        ));
    }

    #[test]
    fn action_names_map_only_to_supported_marmotapp_actions() {
        let cases = [
            ("Retry", Some(OnboardingAction::Retry)),
            ("ReconnectSigner", Some(OnboardingAction::ReconnectSigner)),
            ("ContinueWithout", Some(OnboardingAction::ContinueWithout)),
            ("ContinueAnyway", Some(OnboardingAction::ContinueAnyway)),
            ("ApproveRepair", Some(OnboardingAction::ApproveRepair)),
            ("CancelRepair", Some(OnboardingAction::CancelRepair)),
            (
                "UseRecommendedRelays",
                Some(OnboardingAction::UseRecommendedRelays),
            ),
            (
                "RemoveUnusableRelays",
                Some(OnboardingAction::RemoveUnusableRelays),
            ),
            ("EditRelays", Some(OnboardingAction::EditRelays)),
            ("EditProfile", Some(OnboardingAction::EditProfile)),
            ("EditFollows", Some(OnboardingAction::EditFollows)),
            (
                "EditDiscoveryRelays",
                Some(OnboardingAction::EditDiscoveryRelays),
            ),
            ("CancelOnboarding", None),
            ("anything-else", None),
        ];
        for (name, expected) in cases {
            assert_eq!(onboarding_action_from_str(name), expected, "{name}");
        }
    }

    #[test]
    fn profile_and_follow_edits_are_bound_to_their_steps_discovery_edits_are_snapshot_gated() {
        let cases = [
            ("EditProfile", OnboardingStep::Profile, true),
            ("EditProfile", OnboardingStep::Follows, false),
            ("EditFollows", OnboardingStep::Follows, true),
            ("EditFollows", OnboardingStep::Profile, false),
            ("EditDiscoveryRelays", OnboardingStep::Profile, true),
            ("EditDiscoveryRelays", OnboardingStep::Follows, true),
            ("EditDiscoveryRelays", OnboardingStep::Relays, true),
            ("EditDiscoveryRelays", OnboardingStep::InboxRelays, true),
            ("EditDiscoveryRelays", OnboardingStep::SingleDevice, true),
            ("EditDiscoveryRelays", OnboardingStep::KeyPackage, true),
        ];

        for (action, step, expected) in cases {
            assert_eq!(
                onboarding_action_step_is_valid(action, step),
                expected,
                "{action} at {step:?}"
            );
        }
    }

    #[test]
    fn relay_edits_and_repairs_are_limited_to_relay_steps() {
        for action in ["EditRelays", "UseRecommendedRelays", "RemoveUnusableRelays"] {
            assert!(onboarding_action_step_is_valid(
                action,
                OnboardingStep::Relays
            ));
            assert!(onboarding_action_step_is_valid(
                action,
                OnboardingStep::InboxRelays
            ));
            assert!(!onboarding_action_step_is_valid(
                action,
                OnboardingStep::Profile
            ));
            assert!(!onboarding_action_step_is_valid(
                action,
                OnboardingStep::SingleDevice
            ));
        }
    }

    #[test]
    fn single_device_acknowledgement_is_limited_to_its_step() {
        assert!(onboarding_action_step_is_valid(
            "ContinueAnyway",
            OnboardingStep::SingleDevice
        ));
        assert!(!onboarding_action_step_is_valid(
            "ContinueAnyway",
            OnboardingStep::KeyPackage
        ));
    }

    #[test]
    fn timeline_attachment_filters_are_allowlisted() {
        use super::parse_timeline_attachment_type;

        for (name, expected) in [
            ("any", TimelineAttachmentType::Any),
            ("image", TimelineAttachmentType::Image),
            ("video", TimelineAttachmentType::Video),
            ("audio", TimelineAttachmentType::Audio),
            ("file", TimelineAttachmentType::File),
            ("attachment", TimelineAttachmentType::Attachment),
        ] {
            assert_eq!(
                parse_timeline_attachment_type(Some(name)).unwrap(),
                expected
            );
        }
        assert_eq!(
            parse_timeline_attachment_type(None).unwrap(),
            TimelineAttachmentType::Any
        );
        assert!(parse_timeline_attachment_type(Some("sql")).is_err());
    }
}

fn device_link_snapshot_json(snapshot: marmot_app::DeviceLinkSnapshot) -> serde_json::Value {
    use marmot_app::{DeviceLinkPromptState as Prompt, NewDeviceLinkState as NewDevice};

    let new_device = snapshot.new_device.map(|state| match state {
        NewDevice::WaitingForAnswer => serde_json::json!({ "state": "waiting_for_answer" }),
        NewDevice::Comparing { code } => serde_json::json!({
            "state": "comparing",
            "code": device_link_code_json(code)
        }),
        NewDevice::WaitingForOtherDevice => {
            serde_json::json!({ "state": "waiting_for_other_device" })
        }
        NewDevice::Joining => serde_json::json!({ "state": "joining" }),
        NewDevice::Linked => serde_json::json!({ "state": "linked" }),
        NewDevice::Ended { reason } => serde_json::json!({
            "state": "ended",
            "reason": debug_snake_case(&format!("{reason:?}"))
        }),
    });
    let prompts = snapshot
        .prompts
        .into_iter()
        .map(|prompt| {
            let state = match prompt.state {
                Prompt::Preparing => serde_json::json!({ "state": "preparing" }),
                Prompt::Comparing { code } => serde_json::json!({
                    "state": "comparing",
                    "code": device_link_code_json(code)
                }),
                Prompt::CompetingRequests => serde_json::json!({ "state": "competing_requests" }),
                Prompt::RateLimited { retry_at } => {
                    serde_json::json!({ "state": "rate_limited", "retry_at": retry_at })
                }
                Prompt::CannotLink { missing } => {
                    serde_json::json!({ "state": "cannot_link", "missing": missing })
                }
                Prompt::TooManyDevices => serde_json::json!({ "state": "too_many_devices" }),
                Prompt::Linking => serde_json::json!({ "state": "linking" }),
                Prompt::Linked => serde_json::json!({ "state": "linked" }),
                Prompt::AddedElsewhere {
                    device_label,
                    added_by_label,
                } => serde_json::json!({
                    "state": "added_elsewhere",
                    "device_label": device_label,
                    "added_by_label": added_by_label
                }),
                Prompt::Ended { reason } => serde_json::json!({
                    "state": "ended",
                    "reason": debug_snake_case(&format!("{reason:?}"))
                }),
            };
            serde_json::json!({
                "prompt_id": prompt.prompt_id,
                "slot_id_hex": prompt.slot_id_hex,
                "requested_at": prompt.requested_at,
                "status": state
            })
        })
        .collect::<Vec<_>>();
    let moves = snapshot
        .moves
        .into_iter()
        .map(|item| {
            serde_json::json!({
                "move_id": item.move_id,
                "state": debug_snake_case(&format!("{:?}", item.state)),
                "old_siblings": item.old_siblings.into_iter().map(|sibling| serde_json::json!({
                    "slot_id_hex": sibling.slot_id_hex,
                    "label": sibling.label,
                    "question_suppressed": sibling.question_suppressed
                })).collect::<Vec<_>>(),
                "overridden_rejection_slots": item.overridden_rejection_slots
            })
        })
        .collect::<Vec<_>>();
    serde_json::json!({
        "new_device": new_device,
        "prompts": prompts,
        "moves": moves,
        "device_group_stalled": snapshot.device_group_stalled,
        "chat_progress": snapshot.chat_progress
    })
}

fn debug_snake_case(value: &str) -> String {
    let mut result = String::with_capacity(value.len() + 4);
    for (index, character) in value.chars().enumerate() {
        if character.is_uppercase() && index != 0 {
            result.push('_');
        }
        result.extend(character.to_lowercase());
    }
    result
}

fn device_link_code_json(code: Vec<marmot_app::DeviceLinkEmoji>) -> Vec<serde_json::Value> {
    code.into_iter()
        .map(|item| {
            serde_json::json!({
                "emoji": item.emoji,
                "description": item.description
            })
        })
        .collect()
}
