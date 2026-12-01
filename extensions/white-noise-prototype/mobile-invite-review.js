/** Mount and render the mobile invitation review surface; response operations stay in the sidebar. */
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
