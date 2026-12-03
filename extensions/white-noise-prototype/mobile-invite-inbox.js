import { createMobileInviteCard, createMobileInviteSectionHeader } from './mobile-invite-card.js'

/** Compose the mobile invitation inbox; identity lookup and review actions stay in the sidebar adapter. */
export function renderMobileInviteInbox(section, invitations, {
  onDismissAll = () => {},
  onReview = () => {},
  documentRef = globalThis.document
} = {}) {
  section.replaceChildren()
  section.classList.toggle('hidden', invitations.length === 0)
  if (!invitations.length) return []

  section.append(createMobileInviteSectionHeader(invitations.length, { documentRef, onDismissAll }))
  return invitations.map(invitation => {
    const { element, details } = createMobileInviteCard({
      documentRef,
      title: invitation.title,
      detail: invitation.detail,
      onAction: button => onReview(invitation, button)
    })
    section.append(element)
    return { invitation, element, details }
  })
}
