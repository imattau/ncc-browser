/** Render poll presentation while vote and pagination requests remain injected by the account shell. */
export function renderMobilePollCard(row, poll, view, {
  onVote = async () => {},
  loadVotes = async () => ({ votes: [], has_more_after: false }),
  pubkey = '',
  formatPubkey = value => value,
  onError = () => {},
  documentRef = globalThis.document
} = {}) {
  const { options, type, myVote, totals, participants, ended, paginatedVotes, latestVotes } = view
  const heading = documentRef.createElement('p')
  heading.className = 'poll-question'
  heading.textContent = poll.content
  row.append(heading)
  if (options.length < 2 || options.length > 10) {
    const invalid = documentRef.createElement('p')
    invalid.className = 'field-hint'
    invalid.textContent = 'This poll has an unsupported option list.'
    row.append(invalid)
    return
  }
  const choices = documentRef.createElement('div')
  choices.className = 'poll-choices'
  for (const option of options) {
    const selected = myVote.includes(option.id)
    const choice = documentRef.createElement('button')
    choice.type = 'button'
    choice.className = `poll-choice${selected ? ' selected' : ''}`
    choice.textContent = `${selected ? '✓ ' : ''}${option.label} · ${totals.get(option.id) || 0}`
    choice.disabled = ended
    choice.addEventListener('click', async () => {
      let next = myVote
      if (type === 'multiplechoice') {
        next = selected ? myVote.filter(id => id !== option.id) : [...myVote, option.id]
        if (!next.length) { onError('Keep at least one option selected.'); return }
      } else if (myVote.length === 1 && myVote[0] === option.id) {
        return
      } else {
        next = [option.id]
      }
      choice.disabled = true
      try { await onVote(next, choice) }
      catch (error) { onError(error?.message || String(error)) }
      finally { choice.disabled = false }
    })
    choices.append(choice)
  }
  const summary = documentRef.createElement('small')
  summary.className = 'poll-summary'
  summary.textContent = `${participants} ${participants === 1 ? 'participant' : 'participants'} · ${type === 'singlechoice' ? 'Single choice' : 'Multiple choice'} · Votes are visible to group members`
  const viewVotes = documentRef.createElement('details')
  viewVotes.className = 'poll-voters'
  const viewTitle = documentRef.createElement('summary')
  viewTitle.textContent = 'View votes'
  viewVotes.append(viewTitle)
  if (paginatedVotes) {
    const results = documentRef.createElement('div')
    results.className = 'poll-voter-results'
    const state = { votes: [], cursor: null, loading: false, hasMore: true }
    const loadMore = documentRef.createElement('button')
    loadMore.type = 'button'
    loadMore.className = 'text-button'
    loadMore.textContent = 'Load votes'
    const loadPage = async () => {
      if (state.loading || !state.hasMore) return
      state.loading = true
      loadMore.disabled = true
      loadMore.textContent = state.cursor ? 'Loading…' : 'Loading votes…'
      try {
        const page = await loadVotes(state.cursor)
        state.votes.push(...page.votes)
        state.hasMore = Boolean(page.has_more_after)
        const lastVote = page.votes.at(-1)
        if (lastVote) state.cursor = { voted_at: lastVote.voted_at, voter: lastVote.voter }
        results.replaceChildren()
        for (const option of options) {
          const voters = state.votes.filter(vote => vote.option_ids.includes(option.id))
            .map(vote => vote.voter.toLowerCase() === pubkey.toLowerCase() ? 'You' : formatPubkey(vote.voter))
          const line = documentRef.createElement('p')
          line.textContent = `${option.label}: ${voters.length ? voters.join(', ') : (state.hasMore ? 'No votes on this page' : 'No votes')}`
          results.append(line)
        }
        loadMore.textContent = state.hasMore ? 'Load more votes' : 'All votes loaded'
        loadMore.hidden = !state.hasMore
      } catch (error) {
        loadMore.textContent = 'Retry loading votes'
        onError(error?.message || String(error))
      } finally {
        state.loading = false
        loadMore.disabled = false
      }
    }
    loadMore.addEventListener('click', () => void loadPage())
    viewVotes.addEventListener('toggle', () => {
      if (viewVotes.open && !state.votes.length) void loadPage()
    })
    viewVotes.append(results, loadMore)
  } else {
    for (const option of options) {
      const voters = [...latestVotes.entries()].filter(([, entry]) => entry.responses.includes(option.id)).map(([voter]) => voter === pubkey ? 'You' : formatPubkey(voter))
      const line = documentRef.createElement('p')
      line.textContent = `${option.label}: ${voters.length ? voters.join(', ') : 'No votes'}`
      viewVotes.append(line)
    }
  }
  row.append(choices, summary, viewVotes)
}
