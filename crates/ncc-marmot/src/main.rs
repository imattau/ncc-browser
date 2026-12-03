use std::{collections::HashMap, future::Future, sync::Arc, time::Duration};

use base64::{Engine as _, engine::general_purpose::STANDARD};
use marmot_app::OnboardingOptions;
use ncc_marmot::{MarmotHost, SignerRequest};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
    sync::{Mutex, mpsc, oneshot},
};

const MAX_COMPANION_MEDIA_BYTES: usize = 25 * 1024 * 1024;
const MAX_COMPANION_MEDIA_BASE64_BYTES: usize = 36 * 1024 * 1024;
// Leave room for JSON escaping, attachment metadata, and the surrounding request
// envelope while keeping newline-framed IPC input bounded.
const MAX_IPC_LINE_BYTES: usize = 40 * 1024 * 1024;
const IPC_LINE_READ_CHUNK_BYTES: usize = 64 * 1024;
const MAX_MEDIA_UPLOAD_ATTACHMENTS: usize = 10;
const MAX_GROUP_IMAGE_BYTES: usize = 5 * 1024 * 1024;
const MAX_GROUP_IMAGE_BASE64_BYTES: usize = 7 * 1024 * 1024;
const ONBOARDING_RUN_TIMEOUT: Duration = Duration::from_secs(60);

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
enum Incoming {
    Request {
        id: String,
        method: String,
        #[serde(default)]
        params: Value,
    },
    SignerResponse {
        id: u64,
        result: Option<String>,
        error: Option<String>,
    },
}

#[derive(Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
enum Outgoing {
    Response {
        id: String,
        result: Value,
        error: Option<String>,
    },
    SignerRequest {
        id: u64,
        account_id: String,
        operation: ncc_marmot::SignerOperation,
    },
    Ready,
}

type PendingSigners = Arc<Mutex<HashMap<u64, oneshot::Sender<Result<String, String>>>>>;

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut args = std::env::args().skip(1);
    let root = args.next().ok_or("missing account root argument")?;
    let relay_json = args.next().ok_or("missing relay list argument")?;
    let relays: Vec<String> = serde_json::from_str(&relay_json)?;
    let host = Arc::new(MarmotHost::open(root, relays)?);
    host.start().await?;

    let (out_tx, mut out_rx) = mpsc::unbounded_channel::<Outgoing>();
    let pending: PendingSigners = Arc::new(Mutex::new(HashMap::new()));
    let writer = tokio::spawn(async move {
        let mut stdout = tokio::io::stdout();
        while let Some(message) = out_rx.recv().await {
            let Ok(mut line) = serde_json::to_vec(&message) else {
                continue;
            };
            line.push(b'\n');
            if stdout.write_all(&line).await.is_err() || stdout.flush().await.is_err() {
                break;
            }
        }
    });

    out_tx.send(Outgoing::Ready)?;
    let stdin = tokio::io::stdin();
    let mut lines = BufReader::new(stdin);
    loop {
        tokio::select! {
            line = read_bounded_line(&mut lines, MAX_IPC_LINE_BYTES) => {
                let Some(line) = line? else { break };
                let line = match line {
                    BoundedLine::Complete(line) => line,
                    BoundedLine::TooLong => {
                        let _ = out_tx.send(Outgoing::Response {
                            id: String::new(), result: Value::Null,
                            error: Some(format!("request exceeds the {MAX_IPC_LINE_BYTES}-byte IPC limit")),
                        });
                        continue;
                    }
                    BoundedLine::InvalidUtf8 => {
                        let _ = out_tx.send(Outgoing::Response {
                            id: String::new(), result: Value::Null,
                            error: Some("request is not valid UTF-8".into()),
                        });
                        continue;
                    }
                };
                let incoming: Incoming = match serde_json::from_str(&line) {
                    Ok(value) => value,
                    Err(error) => {
                        let _ = out_tx.send(Outgoing::Response {
                            id: String::new(), result: Value::Null,
                            error: Some(format!("invalid request: {error}")),
                        });
                        continue;
                    }
                };
                match incoming {
                    Incoming::Request { id, method, params } => {
                        if method == "shutdown" {
                            host.shutdown().await;
                            let _ = out_tx.send(Outgoing::Response { id, result: Value::Null, error: None });
                            break;
                        }
                        let host = host.clone();
                        let out_tx = out_tx.clone();
                        tokio::spawn(async move {
                            let result = dispatch(&host, &method, params).await;
                            let response = match result {
                                Ok(value) => Outgoing::Response { id, result: value, error: None },
                                Err(error) => Outgoing::Response { id, result: Value::Null, error: Some(error) },
                            };
                            let _ = out_tx.send(response);
                        });
                    }
                    Incoming::SignerResponse { id, result, error } => {
                        if let Some(sender) = pending.lock().await.remove(&id) {
                            let result = match (result, error) {
                                (Some(value), None) => Ok(value),
                                (_, Some(message)) => Err(message),
                                _ => Err("invalid signer response".into()),
                            };
                            let _ = sender.send(result);
                        }
                    }
                }
            }
            request = host.next_signer_request() => {
                let Some(request) = request else { continue };
                forward_signer_request(request, &out_tx, &pending).await;
            }
        }
    }

    host.shutdown().await;
    drop(out_tx);
    let _ = writer.await;
    Ok(())
}

enum BoundedLine {
    Complete(String),
    TooLong,
    InvalidUtf8,
}

/// Read one newline-framed IPC message without buffering more than `max_bytes`.
/// An oversized frame is drained through its newline so the next request remains
/// aligned on the stream.
async fn read_bounded_line<R>(
    reader: &mut R,
    max_bytes: usize,
) -> std::io::Result<Option<BoundedLine>>
where
    R: tokio::io::AsyncBufRead + Unpin,
{
    let mut bytes = Vec::with_capacity(IPC_LINE_READ_CHUNK_BYTES.min(max_bytes));
    let mut oversized = false;
    loop {
        let available = reader.fill_buf().await?;
        if available.is_empty() {
            if bytes.is_empty() && !oversized {
                return Ok(None);
            }
            if oversized {
                return Ok(Some(BoundedLine::TooLong));
            }
            break;
        }

        let take = available
            .iter()
            .position(|byte| *byte == b'\n')
            .map_or(available.len(), |index| index + 1);
        let content_len = take - usize::from(available[take - 1] == b'\n');
        if !oversized {
            let remaining = max_bytes.saturating_sub(bytes.len());
            if content_len > remaining {
                oversized = true;
                bytes.clear();
            } else {
                bytes.extend_from_slice(&available[..take]);
            }
        }
        let has_newline = available[take - 1] == b'\n';
        reader.consume(take);

        if has_newline {
            if oversized {
                return Ok(Some(BoundedLine::TooLong));
            }
            if bytes.last() == Some(&b'\n') {
                bytes.pop();
            }
            if bytes.last() == Some(&b'\r') {
                bytes.pop();
            }
            return Ok(Some(decode_ipc_line(bytes)));
        }
    }

    Ok(Some(decode_ipc_line(bytes)))
}

fn decode_ipc_line(bytes: Vec<u8>) -> BoundedLine {
    match String::from_utf8(bytes) {
        Ok(line) => BoundedLine::Complete(line),
        Err(_) => BoundedLine::InvalidUtf8,
    }
}

#[cfg(test)]
mod ipc_line_tests {
    use super::{BoundedLine, read_bounded_line};
    use tokio::io::BufReader;

    #[tokio::test]
    async fn bounded_line_reader_accepts_limit_and_crlf() {
        let mut reader = BufReader::new(&b"abcd\r\nnext\n"[..]);
        assert!(
            matches!(read_bounded_line(&mut reader, 5).await.unwrap(), Some(BoundedLine::Complete(line)) if line == "abcd")
        );
        assert!(
            matches!(read_bounded_line(&mut reader, 4).await.unwrap(), Some(BoundedLine::Complete(line)) if line == "next")
        );
        assert!(read_bounded_line(&mut reader, 4).await.unwrap().is_none());
    }

    #[tokio::test]
    async fn oversized_line_is_drained_before_next_request() {
        let mut reader = BufReader::new(&b"12345\nnext\n"[..]);
        assert!(matches!(
            read_bounded_line(&mut reader, 4).await.unwrap(),
            Some(BoundedLine::TooLong)
        ));
        assert!(
            matches!(read_bounded_line(&mut reader, 4).await.unwrap(), Some(BoundedLine::Complete(line)) if line == "next")
        );
    }

    #[tokio::test]
    async fn unterminated_line_at_eof_is_returned() {
        let mut reader = BufReader::new(&b"last"[..]);
        assert!(
            matches!(read_bounded_line(&mut reader, 4).await.unwrap(), Some(BoundedLine::Complete(line)) if line == "last")
        );
        assert!(read_bounded_line(&mut reader, 4).await.unwrap().is_none());
    }

    #[tokio::test]
    async fn invalid_utf8_frame_is_rejected_without_losing_stream_alignment() {
        let mut reader = BufReader::new(&b"\xff\nnext\n"[..]);
        assert!(matches!(
            read_bounded_line(&mut reader, 4).await.unwrap(),
            Some(BoundedLine::InvalidUtf8)
        ));
        assert!(matches!(
            read_bounded_line(&mut reader, 4).await.unwrap(),
            Some(BoundedLine::Complete(line)) if line == "next"
        ));
    }
}

async fn forward_signer_request(
    request: SignerRequest,
    out: &mpsc::UnboundedSender<Outgoing>,
    pending: &PendingSigners,
) {
    let (id, account_id, operation, response) = request.into_parts();
    pending.lock().await.insert(id, response);
    if out
        .send(Outgoing::SignerRequest {
            id,
            account_id,
            operation,
        })
        .is_err()
    {
        if let Some(response) = pending.lock().await.remove(&id) {
            let _ = response.send(Err("NCC signer host is unavailable".into()));
        }
    }
}

async fn dispatch(host: &MarmotHost, method: &str, params: Value) -> Result<Value, String> {
    match method {
        "list_accounts" => {
            serde_json::to_value(host.list_accounts().map_err(display)?).map_err(display)
        }
        "attach_external_signer" => {
            let public_key = string_param(&params, "public_key")?;
            serde_json::to_value(
                host.attach_external_signer(&public_key)
                    .await
                    .map_err(display)?,
            )
            .map_err(display)
        }
        "linked_devices" => {
            let account_ref = string_param(&params, "account_ref")?;
            match host.linked_devices(&account_ref).await {
                Ok(devices) => Ok(json!({
                    "available": true,
                    "devices": devices.into_iter().map(|device| json!({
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
                })),
                Err(error) => {
                    Ok(json!({ "available": false, "devices": [], "error": error.to_string() }))
                }
            }
        }
        "device_link_snapshot"
        | "start_device_link"
        | "confirm_device_link_match"
        | "cancel_device_link" => {
            let account_ref = string_param(&params, "account_ref")?;
            let result = match method {
                "device_link_snapshot" => host.device_link_snapshot(&account_ref).await,
                "start_device_link" => host.start_device_link(&account_ref).await,
                "confirm_device_link_match" => host.confirm_device_link_match(&account_ref).await,
                _ => host.cancel_device_link(&account_ref).await,
            };
            result.map_err(display)
        }
        "link_device" => {
            let account_ref = string_param(&params, "account_ref")?;
            let prompt_id = string_param(&params, "prompt_id")?;
            let label = optional_string_param(&params, "label")?
                .unwrap_or_else(|| "NCC Browser".to_owned());
            let add_to_all_chats = bool_param(&params, "add_to_all_chats")?;
            let bring_history = bool_param(&params, "bring_history")?;
            host.link_device(
                &account_ref,
                &prompt_id,
                label,
                add_to_all_chats,
                bring_history,
            )
            .await
            .map_err(display)
        }
        "decline_device_link" => {
            let account_ref = string_param(&params, "account_ref")?;
            let prompt_id = string_param(&params, "prompt_id")?;
            host.decline_device_link(&account_ref, &prompt_id)
                .await
                .map_err(display)
        }
        "rename_linked_device" => {
            let account_ref = string_param(&params, "account_ref")?;
            let slot_id_hex = string_param(&params, "slot_id_hex")?;
            let label = string_param(&params, "label")?;
            host.rename_linked_device(&account_ref, slot_id_hex, label)
                .await
                .map_err(display)?;
            Ok(json!({ "ok": true }))
        }
        "update_linked_device_settings" => {
            let account_ref = string_param(&params, "account_ref")?;
            let slot_id_hex = string_param(&params, "slot_id_hex")?;
            let add_to_all_chats = optional_bool_param(&params, "add_to_all_chats")?;
            let bring_history = optional_bool_param(&params, "bring_history")?;
            let keep_while_inactive = optional_bool_param(&params, "keep_while_inactive")?;
            host.update_linked_device_settings(
                &account_ref,
                slot_id_hex,
                add_to_all_chats,
                bring_history,
                keep_while_inactive,
            )
            .await
            .map_err(display)?;
            Ok(json!({ "ok": true }))
        }
        "remove_linked_device" => {
            let account_ref = string_param(&params, "account_ref")?;
            let slot_id_hex = string_param(&params, "slot_id_hex")?;
            host.remove_linked_device(&account_ref, slot_id_hex)
                .await
                .map_err(display)?;
            Ok(json!({ "ok": true }))
        }
        "account_overview" => {
            let account_ref = string_param(&params, "account_ref")?;
            serde_json::to_value(host.account_overview(&account_ref).await.map_err(display)?)
                .map_err(display)
        }
        "check_account_relays" => {
            let account_ref = string_param(&params, "account_ref")?;
            host.check_account_relays(&account_ref)
                .await
                .map_err(display)
        }
        "reconnect_account_relay" => {
            let account_ref = string_param(&params, "account_ref")?;
            let url = string_param(&params, "url")?;
            host.reconnect_account_relay(&account_ref, &url)
                .await
                .map_err(display)
        }
        "timeline_messages" => {
            let account_ref = string_param(&params, "account_ref")?;
            let group_id_hex = string_param(&params, "group_id_hex")?;
            let limit = bounded_limit_param(&params, "limit", 100, 200)?;
            let before = optional_u64_param(&params, "before")?;
            let before_message_id = optional_string_param(&params, "before_message_id")?;
            let attachment_type = optional_string_param(&params, "attachment_type")?;
            serde_json::to_value(
                host.timeline_messages(
                    &account_ref,
                    &group_id_hex,
                    limit,
                    before,
                    before_message_id,
                    attachment_type.as_deref(),
                )
                .await
                .map_err(display)?,
            )
            .map_err(display)
        }
        "wait_for_update" => Ok(host.wait_for_update().await),
        "send_text" => {
            let account_ref = string_param(&params, "account_ref")?;
            let group_id_hex = string_param(&params, "group_id_hex")?;
            let content = string_param(&params, "content")?;
            let reply_to_message_id = optional_string_param(&params, "reply_to_message_id")?;
            let tags = optional_string_matrix_param(&params, "tags")?;
            serde_json::to_value(
                host.send_text(
                    &account_ref,
                    &group_id_hex,
                    content,
                    tags,
                    reply_to_message_id,
                )
                .await
                .map_err(display)?,
            )
            .map_err(display)
        }
        "upload_media" => {
            let account_ref = string_param(&params, "account_ref")?;
            let group_id_hex = string_param(&params, "group_id_hex")?;
            let items = params
                .get("attachments")
                .and_then(Value::as_array)
                .ok_or_else(|| "attachments must be an array".to_owned())?;
            let attachments = media_upload_attachments(
                items,
                MAX_COMPANION_MEDIA_BYTES,
                MAX_COMPANION_MEDIA_BASE64_BYTES,
            )?;
            let caption = optional_string_param(&params, "caption")?;
            let tags = optional_string_matrix_param(&params, "tags")?;
            let result = host
                .upload_media(&account_ref, &group_id_hex, attachments, caption, tags)
                .await
                .map_err(display)?;
            Ok(json!({
                "attachments": result.attachments.into_iter().map(|item| json!({
                    "reference": item.reference,
                    "encrypted_size_bytes": item.encrypted_size_bytes
                })).collect::<Vec<_>>(),
                "sent": result.sent
            }))
        }
        "download_media" => {
            let account_ref = string_param(&params, "account_ref")?;
            let group_id_hex = string_param(&params, "group_id_hex")?;
            let source_epoch = params
                .get("source_epoch")
                .and_then(Value::as_u64)
                .ok_or_else(|| "source_epoch must be an unsigned integer".to_owned())?;
            let tag = params
                .get("tag")
                .and_then(Value::as_array)
                .ok_or_else(|| "tag must be an array".to_owned())?
                .iter()
                .map(|value| {
                    value
                        .as_str()
                        .map(str::to_owned)
                        .ok_or_else(|| "tag values must be strings".to_owned())
                })
                .collect::<Result<Vec<_>, _>>()?;
            let result = host
                .download_media(&account_ref, &group_id_hex, tag, source_epoch)
                .await
                .map_err(display)?;
            let mut plaintext = result.plaintext;
            let plaintext_base64 =
                encode_bounded_media_download(&mut plaintext, MAX_COMPANION_MEDIA_BYTES)?;
            Ok(json!({
                "plaintext_base64": plaintext_base64,
                "file_name": result.file_name,
                "media_type": result.media_type,
                "size_bytes": result.size_bytes
            }))
        }
        "update_group_image" => {
            let account_ref = string_param(&params, "account_ref")?;
            let group_id_hex = string_param(&params, "group_id_hex")?;
            let media_type = string_param(&params, "media_type")?;
            let encoded = params
                .get("plaintext_base64")
                .and_then(Value::as_str)
                .ok_or_else(|| "plaintext_base64 is required".to_owned())?;
            let mut plaintext = decode_bounded_group_image(encoded)?;
            validate_group_image_size(&mut plaintext, MAX_GROUP_IMAGE_BYTES)?;
            let result = host
                .update_group_image(&account_ref, &group_id_hex, plaintext, media_type)
                .await
                .map_err(display);
            serde_json::to_value(result?).map_err(display)
        }
        "download_group_image" => {
            let account_ref = string_param(&params, "account_ref")?;
            let group_id_hex = string_param(&params, "group_id_hex")?;
            let mut plaintext = host
                .download_group_image(&account_ref, &group_id_hex)
                .await
                .map_err(display)?;
            if plaintext.len() > MAX_GROUP_IMAGE_BYTES {
                plaintext.fill(0);
                return Err("downloaded group image exceeds the 5 MB limit".into());
            }
            let plaintext_base64 = STANDARD.encode(&plaintext);
            plaintext.fill(0);
            Ok(json!({ "plaintext_base64": plaintext_base64 }))
        }
        "create_group" => {
            let account_ref = string_param(&params, "account_ref")?;
            let name = string_param(&params, "name")?;
            let description = optional_string_param(&params, "description")?.unwrap_or_default();
            let disappearing_message_secs =
                optional_u64_param(&params, "disappearing_message_secs")?.unwrap_or_default();
            let initial_image = match params.get("initial_image") {
                None | Some(Value::Null) => None,
                Some(image) => {
                    let encoded = image
                        .get("plaintext_base64")
                        .and_then(Value::as_str)
                        .ok_or_else(|| "initial image plaintext_base64 is required".to_owned())?;
                    let mut plaintext = decode_bounded_group_image(encoded)?;
                    if plaintext.is_empty() {
                        plaintext.fill(0);
                        return Err("group image must be between 1 byte and 5 MB".into());
                    }
                    let media_type = match string_param(image, "media_type") {
                        Ok(media_type) => media_type,
                        Err(error) => {
                            plaintext.fill(0);
                            return Err(error);
                        }
                    };
                    if !matches!(
                        media_type.as_str(),
                        "image/jpeg" | "image/png" | "image/webp"
                    ) {
                        plaintext.fill(0);
                        return Err("initial group image must be JPEG, PNG, or WebP".into());
                    }
                    let dim = match optional_string_param(image, "dim") {
                        Ok(dim) => dim,
                        Err(error) => {
                            plaintext.fill(0);
                            return Err(error);
                        }
                    };
                    let thumbhash = match optional_string_param(image, "thumbhash") {
                        Ok(thumbhash) => thumbhash,
                        Err(error) => {
                            plaintext.fill(0);
                            return Err(error);
                        }
                    };
                    Some(marmot_app::AppInitialGroupImage {
                        plaintext,
                        media_type,
                        source_url: None,
                        dim,
                        thumbhash,
                    })
                }
            };
            host.create_group(
                &account_ref,
                &name,
                description,
                disappearing_message_secs,
                initial_image,
            )
            .await
            .map_err(display)
        }
        "start_direct_conversation" => {
            let account_ref = string_param(&params, "account_ref")?;
            let peer_account_id = string_param(&params, "peer_account_id")?;
            host.start_direct_conversation(&account_ref, &peer_account_id)
                .await
                .map(|group_id_hex| json!({ "group_id_hex": group_id_hex }))
                .map_err(display)
        }
        "publish_key_package" => {
            let account_ref = string_param(&params, "account_ref")?;
            host.publish_key_package(&account_ref)
                .await
                .map(|key_package_bytes| json!({ "key_package_bytes": key_package_bytes }))
                .map_err(display)
        }
        "create_poll" => {
            let account_ref = string_param(&params, "account_ref")?;
            let group_id_hex = string_param(&params, "group_id_hex")?;
            let question = string_param(&params, "question")?;
            let options = params
                .get("options")
                .and_then(Value::as_array)
                .ok_or_else(|| "options must be an array".to_owned())?
                .iter()
                .map(|value| {
                    value
                        .as_str()
                        .map(str::to_owned)
                        .ok_or_else(|| "poll option values must be strings".to_owned())
                })
                .collect::<Result<Vec<_>, _>>()?;
            if !(2..=10).contains(&options.len()) {
                return Err("a poll must have 2 to 10 options".into());
            }
            let poll_type = match string_param(&params, "poll_type")?.as_str() {
                "multiplechoice" => cgka_traits::PollType::MultipleChoice,
                "singlechoice" => cgka_traits::PollType::SingleChoice,
                _ => return Err("poll_type must be singlechoice or multiplechoice".into()),
            };
            serde_json::to_value(
                host.create_poll(&account_ref, &group_id_hex, question, options, poll_type)
                    .await
                    .map_err(display)?,
            )
            .map_err(display)
        }
        "cast_poll_vote" => {
            let account_ref = string_param(&params, "account_ref")?;
            let group_id_hex = string_param(&params, "group_id_hex")?;
            let poll_event_id = string_param(&params, "poll_event_id")?;
            let option_ids = params
                .get("option_ids")
                .and_then(Value::as_array)
                .ok_or_else(|| "option_ids must be an array".to_owned())?
                .iter()
                .map(|value| {
                    value
                        .as_str()
                        .map(str::to_owned)
                        .ok_or_else(|| "poll option ids must be strings".to_owned())
                })
                .collect::<Result<Vec<_>, _>>()?;
            serde_json::to_value(
                host.cast_poll_vote(&account_ref, &group_id_hex, poll_event_id, option_ids)
                    .await
                    .map_err(display)?,
            )
            .map_err(display)
        }
        "delete_message" => {
            let account_ref = string_param(&params, "account_ref")?;
            let group_id_hex = string_param(&params, "group_id_hex")?;
            let target_message_id = string_param(&params, "target_message_id")?;
            serde_json::to_value(
                host.delete_message(&account_ref, &group_id_hex, &target_message_id)
                    .await
                    .map_err(display)?,
            )
            .map_err(display)
        }
        "discard_failed_send" => {
            let account_ref = string_param(&params, "account_ref")?;
            let group_id_hex = string_param(&params, "group_id_hex")?;
            let message_id_hex = string_param(&params, "message_id_hex")?;
            serde_json::to_value(
                host.discard_failed_send(&account_ref, &group_id_hex, &message_id_hex)
                    .await
                    .map_err(display)?,
            )
            .map_err(display)
        }
        "react_to_message" | "unreact_from_message" => {
            let account_ref = string_param(&params, "account_ref")?;
            let group_id_hex = string_param(&params, "group_id_hex")?;
            let target_message_id = string_param(&params, "target_message_id")?;
            let emoji = string_param(&params, "emoji")?;
            let summary = if method == "react_to_message" {
                host.react_to_message(&account_ref, &group_id_hex, &target_message_id, &emoji)
                    .await
            } else {
                host.unreact_from_message(&account_ref, &group_id_hex, &target_message_id, &emoji)
                    .await
            }
            .map_err(display)?;
            serde_json::to_value(summary).map_err(display)
        }
        "poll_votes" => {
            let account_ref = string_param(&params, "account_ref")?;
            let group_id_hex = string_param(&params, "group_id_hex")?;
            let poll_event_id = string_param(&params, "poll_event_id")?;
            let after = poll_vote_cursor_param(&params)?;
            let limit = bounded_limit_param(&params, "limit", 100, 100)?;
            serde_json::to_value(
                host.poll_votes(&account_ref, &group_id_hex, &poll_event_id, after, limit)
                    .map_err(display)?,
            )
            .map_err(display)
        }
        "chat_action" => {
            let account_ref = string_param(&params, "account_ref")?;
            let group_id_hex = string_param(&params, "group_id_hex")?;
            let action = string_param(&params, "action")?;
            let enabled = match action.as_str() {
                "mark_unread" | "pin" | "mute" | "archive" => bool_param(&params, "enabled")?,
                _ => false,
            };
            let message_id_hex = optional_string_param(&params, "message_id_hex")?;
            host.chat_action(
                &account_ref,
                &group_id_hex,
                &action,
                enabled,
                message_id_hex,
            )
            .await
            .map_err(display)
        }
        "begin_external_signer_onboarding" => {
            let public_key = string_param(&params, "public_key")?;
            let options: OnboardingOptions =
                serde_json::from_value(params.get("options").cloned().unwrap_or_else(|| json!({})))
                    .map_err(display)?;
            serde_json::to_value(
                host.begin_external_signer_onboarding(public_key, options)
                    .await
                    .map_err(display)?,
            )
            .map_err(display)
        }
        "onboarding_snapshot" => {
            let account_ref = string_param(&params, "account_ref")?;
            serde_json::to_value(host.onboarding_snapshot(&account_ref).map_err(display)?)
                .map_err(display)
        }
        "account_inbox_relays" => {
            let account_ref = string_param(&params, "account_ref")?;
            serde_json::to_value(host.account_inbox_relays(&account_ref).map_err(display)?)
                .map_err(display)
        }
        "republish_account_inbox_relays" => {
            let account_ref = string_param(&params, "account_ref")?;
            serde_json::to_value(
                host.republish_account_inbox_relays(&account_ref)
                    .await
                    .map_err(display)?,
            )
            .map_err(display)
        }
        "set_account_inbox_relays" => {
            let account_ref = string_param(&params, "account_ref")?;
            let relays = string_array_param(&params, "relays")?;
            serde_json::to_value(
                host.set_account_inbox_relays(&account_ref, relays)
                    .await
                    .map_err(display)?,
            )
            .map_err(display)
        }
        "group_details" => {
            let account_ref = string_param(&params, "account_ref")?;
            let group_id_hex = string_param(&params, "group_id_hex")?;
            serde_json::to_value(
                host.group_details(&account_ref, &group_id_hex)
                    .await
                    .map_err(display)?,
            )
            .map_err(display)
        }
        "quarantined_groups" => {
            let account_ref = string_param(&params, "account_ref")?;
            serde_json::to_value(
                host.quarantined_groups(&account_ref)
                    .await
                    .map_err(display)?,
            )
            .map_err(display)
        }
        "retry_group_hydration" => {
            let account_ref = string_param(&params, "account_ref")?;
            let group_id_hex = string_param(&params, "group_id_hex")?;
            serde_json::to_value(
                host.retry_group_hydration(&account_ref, &group_id_hex)
                    .await
                    .map_err(display)?,
            )
            .map_err(display)
        }
        "group_member_ids_page" => {
            let account_ref = string_param(&params, "account_ref")?;
            let group_ids = params
                .get("group_ids_hex")
                .and_then(Value::as_array)
                .ok_or_else(|| "group_ids_hex must be an array".to_owned())?
                .iter()
                .map(|value| {
                    value
                        .as_str()
                        .map(str::to_owned)
                        .ok_or_else(|| "group ids must be strings".to_owned())
                })
                .collect::<Result<Vec<_>, _>>()?;
            serde_json::to_value(
                host.group_member_ids_page(&account_ref, &group_ids)
                    .await
                    .map_err(display)?,
            )
            .map_err(display)
        }
        "smart_folder_chat_ids" => {
            let account_ref = string_param(&params, "account_ref")?;
            let filter = params
                .get("filter")
                .ok_or_else(|| "filter is required".to_owned())?;
            serde_json::to_value(
                host.smart_folder_chat_ids(&account_ref, filter)
                    .await
                    .map_err(display)?,
            )
            .map_err(display)
        }
        "update_group_relays" => {
            let account_ref = string_param(&params, "account_ref")?;
            let group_id_hex = string_param(&params, "group_id_hex")?;
            let relays = params
                .get("relays")
                .and_then(Value::as_array)
                .ok_or_else(|| "relays must be an array of wss:// URLs".to_owned())?
                .iter()
                .map(|relay| {
                    relay
                        .as_str()
                        .map(str::to_owned)
                        .ok_or_else(|| "relays must be an array of wss:// URLs".to_owned())
                })
                .collect::<Result<Vec<_>, _>>()?;
            serde_json::to_value(
                host.update_group_relays(&account_ref, &group_id_hex, relays)
                    .await
                    .map_err(display)?,
            )
            .map_err(display)
        }
        "enable_group_media" => {
            let account_ref = string_param(&params, "account_ref")?;
            let group_id_hex = string_param(&params, "group_id_hex")?;
            let servers = params
                .get("servers")
                .and_then(Value::as_array)
                .ok_or_else(|| "servers must be an array of HTTPS Blossom URLs".to_owned())?
                .iter()
                .map(|server| {
                    server
                        .as_str()
                        .map(str::to_owned)
                        .ok_or_else(|| "servers must be an array of HTTPS Blossom URLs".to_owned())
                })
                .collect::<Result<Vec<_>, _>>()?;
            serde_json::to_value(
                host.enable_group_media(&account_ref, &group_id_hex, servers)
                    .await
                    .map_err(display)?,
            )
            .map_err(display)
        }
        "update_group_profile" => {
            let account_ref = string_param(&params, "account_ref")?;
            let group_id_hex = string_param(&params, "group_id_hex")?;
            let name = string_param(&params, "name")?;
            let description = string_param(&params, "description")?;
            serde_json::to_value(
                host.update_group_profile(&account_ref, &group_id_hex, name, description)
                    .await
                    .map_err(display)?,
            )
            .map_err(display)
        }
        "update_message_retention" => {
            let account_ref = string_param(&params, "account_ref")?;
            let group_id_hex = string_param(&params, "group_id_hex")?;
            let disappearing_message_secs = params
                .get("disappearing_message_secs")
                .and_then(Value::as_u64)
                .ok_or_else(|| {
                    "disappearing_message_secs must be an unsigned integer".to_owned()
                })?;
            serde_json::to_value(
                host.update_message_retention(
                    &account_ref,
                    &group_id_hex,
                    disappearing_message_secs,
                )
                .await
                .map_err(display)?,
            )
            .map_err(display)
        }
        "remove_group_member" => {
            let account_ref = string_param(&params, "account_ref")?;
            let group_id_hex = string_param(&params, "group_id_hex")?;
            let member_id_hex = string_param(&params, "member_id_hex")?;
            serde_json::to_value(
                host.remove_group_member(&account_ref, &group_id_hex, member_id_hex)
                    .await
                    .map_err(display)?,
            )
            .map_err(display)
        }
        "set_group_member_admin" => {
            let account_ref = string_param(&params, "account_ref")?;
            let group_id_hex = string_param(&params, "group_id_hex")?;
            let member_id_hex = string_param(&params, "member_id_hex")?;
            let is_admin = params
                .get("is_admin")
                .and_then(Value::as_bool)
                .ok_or_else(|| "is_admin must be a boolean".to_owned())?;
            serde_json::to_value(
                host.set_group_member_admin(&account_ref, &group_id_hex, &member_id_hex, is_admin)
                    .await
                    .map_err(display)?,
            )
            .map_err(display)
        }
        "invite_group_members" => {
            let account_ref = string_param(&params, "account_ref")?;
            let group_id_hex = string_param(&params, "group_id_hex")?;
            let member_ids_hex = string_array_param(&params, "member_ids_hex")?;
            if member_ids_hex.is_empty() {
                return Err("member_ids_hex must contain at least one recipient".into());
            }
            let initial_admin_ids_hex =
                optional_string_array_param(&params, "initial_admin_ids_hex")?;
            host.invite_group_members(
                &account_ref,
                &group_id_hex,
                member_ids_hex,
                initial_admin_ids_hex,
            )
            .await
            .map_err(display)
        }
        "group_invite_deliveries" => {
            let account_ref = string_param(&params, "account_ref")?;
            let group_id_hex = string_param(&params, "group_id_hex")?;
            host.group_invite_deliveries(&account_ref, &group_id_hex)
                .await
                .map_err(display)
        }
        "all_invite_deliveries" => {
            let account_ref = string_param(&params, "account_ref")?;
            host.all_invite_deliveries(&account_ref)
                .await
                .map_err(display)
        }
        "pending_welcome_deliveries" => {
            let account_ref = string_param(&params, "account_ref")?;
            host.pending_welcome_deliveries(&account_ref)
                .await
                .map_err(display)
        }
        "redeliver_welcome" => {
            let account_ref = string_param(&params, "account_ref")?;
            let message_id_hex = string_param(&params, "message_id_hex")?;
            serde_json::to_value(
                host.redeliver_welcome(&account_ref, &message_id_hex)
                    .await
                    .map_err(display)?,
            )
            .map_err(display)
        }
        "run_onboarding" => {
            let account_ref = string_param(&params, "account_ref")?;
            let public_key = string_param(&params, "public_key")?;
            let snapshot = run_with_timeout(
                host.run_onboarding(&account_ref, public_key),
                ONBOARDING_RUN_TIMEOUT,
            )
            .await?;
            serde_json::to_value(snapshot).map_err(display)
        }
        "acknowledge_onboarding_single_device" => {
            let account_ref = string_param(&params, "account_ref")?;
            let revision = params
                .get("revision")
                .and_then(Value::as_u64)
                .ok_or_else(|| "revision must be a nonnegative integer".to_owned())?;
            let recovery_epoch = optional_string_param(&params, "recovery_epoch")?;
            serde_json::to_value(
                host.acknowledge_onboarding_single_device(&account_ref, revision, recovery_epoch)
                    .await
                    .map_err(display)?,
            )
            .map_err(display)
        }
        "onboarding_action" => {
            let account_ref = string_param(&params, "account_ref")?;
            let action = string_param(&params, "action")?;
            let step = string_param(&params, "step")?;
            let revision = params
                .get("revision")
                .and_then(Value::as_u64)
                .ok_or_else(|| "revision must be a nonnegative integer".to_owned())?;
            let recovery_epoch = optional_string_param(&params, "recovery_epoch")?;
            let edit = params.get("edit").cloned();
            serde_json::to_value(
                host.onboarding_action(
                    &account_ref,
                    &action,
                    &step,
                    revision,
                    recovery_epoch,
                    edit,
                )
                .await
                .map_err(display)?,
            )
            .map_err(display)
        }
        "cancel_onboarding" => {
            let account_ref = string_param(&params, "account_ref")?;
            host.cancel_onboarding(&account_ref)
                .await
                .map_err(display)?;
            Ok(Value::Null)
        }
        _ => Err("unknown Marmot host method".into()),
    }
}

fn media_upload_attachments(
    items: &[Value],
    max_plaintext_bytes: usize,
    max_encoded_bytes: usize,
) -> Result<Vec<marmot_app::MediaUploadAttachmentRequest>, String> {
    let mut attachments = Vec::with_capacity(items.len().min(MAX_MEDIA_UPLOAD_ATTACHMENTS));
    media_upload_attachments_into(
        items,
        max_plaintext_bytes,
        max_encoded_bytes,
        &mut attachments,
    )?;
    Ok(attachments)
}

fn media_upload_attachments_into(
    items: &[Value],
    max_plaintext_bytes: usize,
    max_encoded_bytes: usize,
    attachments: &mut Vec<marmot_app::MediaUploadAttachmentRequest>,
) -> Result<(), String> {
    let result = (|| {
        if items.is_empty() || items.len() > MAX_MEDIA_UPLOAD_ATTACHMENTS {
            return Err("media upload requires 1 to 10 attachments".into());
        }
        let mut encoded_total = 0usize;
        let mut plaintext_total = 0usize;
        for item in items {
            let file_name = item
                .get("file_name")
                .and_then(Value::as_str)
                .ok_or_else(|| "attachment file_name is required".to_owned())?;
            validate_media_upload_file_name(file_name)?;
            let media_type = item
                .get("media_type")
                .and_then(Value::as_str)
                .ok_or_else(|| "attachment media_type is required".to_owned())?;
            let encoded = item
                .get("plaintext_base64")
                .and_then(Value::as_str)
                .ok_or_else(|| "attachment plaintext_base64 is required".to_owned())?;
            let dim = optional_string_param(item, "dim")?;
            let thumbhash = optional_string_param(item, "thumbhash")?;
            encoded_total = encoded_total.saturating_add(encoded.len());
            if encoded_total > max_encoded_bytes {
                return Err("media upload exceeds the 25 MB aggregate limit".into());
            }
            let mut plaintext = STANDARD.decode(encoded).map_err(display)?;
            if plaintext.is_empty() {
                plaintext.fill(0);
                return Err("empty attachments cannot be sent".into());
            }
            plaintext_total = add_media_upload_plaintext_bytes(
                &mut plaintext,
                plaintext_total,
                max_plaintext_bytes,
            )?;
            attachments.push(marmot_app::MediaUploadAttachmentRequest {
                file_name: file_name.to_owned(),
                media_type: media_type.to_owned(),
                plaintext,
                dim,
                thumbhash,
            });
        }
        Ok(())
    })();
    if result.is_err() {
        for attachment in attachments {
            attachment.plaintext.fill(0);
        }
    }
    result
}

fn validate_media_upload_file_name(file_name: &str) -> Result<(), String> {
    if file_name.is_empty() || file_name.len() > 255 || file_name.contains('\0') {
        return Err("media file name must be 1..255 UTF-8 bytes and contain no NUL".into());
    }
    Ok(())
}

fn encode_bounded_media_download(plaintext: &mut [u8], max_bytes: usize) -> Result<String, String> {
    if plaintext.len() > max_bytes {
        plaintext.fill(0);
        return Err("downloaded attachment exceeds the 25 MB limit".into());
    }
    let encoded = STANDARD.encode(&*plaintext);
    plaintext.fill(0);
    Ok(encoded)
}

fn add_media_upload_plaintext_bytes(
    plaintext: &mut [u8],
    total_bytes: usize,
    max_bytes: usize,
) -> Result<usize, String> {
    let next_total = total_bytes.saturating_add(plaintext.len());
    if next_total > max_bytes {
        plaintext.fill(0);
        Err("media upload exceeds the 25 MB aggregate limit".into())
    } else {
        Ok(next_total)
    }
}

fn string_param(params: &Value, name: &str) -> Result<String, String> {
    params
        .get(name)
        .and_then(Value::as_str)
        .map(str::to_owned)
        .ok_or_else(|| format!("missing string parameter: {name}"))
}

fn decode_bounded_group_image(encoded: &str) -> Result<Vec<u8>, String> {
    if encoded.len() > MAX_GROUP_IMAGE_BASE64_BYTES {
        return Err("group image exceeds the 5 MB limit".into());
    }
    let mut plaintext = STANDARD.decode(encoded).map_err(display)?;
    if plaintext.len() > MAX_GROUP_IMAGE_BYTES {
        plaintext.fill(0);
        return Err("group image exceeds the 5 MB limit".into());
    }
    Ok(plaintext)
}

fn validate_group_image_size(plaintext: &mut [u8], max_bytes: usize) -> Result<(), String> {
    if plaintext.len() > max_bytes {
        plaintext.fill(0);
        Err("group image exceeds the 5 MB limit".into())
    } else {
        Ok(())
    }
}

fn bool_param(params: &Value, name: &str) -> Result<bool, String> {
    params
        .get(name)
        .and_then(Value::as_bool)
        .ok_or_else(|| format!("missing boolean parameter: {name}"))
}

fn optional_bool_param(params: &Value, name: &str) -> Result<Option<bool>, String> {
    match params.get(name) {
        None | Some(Value::Null) => Ok(None),
        Some(value) => value
            .as_bool()
            .map(Some)
            .ok_or_else(|| format!("{name} must be a boolean")),
    }
}

fn optional_u64_param(params: &Value, name: &str) -> Result<Option<u64>, String> {
    match params.get(name) {
        None | Some(Value::Null) => Ok(None),
        Some(value) => value
            .as_u64()
            .map(Some)
            .ok_or_else(|| format!("{name} must be an unsigned integer")),
    }
}

fn optional_string_param(params: &Value, name: &str) -> Result<Option<String>, String> {
    match params.get(name) {
        None | Some(Value::Null) => Ok(None),
        Some(value) => value
            .as_str()
            .map(str::to_owned)
            .map(Some)
            .ok_or_else(|| format!("{name} must be a string")),
    }
}

fn bounded_limit_param(
    params: &Value,
    name: &str,
    default: u64,
    maximum: u64,
) -> Result<usize, String> {
    Ok(optional_u64_param(params, name)?
        .unwrap_or(default)
        .clamp(1, maximum) as usize)
}

fn poll_vote_cursor_param(params: &Value) -> Result<Option<(u64, String)>, String> {
    let after_voted_at = optional_u64_param(params, "after_voted_at")?;
    let after_voter = optional_string_param(params, "after_voter")?;
    match (after_voted_at, after_voter) {
        (Some(voted_at), Some(voter))
            if voter.len() == 64 && voter.bytes().all(|byte| byte.is_ascii_hexdigit()) =>
        {
            Ok(Some((voted_at, voter)))
        }
        (Some(_), Some(_)) => Err("after_voter must be a 64-character hex public key".into()),
        (None, None) => Ok(None),
        _ => Err("poll vote cursor requires both after_voted_at and after_voter".into()),
    }
}

fn string_array_param(params: &Value, name: &str) -> Result<Vec<String>, String> {
    let values = params
        .get(name)
        .and_then(Value::as_array)
        .ok_or_else(|| format!("missing array parameter: {name}"))?;
    values
        .iter()
        .enumerate()
        .map(|(index, value)| {
            value
                .as_str()
                .map(str::to_owned)
                .ok_or_else(|| format!("{name}[{index}] must be a string"))
        })
        .collect()
}

fn optional_string_array_param(params: &Value, name: &str) -> Result<Vec<String>, String> {
    match params.get(name) {
        None | Some(Value::Null) => Ok(Vec::new()),
        Some(_) => string_array_param(params, name),
    }
}

fn optional_string_matrix_param(params: &Value, name: &str) -> Result<Vec<Vec<String>>, String> {
    match params.get(name) {
        None | Some(Value::Null) => Ok(Vec::new()),
        Some(Value::Array(rows)) => rows
            .iter()
            .enumerate()
            .map(|(row_index, row)| {
                row.as_array()
                    .ok_or_else(|| format!("{name}[{row_index}] must be an array"))?
                    .iter()
                    .enumerate()
                    .map(|(column_index, value)| {
                        value.as_str().map(str::to_owned).ok_or_else(|| {
                            format!("{name}[{row_index}][{column_index}] must be a string")
                        })
                    })
                    .collect()
            })
            .collect(),
        Some(_) => Err(format!("{name} must be an array")),
    }
}

fn display(error: impl std::fmt::Display) -> String {
    error.to_string()
}

async fn run_with_timeout<F, T, E>(future: F, duration: Duration) -> Result<T, String>
where
    F: Future<Output = Result<T, E>>,
    E: std::fmt::Display,
{
    tokio::time::timeout(duration, future)
        .await
        .map_err(|_| "MarmotApp onboarding check timed out; retry it from Settings.".to_owned())?
        .map_err(display)
}

#[cfg(test)]
mod tests {
    use super::{
        MAX_COMPANION_MEDIA_BASE64_BYTES, MAX_COMPANION_MEDIA_BYTES,
        add_media_upload_plaintext_bytes, bool_param, bounded_limit_param,
        decode_bounded_group_image, encode_bounded_media_download, media_upload_attachments,
        media_upload_attachments_into, optional_bool_param, optional_string_array_param,
        optional_string_matrix_param, optional_string_param, optional_u64_param,
        poll_vote_cursor_param, run_with_timeout, string_array_param, string_param,
        validate_group_image_size,
    };
    use base64::{Engine as _, engine::general_purpose::STANDARD};
    use serde_json::json;
    use std::time::Duration;

    #[tokio::test]
    async fn onboarding_check_timeout_returns_a_retryable_error() {
        let result = run_with_timeout(
            std::future::pending::<Result<(), String>>(),
            Duration::from_millis(1),
        )
        .await;
        assert_eq!(
            result.unwrap_err(),
            "MarmotApp onboarding check timed out; retry it from Settings."
        );
    }

    #[tokio::test]
    async fn onboarding_check_preserves_a_completed_result() {
        assert_eq!(
            run_with_timeout(async { Ok::<_, String>(42) }, Duration::from_secs(1)).await,
            Ok(42)
        );
    }

    #[test]
    fn invitation_recipient_arrays_reject_malformed_entries() {
        assert_eq!(
            string_array_param(&json!({ "member_ids_hex": ["a", "b"] }), "member_ids_hex").unwrap(),
            vec!["a".to_owned(), "b".to_owned()]
        );
        assert_eq!(
            string_array_param(&json!({ "member_ids_hex": ["a", null] }), "member_ids_hex")
                .unwrap_err(),
            "member_ids_hex[1] must be a string"
        );
        assert!(string_array_param(&json!({}), "member_ids_hex").is_err());
        assert!(string_array_param(&json!({ "relays": ["wss://relay.example", 1] }), "relays").is_err());
        assert!(string_array_param(&json!({}), "relays").is_err());
        assert_eq!(
            optional_string_array_param(&json!({}), "initial_admin_ids_hex").unwrap(),
            Vec::<String>::new()
        );
        assert!(
            optional_string_array_param(
                &json!({ "initial_admin_ids_hex": ["admin", 3] }),
                "initial_admin_ids_hex"
            )
            .is_err()
        );
    }

    #[test]
    fn chat_action_boolean_parameters_reject_missing_or_malformed_values() {
        assert_eq!(bool_param(&json!({ "enabled": true }), "enabled"), Ok(true));
        assert_eq!(
            bool_param(&json!({ "enabled": false }), "enabled"),
            Ok(false)
        );
        assert_eq!(
            bool_param(&json!({}), "enabled").unwrap_err(),
            "missing boolean parameter: enabled"
        );
        assert!(bool_param(&json!({ "enabled": "false" }), "enabled").is_err());
        assert!(bool_param(&json!({ "enabled": null }), "enabled").is_err());
    }

    #[test]
    fn pagination_inputs_reject_malformed_values_without_dropping_cursors() {
        assert_eq!(optional_u64_param(&json!({}), "before"), Ok(None));
        assert_eq!(
            optional_u64_param(&json!({ "before": null }), "before"),
            Ok(None)
        );
        assert_eq!(
            optional_u64_param(&json!({ "before": 42 }), "before"),
            Ok(Some(42))
        );
        assert!(optional_u64_param(&json!({ "before": "42" }), "before").is_err());
        assert_eq!(
            optional_string_param(&json!({}), "before_message_id"),
            Ok(None)
        );
        assert_eq!(
            optional_string_param(&json!({ "cursor": "abc" }), "cursor"),
            Ok(Some("abc".to_owned()))
        );
        assert_eq!(
            optional_string_param(&json!({ "recovery_epoch": null }), "recovery_epoch"),
            Ok(None)
        );
        assert!(
            optional_string_param(&json!({ "recovery_epoch": false }), "recovery_epoch").is_err()
        );
        assert!(optional_string_param(&json!({ "cursor": 42 }), "cursor").is_err());
        assert_eq!(bounded_limit_param(&json!({}), "limit", 100, 200), Ok(100));
        assert_eq!(
            bounded_limit_param(&json!({ "limit": 999 }), "limit", 100, 200),
            Ok(200)
        );
        assert_eq!(
            bounded_limit_param(&json!({ "limit": 999 }), "limit", 100, 100),
            Ok(100)
        );
        assert!(bounded_limit_param(&json!({ "limit": "10" }), "limit", 100, 200).is_err());
    }

    #[test]
    fn poll_vote_cursor_requires_a_complete_timestamp_and_hex_pubkey_pair() {
        let voter = "ab".repeat(32);
        assert_eq!(poll_vote_cursor_param(&json!({})), Ok(None));
        assert_eq!(
            poll_vote_cursor_param(&json!({ "after_voted_at": 42, "after_voter": voter })),
            Ok(Some((42, "ab".repeat(32))))
        );
        assert!(poll_vote_cursor_param(&json!({ "after_voted_at": 42 })).is_err());
        assert!(poll_vote_cursor_param(&json!({ "after_voter": "ab".repeat(32) })).is_err());
        assert!(
            poll_vote_cursor_param(&json!({ "after_voted_at": 42, "after_voter": "not-hex" }))
                .is_err()
        );
        assert!(
            poll_vote_cursor_param(
                &json!({ "after_voted_at": 42, "after_voter": "ab".repeat(31) })
            )
            .is_err()
        );
    }

    #[test]
    fn device_link_choices_and_message_tags_reject_malformed_types() {
        assert_eq!(optional_bool_param(&json!({}), "bring_history"), Ok(None));
        assert_eq!(
            optional_bool_param(&json!({ "bring_history": false }), "bring_history"),
            Ok(Some(false))
        );
        assert!(
            optional_bool_param(&json!({ "bring_history": "false" }), "bring_history").is_err()
        );
        assert_eq!(
            optional_string_matrix_param(&json!({}), "tags"),
            Ok(Vec::<Vec<String>>::new())
        );
        assert_eq!(
            optional_string_matrix_param(&json!({ "tags": [["p", "abc"]] }), "tags"),
            Ok(vec![vec!["p".to_owned(), "abc".to_owned()]])
        );
        assert!(optional_string_matrix_param(&json!({ "tags": ["p"] }), "tags").is_err());
        assert!(optional_string_matrix_param(&json!({ "tags": [["p", 42]] }), "tags").is_err());
    }

    #[test]
    fn group_image_media_type_requires_a_string_but_allows_explicit_clear() {
        assert_eq!(
            string_param(&json!({ "media_type": "image/png" }), "media_type"),
            Ok("image/png".to_owned())
        );
        assert_eq!(
            string_param(&json!({ "media_type": "" }), "media_type"),
            Ok(String::new())
        );
        assert!(string_param(&json!({}), "media_type").is_err());
        assert!(string_param(&json!({ "media_type": false }), "media_type").is_err());
    }

    #[test]
    fn group_image_decode_zeroizes_oversized_plaintext() {
        let mut plaintext = STANDARD.decode("AQID").unwrap();
        assert!(validate_group_image_size(&mut plaintext, 2).is_err());
        assert_eq!(plaintext, [0, 0, 0]);
        assert_eq!(decode_bounded_group_image("AQID").unwrap(), [1, 2, 3]);
        assert!(decode_bounded_group_image("!").is_err());
    }

    #[test]
    fn media_upload_parser_preserves_image_video_audio_and_file_metadata() {
        let items = json!([
            { "file_name": "image.png", "media_type": "image/png", "plaintext_base64": "AQI=", "dim": "2x1" },
            { "file_name": "clip.webm", "media_type": "video/webm", "plaintext_base64": "AwQ=", "thumbhash": "hash" },
            { "file_name": "voice.ogg", "media_type": "audio/ogg", "plaintext_base64": "BQY=" },
            { "file_name": "archive.bin", "media_type": "application/octet-stream", "plaintext_base64": "Bwg=" }
        ]);
        let attachments = media_upload_attachments(items.as_array().unwrap(), 16, 64).unwrap();
        assert_eq!(attachments.len(), 4);
        assert_eq!(attachments[0].file_name, "image.png");
        assert_eq!(attachments[0].media_type, "image/png");
        assert_eq!(attachments[0].plaintext, [1, 2]);
        assert_eq!(attachments[0].dim.as_deref(), Some("2x1"));
        assert_eq!(attachments[1].media_type, "video/webm");
        assert_eq!(attachments[1].thumbhash.as_deref(), Some("hash"));
        assert_eq!(attachments[2].media_type, "audio/ogg");
        assert_eq!(attachments[3].media_type, "application/octet-stream");
    }

    #[test]
    fn media_upload_parser_rejects_bad_counts_fields_base64_and_budgets() {
        assert_eq!(
            media_upload_attachments(&[], 16, 64).unwrap_err(),
            "media upload requires 1 to 10 attachments"
        );
        let too_many = vec![json!(null); 11];
        assert_eq!(
            media_upload_attachments(&too_many, 16, 64).unwrap_err(),
            "media upload requires 1 to 10 attachments"
        );
        let valid = json!({ "file_name": "a.bin", "media_type": "application/octet-stream", "plaintext_base64": "AQID" });
        assert!(
            media_upload_attachments(&[json!(null)], 16, 64)
                .unwrap_err()
                .contains("file_name")
        );
        let missing_media = json!({ "file_name": "a.bin", "plaintext_base64": "AQID" });
        assert!(
            media_upload_attachments(&[missing_media], 16, 64)
                .unwrap_err()
                .contains("media_type")
        );
        let malformed_base64 = json!({ "file_name": "a.bin", "media_type": "application/octet-stream", "plaintext_base64": "!" });
        assert!(media_upload_attachments(&[malformed_base64], 16, 64).is_err());
        assert!(
            media_upload_attachments(&[valid.clone()], 2, 64)
                .unwrap_err()
                .contains("25 MB aggregate limit")
        );
        assert!(
            media_upload_attachments(&[valid], 16, 3)
                .unwrap_err()
                .contains("25 MB aggregate limit")
        );
        let wrong_optional = json!({ "file_name": "a.bin", "media_type": "application/octet-stream", "plaintext_base64": "AQ==", "dim": false });
        assert!(
            media_upload_attachments(&[wrong_optional], 16, 64)
                .unwrap_err()
                .contains("dim must be a string")
        );
        let empty = json!({ "file_name": "empty.bin", "media_type": "application/octet-stream", "plaintext_base64": "" });
        assert_eq!(
            media_upload_attachments(&[empty], 16, 64).unwrap_err(),
            "empty attachments cannot be sent"
        );
    }

    #[test]
    fn empty_media_upload_zeroizes_previously_decoded_attachments() {
        let items = json!([
            { "file_name": "a.bin", "media_type": "application/octet-stream", "plaintext_base64": "AQID" },
            { "file_name": "empty.bin", "media_type": "application/octet-stream", "plaintext_base64": "" }
        ]);
        let mut attachments = Vec::new();
        assert!(
            media_upload_attachments_into(
                items.as_array().unwrap(),
                MAX_COMPANION_MEDIA_BYTES,
                MAX_COMPANION_MEDIA_BASE64_BYTES,
                &mut attachments
            )
            .unwrap_err()
            .contains("empty attachments")
        );
        assert_eq!(attachments.len(), 1);
        assert_eq!(attachments[0].plaintext, [0, 0, 0]);
    }

    #[test]
    fn rejects_invalid_file_names_before_decoding_and_clears_prior_plaintext() {
        let items = json!([{
            "file_name": "x".repeat(256),
            "media_type": "application/octet-stream",
            "plaintext_base64": "!"
        }]);
        let mut accepted = vec![marmot_app::MediaUploadAttachmentRequest {
            file_name: "accepted.bin".into(),
            media_type: "application/octet-stream".into(),
            plaintext: vec![1, 2, 3],
            dim: None,
            thumbhash: None,
        }];

        let error = media_upload_attachments_into(
            items.as_array().unwrap(),
            MAX_COMPANION_MEDIA_BYTES,
            MAX_COMPANION_MEDIA_BASE64_BYTES,
            &mut accepted,
        )
        .unwrap_err();

        assert!(error.contains("1..255 UTF-8 bytes"));
        assert_eq!(accepted[0].plaintext, vec![0, 0, 0]);
    }

    #[test]
    fn rejected_media_upload_batch_zeroizes_previously_decoded_attachments() {
        let items = json!([
            { "file_name": "a.bin", "media_type": "application/octet-stream", "plaintext_base64": "AQID" },
            { "file_name": "b.bin", "plaintext_base64": "BAUG" }
        ]);
        let mut attachments = Vec::new();
        assert!(
            media_upload_attachments_into(
                items.as_array().unwrap(),
                MAX_COMPANION_MEDIA_BYTES,
                MAX_COMPANION_MEDIA_BASE64_BYTES,
                &mut attachments
            )
            .is_err()
        );
        assert_eq!(attachments.len(), 1);
        assert_eq!(attachments[0].plaintext, [0, 0, 0]);
    }

    #[test]
    fn media_upload_batch_limit_zeroizes_current_and_prior_plaintext() {
        let mut current = [3, 4];
        assert!(add_media_upload_plaintext_bytes(&mut current, 2, 3).is_err());
        assert_eq!(current, [0, 0]);

        let items = json!([
            { "file_name": "a.bin", "media_type": "application/octet-stream", "plaintext_base64": "AQI=" },
            { "file_name": "b.bin", "media_type": "application/octet-stream", "plaintext_base64": "AwQ=" }
        ]);
        let mut attachments = Vec::new();
        assert!(
            media_upload_attachments_into(
                items.as_array().unwrap(),
                3,
                MAX_COMPANION_MEDIA_BASE64_BYTES,
                &mut attachments
            )
            .is_err()
        );
        assert_eq!(attachments.len(), 1);
        assert_eq!(attachments[0].plaintext, [0, 0]);
    }

    #[test]
    fn production_media_upload_limit_accepts_exact_boundary_and_rejects_one_byte_over() {
        let exact = vec![0x5a; MAX_COMPANION_MEDIA_BYTES];
        let exact_items = [json!({
            "file_name": "boundary.bin",
            "media_type": "application/octet-stream",
            "plaintext_base64": STANDARD.encode(&exact),
        })];
        let mut exact_attachments = Vec::new();
        media_upload_attachments_into(
            &exact_items,
            MAX_COMPANION_MEDIA_BYTES,
            MAX_COMPANION_MEDIA_BASE64_BYTES,
            &mut exact_attachments,
        )
        .unwrap();
        assert_eq!(exact_attachments.len(), 1);
        assert_eq!(
            exact_attachments[0].plaintext.len(),
            MAX_COMPANION_MEDIA_BYTES
        );
        assert_eq!(exact_attachments[0].plaintext[0], 0x5a);
        assert_eq!(*exact_attachments[0].plaintext.last().unwrap(), 0x5a);
        drop(exact_attachments);
        drop(exact_items);
        drop(exact);

        let oversized = vec![0x6b; MAX_COMPANION_MEDIA_BYTES + 1];
        let oversized_items = [json!({
            "file_name": "oversized.bin",
            "media_type": "application/octet-stream",
            "plaintext_base64": STANDARD.encode(&oversized),
        })];
        let mut oversized_attachments = Vec::new();
        let error = media_upload_attachments_into(
            &oversized_items,
            MAX_COMPANION_MEDIA_BYTES,
            MAX_COMPANION_MEDIA_BASE64_BYTES,
            &mut oversized_attachments,
        )
        .unwrap_err();
        assert!(error.contains("25 MB aggregate limit"));
        assert!(oversized_attachments.is_empty());
        drop(oversized_items);
        drop(oversized);

        let mut exact_download = vec![0x7c; MAX_COMPANION_MEDIA_BYTES];
        let encoded_download =
            encode_bounded_media_download(&mut exact_download, MAX_COMPANION_MEDIA_BYTES).unwrap();
        assert!(exact_download.iter().all(|byte| *byte == 0));
        assert_eq!(
            encoded_download.len(),
            MAX_COMPANION_MEDIA_BYTES.div_ceil(3) * 4
        );
        drop(encoded_download);

        let mut oversized_download = vec![0x2d; MAX_COMPANION_MEDIA_BYTES + 1];
        let error =
            encode_bounded_media_download(&mut oversized_download, MAX_COMPANION_MEDIA_BYTES)
                .unwrap_err();
        assert!(error.contains("25 MB limit"));
        assert!(oversized_download.iter().all(|byte| *byte == 0));
    }

    #[test]
    fn media_download_zeroizes_plaintext_after_encoding_or_size_rejection() {
        let mut plaintext = [1, 2, 3];
        assert_eq!(
            encode_bounded_media_download(&mut plaintext, 3).unwrap(),
            "AQID"
        );
        assert_eq!(plaintext, [0, 0, 0]);

        let mut oversized = [4, 5, 6];
        assert_eq!(
            encode_bounded_media_download(&mut oversized, 2).unwrap_err(),
            "downloaded attachment exceeds the 25 MB limit"
        );
        assert_eq!(oversized, [0, 0, 0]);
    }
}
