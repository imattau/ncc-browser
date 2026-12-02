const MARMOT_ACCEPT_DISPOSITIONS = new Set([
  'published',
  'accepted_pending',
  'completion_unknown'
])

/** Treat missing or future Rust outcomes as unresolved instead of success. */
export function normalizeMarmotAcceptDisposition(value) {
  return MARMOT_ACCEPT_DISPOSITIONS.has(value) ? value : 'completion_unknown'
}
