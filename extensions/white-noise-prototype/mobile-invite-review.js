/** Mount and render the mobile invitation review surface; response operations stay in the sidebar. */
export function projectMobileInviteReview({
  kind,
  item,
  formatPubkey = value => String(value || ''),
  formatTitle = value => value
}) {
  const isMarmotApp = kind === 'marmot-app'
  const row = item?.row || {}
  const inviter = isMarmotApp ? null : item?.preview?.inviter
  const relayCount = isMarmotApp
    ? row.relays?.length || 0
    : item?.preview?.group?.relays?.length || item?.preview?.relays?.length || 0
  return {
    title: isMarmotApp
      ? formatTitle(item?.presentation?.title) || formatTitle(row.title) || row.group_name || 'Encrypted group invitation'
      : item?.preview?.group?.name || 'Encrypted group invitation',
    details: [inviter ? `Invited by ${formatPubkey(inviter)}` : '', `${relayCount} group relay${relayCount === 1 ? '' : 's'}`]
      .filter(Boolean)
      .join(' · '),
    notice: isMarmotApp
      ? 'This authenticated White Noise invitation will add the group to this MarmotApp account.'
      : item?.canJoin
        ? 'Joining adds this encrypted group to the connected account.'
        : 'This account no longer has the information needed to accept this invitation. You can dismiss it.',
    canAccept: isMarmotApp || Boolean(item?.canJoin),
    acceptLabel: isMarmotApp ? 'Join group' : 'Accept invitation',
    declineLabel: isMarmotApp ? 'Decline' : item?.canJoin ? 'Dismiss' : 'Dismiss invitation'
  }
}

export function mountMobileInviteReview(view, documentRef = globalThis.document) {
  const template = documentRef.createElement('template')
  template.innerHTML = `<header class="view-heading"><button id="closeInviteReview" class="icon-button" type="button" aria-label="Back to invitations">←</button><h1 id="inviteReviewTitle">Group invitation</h1></header>
    <div class="invite-review-card"><div class="invite-review-icon" aria-hidden="true">✉</div><h2 id="inviteReviewGroupName">Encrypted group invitation</h2><p id="inviteReviewDetails" class="field-hint"></p><p id="inviteReviewNotice" class="invite-review-notice"></p></div>
    <div class="invite-review-actions"><button id="declineInviteReview" type="button" class="secondary">Decline</button><button id="acceptInviteReview" type="button" class="primary">Join group</button></div>`
  view.replaceChildren(template.content)
  return Object.fromEntries([
    'inviteReviewTitle', 'inviteReviewGroupName', 'inviteReviewDetails',
    'inviteReviewNotice', 'acceptInviteReview', 'declineInviteReview'
  ].map(id => [id, view.querySelector(`#${id}`)]).concat([
    ['closeInviteReview', view.querySelector('#closeInviteReview')]
  ]))
}

export function renderMobileInviteReview(elements, {
  title,
  details,
  notice,
  acceptLabel,
  declineLabel,
  canAccept
}) {
  elements.inviteReviewGroupName.textContent = title
  elements.inviteReviewDetails.textContent = details
  elements.inviteReviewNotice.textContent = notice
  elements.acceptInviteReview.disabled = !canAccept
  elements.acceptInviteReview.textContent = acceptLabel
  elements.declineInviteReview.textContent = declineLabel
}

export function showMobileInviteReview(view, mainView, inbox) {
  inbox.classList.add('hidden')
  mainView.classList.add('invite-review-open')
  view.classList.remove('hidden')
  view.focus()
}

export function hideMobileInviteReview(view, mainView) {
  view.classList.add('hidden')
  mainView.classList.remove('invite-review-open')
}
