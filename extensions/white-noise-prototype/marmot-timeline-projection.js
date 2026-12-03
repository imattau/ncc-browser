export function projectMarmotTimelineRow(row) {
  return {
    id: row.message_id_hex,
    pubkey: row.sender,
    kind: row.kind,
    content: row.plaintext,
    tags: row.tags || [],
    created_at: row.timeline_at,
    source_epoch: row.source_epoch,
    sticker: row.sticker || null,
    retention_expires_at: row.retention_expires_at,
    deleted: row.deleted,
    invalidated: Boolean(row.invalidation_status),
    invalidationStatus: row.invalidation_status || null,
    marmotReactions: row.reactions || null,
    marmotPoll: row.poll || null
  }
}
