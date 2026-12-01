/** Summarize addressed gift wraps without retaining or exposing their payloads. */
export function summarizeInboxGiftWraps(events, recipientPubkey) {
  const recipient = String(recipientPubkey || '').toLowerCase()
  if (!/^[0-9a-f]{64}$/.test(recipient)) return { count: 0, latestCreatedAt: null }
  let count = 0
  let latestCreatedAt = null
  for (const event of events || []) {
    if (event?.kind !== 1059 || !Array.isArray(event.tags)) continue
    if (!event.tags.some(tag => tag?.[0] === 'p' && String(tag[1] || '').toLowerCase() === recipient)) continue
    if (!Number.isSafeInteger(event.created_at) || event.created_at < 0) continue
    count += 1
    latestCreatedAt = latestCreatedAt === null ? event.created_at : Math.max(latestCreatedAt, event.created_at)
  }
  return { count, latestCreatedAt }
}
