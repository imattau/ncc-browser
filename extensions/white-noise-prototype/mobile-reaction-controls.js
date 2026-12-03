/** Render the shared reaction pills and picker; account operations stay in the sidebar shell. */
export function renderMobileReactionControls(parent, {
  reactions = [],
  quickReactions = [],
  label = emoji => emoji,
  onView = () => {},
  onToggle = () => {},
  documentRef = globalThis.document
} = {}) {
  const area = documentRef.createElement('div')
  area.className = 'message-reactions'

  if (reactions.length) {
    const summary = documentRef.createElement('div')
    summary.className = 'reaction-summary'
    for (const reaction of reactions) {
      const chip = documentRef.createElement('button')
      chip.type = 'button'
      chip.className = `reaction-chip${reaction.reacted ? ' reacted' : ''}`
      chip.textContent = `${reaction.emoji} ${reaction.count}`
      chip.title = `View ${reaction.count} ${label(reaction.emoji)} reactions`
      chip.setAttribute('aria-label', `${label(reaction.emoji)}, ${reaction.count}${reaction.reacted ? ', including you' : ''}; view reactors`)
      chip.addEventListener('click', () => onView(reaction.emoji))
      summary.append(chip)
    }
    area.append(summary)
  }

  const controls = documentRef.createElement('div')
  controls.className = 'reaction-controls'
  const open = documentRef.createElement('button')
  open.type = 'button'
  open.className = 'message-action reaction-open'
  open.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="10" cy="12" r="8"/><path d="M7 14s1.1 2 3 2 3-2 3-2M7.5 9.5h.01M12.5 9.5h.01M19 3.5v6M16 6.5h6"/></svg>'
  open.setAttribute('aria-label', 'Add reaction')
  open.title = 'Add reaction'
  open.setAttribute('aria-expanded', 'false')
  const picker = documentRef.createElement('div')
  picker.className = 'reaction-picker hidden'
  picker.setAttribute('aria-label', 'Choose a reaction')
  const ownReactions = new Set(reactions.filter(reaction => reaction.reacted).map(reaction => reaction.emoji))
  for (const emoji of quickReactions) {
    const choice = documentRef.createElement('button')
    choice.type = 'button'
    choice.className = 'reaction-choice'
    choice.textContent = emoji
    const removing = ownReactions.has(emoji)
    choice.title = removing ? `Remove your ${label(emoji)} reaction` : `React with ${label(emoji)}`
    choice.setAttribute('aria-label', choice.title)
    choice.setAttribute('aria-pressed', String(removing))
    choice.addEventListener('click', () => onToggle(emoji, choice))
    picker.append(choice)
  }
  open.addEventListener('click', () => {
    const expanded = open.getAttribute('aria-expanded') === 'true'
    open.setAttribute('aria-expanded', String(!expanded))
    picker.classList.toggle('hidden', expanded)
  })
  controls.append(open, picker)
  area.append(controls)
  parent.append(area)
  return area
}

/** Render the reaction-details dialog body while the shell owns profiles and mutations. */
export function renderMobileReactionDetails(filters, people, reactions, selectedEmoji, {
  label = emoji => emoji,
  displayName = pubkey => pubkey,
  formatAddress = value => value,
  onSelect = () => {},
  onProfileNeeded = () => {},
  onRemove = () => {},
  documentRef = globalThis.document,
} = {}) {
  filters.replaceChildren()
  for (const reaction of reactions) {
    const filter = documentRef.createElement('button')
    filter.type = 'button'
    filter.className = 'reaction-detail-filter'
    filter.textContent = `${reaction.emoji} ${reaction.count}`
    filter.setAttribute('aria-pressed', String(reaction.emoji === selectedEmoji))
    filter.addEventListener('click', () => onSelect(reaction.emoji))
    filters.append(filter)
  }

  people.replaceChildren()
  const selected = reactions.find(reaction => reaction.emoji === selectedEmoji)
  if (!selected) return null
  for (const pubkey of selected.reactors || []) {
    const person = documentRef.createElement('div')
    person.className = 'reaction-detail-person'
    const name = documentRef.createElement('strong')
    name.textContent = displayName(pubkey)
    const key = documentRef.createElement('code')
    key.textContent = formatAddress(pubkey)
    person.append(name, key)
    people.append(person)
    onProfileNeeded(pubkey, name)
  }
  if (selected.reacted) {
    const remove = documentRef.createElement('button')
    remove.type = 'button'
    remove.className = 'secondary reaction-detail-remove'
    remove.textContent = `Remove your ${label(selected.emoji)} reaction`
    remove.addEventListener('click', () => onRemove(selected, remove))
    people.append(remove)
  }
  return selected
}
