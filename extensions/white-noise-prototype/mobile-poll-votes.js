const POLL_VOTES_PAGE_SIZE = 100
const POLL_VOTES_REQUEST_TIMEOUT_MS = 15_000

/** Mount the conversation-level poll voter sheet so it survives timeline row recycling. */
export function mountMobilePollVotesDialog(parent, documentRef = globalThis.document) {
  const backdrop = documentRef.createElement('div')
  backdrop.id = 'pollVotesDialog'
  backdrop.className = 'modal-backdrop hidden'
  const dialog = documentRef.createElement('section')
  dialog.className = 'modal-card poll-votes-card'
  dialog.setAttribute('role', 'dialog')
  dialog.setAttribute('aria-modal', 'true')
  dialog.setAttribute('aria-labelledby', 'pollVotesTitle')
  dialog.tabIndex = -1
  const heading = documentRef.createElement('div')
  heading.className = 'poll-votes-heading'
  const title = documentRef.createElement('h2')
  title.id = 'pollVotesTitle'
  title.textContent = 'Poll votes'
  const close = documentRef.createElement('button')
  close.id = 'closePollVotes'
  close.type = 'button'
  close.className = 'icon-button'
  close.setAttribute('aria-label', 'Close poll votes')
  close.textContent = '×'
  heading.append(title, close)
  const notice = documentRef.createElement('p')
  notice.className = 'field-hint poll-votes-notice'
  notice.textContent = 'Votes are visible to group members.'
  const content = documentRef.createElement('div')
  content.id = 'pollVotesContent'
  content.className = 'poll-votes-content'
  content.setAttribute('role', 'region')
  content.setAttribute('aria-label', 'Poll vote results')
  const status = documentRef.createElement('p')
  status.id = 'pollVotesStatus'
  status.className = 'visually-hidden'
  status.setAttribute('role', 'status')
  status.setAttribute('aria-live', 'polite')
  dialog.append(heading, notice, content, status)
  backdrop.append(dialog)
  parent.append(backdrop)
  return { backdrop, dialog, content, status, close }
}

/** Page the native per-voter projection without rebuilding ballots from relay history. */
export function createMobilePollVotesPager({
  read,
  isCurrent = () => true,
  onChange = () => {},
  requestTimeoutMs = POLL_VOTES_REQUEST_TIMEOUT_MS
}) {
  if (typeof read !== 'function') throw new TypeError('A poll-votes page reader is required.')
  if (!Number.isSafeInteger(requestTimeoutMs) || requestTimeoutMs < 1) throw new TypeError('A positive poll-votes request timeout is required.')
  const state = { votes: [], phase: 'loading', hasMore: false, error: null }
  let generation = 0
  let reading = false
  let readingGeneration = null
  let cancelPendingRead = null
  let disposed = false

  const publish = () => onChange({ ...state, votes: [...state.votes] })
  const current = mine => !disposed && mine === generation && isCurrent()
  const releaseRead = mine => {
    if (readingGeneration !== mine) return false
    reading = false
    readingGeneration = null
    return true
  }
  const validatePage = (page, cursor, limit) => {
    if (!page || typeof page !== 'object' || !Array.isArray(page.votes) || typeof page.has_more_after !== 'boolean') {
      throw new Error('The poll vote page returned an invalid response. Retry to load votes again.')
    }
    if (page.votes.length > limit || (page.has_more_after && !page.votes.length)) {
      throw new Error('The poll vote page returned an invalid page boundary. Retry to load votes again.')
    }
    let previous = cursor
    const voters = new Set()
    for (const vote of page.votes) {
      if (!vote || typeof vote.voter !== 'string' || !vote.voter ||
        !Number.isSafeInteger(vote.voted_at) || vote.voted_at < 0 ||
        !Array.isArray(vote.option_ids) || vote.option_ids.some(id => typeof id !== 'string')) {
        throw new Error('The poll vote page contained an invalid voter entry. Retry to load votes again.')
      }
      const key = { voted_at: vote.voted_at, voter: vote.voter }
      if ((previous && comparePollVoteCursor(key, previous) <= 0) || voters.has(vote.voter.toLowerCase())) {
        throw new Error('The poll vote page did not advance in cursor order. Retry to load votes again.')
      }
      voters.add(vote.voter.toLowerCase())
      previous = key
    }
    return page
  }
  const readPage = async (mine, cursor) => {
    let timer
    let cancel
    try {
      const response = read(cursor, POLL_VOTES_PAGE_SIZE)
      const timeout = new Promise((_, reject) => {
        const finish = error => {
          if (cancelPendingRead === cancel) cancelPendingRead = null
          clearTimeout(timer)
          reject(error)
        }
        timer = setTimeout(() => finish(new Error('The poll vote request timed out. Retry to load votes again.')), requestTimeoutMs)
        cancel = () => finish(new Error('The poll vote request was superseded.'))
        cancelPendingRead = cancel
      })
      const page = validatePage(await Promise.race([
        Promise.resolve(response),
        timeout
      ]), cursor, POLL_VOTES_PAGE_SIZE)
      return current(mine) ? page : null
    } catch (error) {
      if (current(mine)) state.error = error?.message || String(error)
      return null
    } finally {
      clearTimeout(timer)
      if (cancelPendingRead === cancel) cancelPendingRead = null
    }
  }

  const pager = {
    snapshot: () => ({ ...state, votes: [...state.votes] }),
    async refresh() {
      if (disposed) return
      const mine = ++generation
      cancelPendingRead?.()
      reading = true
      readingGeneration = mine
      const hadVotes = state.votes.length > 0
      state.error = null
      if (!hadVotes) {
        state.phase = 'loading'
        state.hasMore = false
      }
      publish()
      try {
        const page = await readPage(mine, null)
        if (page) {
          state.votes = [...page.votes]
          state.hasMore = Boolean(page.has_more_after && page.votes.length)
          state.phase = 'ready'
          state.error = null
        } else if (current(mine)) {
          state.phase = hadVotes ? 'refresh_failed' : 'failed'
        }
      } finally {
        if (releaseRead(mine) && current(mine)) publish()
      }
    },
    async loadMore() {
      if (disposed || reading || !state.hasMore || !state.votes.length || !['ready', 'more_failed'].includes(state.phase)) return
      const mine = ++generation
      const last = state.votes.at(-1)
      const cursor = { voted_at: last.voted_at, voter: last.voter }
      reading = true
      readingGeneration = mine
      state.phase = 'loading_more'
      state.error = null
      publish()
      try {
        const page = await readPage(mine, cursor)
        if (page) {
          const repeated = new Set(page.votes.map(vote => String(vote.voter).toLowerCase()))
          state.votes = state.votes.filter(vote => !repeated.has(String(vote.voter).toLowerCase())).concat(page.votes)
          state.hasMore = Boolean(page.has_more_after && page.votes.length)
          state.phase = 'ready'
          state.error = null
        } else if (current(mine)) {
          state.phase = 'more_failed'
        }
      } finally {
        if (releaseRead(mine) && current(mine)) publish()
      }
    },
    retry() {
      return state.phase === 'more_failed' ? pager.loadMore() : pager.refresh()
    },
    dispose() {
      disposed = true
      generation += 1
      cancelPendingRead?.()
      reading = false
      readingGeneration = null
    }
  }
  return pager
}

export function comparePollVoteCursor(left, right) {
  if (left.voted_at !== right.voted_at) return left.voted_at < right.voted_at ? -1 : 1
  return left.voter < right.voter ? -1 : left.voter > right.voter ? 1 : 0
}

/** Render loading, failure, empty, and paged voter states with injected identity lookups. */
export function renderMobilePollVotesContent(parent, state, options, {
  pubkey = '',
  formatPubkey = value => value,
  profileFor = async () => null,
  setAvatar = () => {},
  onRetry = () => {},
  onLoadMore = () => {},
  isBlocked = () => false,
  statusElement = null,
  documentRef = globalThis.document
} = {}) {
  if (statusElement) statusElement.textContent = pollVotesAnnouncement(state)
  parent.replaceChildren()
  if (state.phase === 'loading' && !state.votes.length) {
    appendStatus(parent, 'Loading votes…', 'poll-votes-loading', documentRef)
    return
  }
  if (state.phase === 'failed' && !state.votes.length) {
    appendFailure(parent, onRetry, documentRef)
    return
  }
  if (!state.votes.length) {
    appendStatus(parent, 'No votes yet.', 'poll-votes-empty', documentRef)
    return
  }

  const labels = new Map(options.map(option => [String(option.id), String(option.label)]))
  for (const vote of state.votes) {
    const voter = String(vote.voter || '')
    const row = documentRef.createElement('div')
    row.className = 'poll-voter-row'
    row.dataset.voter = voter
    const name = voter.toLowerCase() === String(pubkey).toLowerCase() ? 'You' : formatPubkey(voter)
    const avatar = documentRef.createElement('span')
    avatar.className = 'chat-avatar poll-voter-avatar'
    setAvatar(avatar, null, name.slice(0, 1).toUpperCase() || '•')
    const identity = documentRef.createElement('span')
    identity.className = 'poll-voter-identity'
    const heading = documentRef.createElement('strong')
    heading.textContent = name
    const choiceLabels = (vote.option_ids || []).map(id => labels.get(String(id))).filter(Boolean)
    const choices = documentRef.createElement('small')
    choices.textContent = choiceLabels.join(', ') || 'No listed choices'
    identity.append(heading, choices)
    row.append(avatar, identity)
    if (isBlocked(voter)) {
      const blocked = documentRef.createElement('small')
      blocked.className = 'poll-voter-blocked'
      blocked.textContent = 'Blocked'
      row.append(blocked)
    }
    parent.append(row)
    if (voter && name !== 'You') {
      Promise.resolve(profileFor(voter)).then(profile => {
        if (!row.isConnected) return
        const resolvedName = profile?.display_name || profile?.name
        if (resolvedName) heading.textContent = resolvedName
        setAvatar(avatar, profile, (resolvedName || name).slice(0, 1).toUpperCase() || '•')
      }).catch(() => {})
    }
  }

  if (state.phase === 'loading_more') appendStatus(parent, 'Loading more votes…', 'poll-votes-loading-more', documentRef)
  else if (state.phase === 'refresh_failed') appendFailure(parent, onRetry, documentRef, 'Couldn’t refresh votes.')
  else if (state.phase === 'more_failed') appendFailure(parent, onRetry, documentRef)
  else if (state.hasMore) {
    const more = documentRef.createElement('button')
    more.type = 'button'
    more.className = 'text-button poll-votes-load-more'
    more.textContent = 'Load more votes'
    more.addEventListener('click', onLoadMore)
    parent.append(more)
  }
}

function appendStatus(parent, text, className, documentRef) {
  const status = documentRef.createElement('p')
  status.className = `field-hint ${className}`
  status.textContent = text
  parent.append(status)
}

function appendFailure(parent, onRetry, documentRef, text = 'Couldn’t load votes.') {
  const failure = documentRef.createElement('div')
  failure.className = 'poll-votes-failure'
  const description = documentRef.createElement('p')
  description.className = 'field-hint'
  description.textContent = text
  const retry = documentRef.createElement('button')
  retry.type = 'button'
  retry.className = 'text-button poll-votes-retry'
  retry.textContent = 'Retry'
  retry.addEventListener('click', onRetry)
  failure.append(description, retry)
  parent.append(failure)
}

function pollVotesAnnouncement(state) {
  const count = state.votes.length
  if (state.phase === 'loading' && !count) return 'Loading poll votes.'
  if (state.phase === 'failed' && !count) return 'Couldn’t load poll votes. Retry is available.'
  if (!count) return 'No votes yet.'
  if (state.phase === 'loading_more') return `Loading more poll votes. ${count} loaded.`
  if (state.phase === 'refresh_failed') return `Couldn’t refresh poll votes. ${count} loaded. Retry is available.`
  if (state.phase === 'more_failed') return `Couldn’t load more poll votes. ${count} loaded. Retry is available.`
  return `${count} poll vote${count === 1 ? '' : 's'} loaded${state.hasMore ? '. More votes are available.' : '.'}`
}
