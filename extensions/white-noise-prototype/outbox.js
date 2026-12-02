// Messages on their way out. Each belongs to the chat it was written in, whichever chat
// is open when it finishes. One chat's messages are sent one at a time, in order.

export function createOutbox({ deliver, onSent = () => {}, onFailed = () => {} }) {
  const entries = new Map()
  const tails = new Map()
  let nextKey = 0

  async function run(entry) {
    // Cleared while queued, for example because the account changed.
    if (!entries.has(entry.key)) return
    let result
    try {
      result = await deliver(entry)
    } catch (error) {
      if (!entries.has(entry.key)) return
      entry.status = 'failed'
      entry.error = error instanceof Error ? error.message : String(error)
      await onFailed(entry)
      return
    }
    if (!entries.delete(entry.key)) return
    onSent(entry, result)
  }

  return {
    submit(chatId, draft) {
      const entry = { ...draft, key: `outgoing-${++nextKey}`, chatId, status: 'sending', error: null, createdAt: Math.floor(Date.now() / 1000) }
      entries.set(entry.key, entry)
      const tail = (tails.get(chatId) || Promise.resolve()).then(() => run(entry)).catch(error => console.warn('[white-noise] outbox update failed', error))
      tails.set(chatId, tail)
      void tail.then(() => { if (tails.get(chatId) === tail) tails.delete(chatId) })
      return { entry, settled: tail }
    },
    pending(chatId) { return [...entries.values()].filter(entry => entry.chatId === chatId) },
    discard(key) { entries.delete(key) },
    clear() { entries.clear(); tails.clear() }
  }
}
