/** Consume downloaded plaintext only while its account/chat still owns the view. */
export async function consumeMediaDownloadResults(results, {
  isCurrent = () => true,
  onReady = () => true
} = {}) {
  if (typeof isCurrent !== 'function' || typeof onReady !== 'function') {
    throw new TypeError('Media-download lifecycle callbacks must be functions.')
  }
  const rows = Array.isArray(results) ? results : []
  let failed = 0
  let stale = false
  try {
    for (const [index, result] of rows.entries()) {
      if (!isCurrent()) { stale = true; break }
      if (result?.status !== 'ready') { failed += 1; continue }
      if (await onReady(result, index) === false) failed += 1
    }
    return { failed, stale }
  } finally {
    for (const result of rows) result?.data?.fill?.(0)
  }
}
