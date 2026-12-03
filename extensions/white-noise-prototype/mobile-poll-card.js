/** Render poll presentation while vote and pagination requests remain injected by the account shell. */
export function renderMobilePollCard(row, poll, view, {
  onVote = async () => {},
  onViewVotes = () => {},
  onError = () => {},
  documentRef = globalThis.document
} = {}) {
  const { options, type, myVote, totals, participants, ended } = view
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
  const participantsRow = documentRef.createElement('div')
  participantsRow.className = 'poll-participants-row'
  participantsRow.append(summary)
  if (participants > 0) {
    const viewVotes = documentRef.createElement('button')
    viewVotes.type = 'button'
    viewVotes.className = 'text-button poll-view-votes'
    viewVotes.textContent = 'View votes'
    viewVotes.setAttribute('aria-label', `View votes from ${participants} ${participants === 1 ? 'participant' : 'participants'}`)
    viewVotes.addEventListener('click', () => onViewVotes())
    participantsRow.append(viewVotes)
  }
  row.append(choices, participantsRow)
}
