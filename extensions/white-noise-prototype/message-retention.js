export function isWithinMessageRetention(message, retentionSeconds, now = Math.floor(Date.now() / 1000)) {
  const retention = Number(retentionSeconds)
  const createdAt = message?.created_at
  return !Number.isSafeInteger(retention) || retention <= 0 || !Number.isSafeInteger(createdAt) || createdAt + retention > now
}

export function retainTimelineRows(rows, now = Math.floor(Date.now() / 1000)) {
  return rows.filter(row => !Number.isSafeInteger(row.retention_expires_at) || row.retention_expires_at > now)
}

export function nextTimelineExpiry(rows, now = Math.floor(Date.now() / 1000)) {
  let next = Infinity
  for (const row of rows) {
    const expiresAt = row.retention_expires_at
    if (Number.isSafeInteger(expiresAt) && expiresAt > now && expiresAt < next) next = expiresAt
  }
  return next
}
