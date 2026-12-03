import { mountMobilePollVotesDialog } from './mobile-poll-votes.js'

function createElement(documentRef, tag, { id, className, text, attributes = {}, type } = {}) {
  const element = documentRef.createElement(tag)
  if (id) element.id = id
  if (className) element.className = className
  if (type) element.type = type
  if (text !== undefined) element.textContent = text
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value)
  return element
}

function createBackdrop(documentRef, id, contents) {
  const backdrop = createElement(documentRef, 'div', { id, className: 'modal-backdrop hidden' })
  backdrop.append(contents)
  return backdrop
}

function createDialog(documentRef, { id, titleId, descriptionId, className = 'modal-card', children }) {
  const dialog = createElement(documentRef, 'section', {
    className,
    attributes: {
      role: 'dialog',
      'aria-modal': 'true',
      'aria-labelledby': titleId,
      ...(descriptionId ? { 'aria-describedby': descriptionId } : {})
    }
  })
  dialog.tabIndex = -1
  if (id) dialog.id = id
  dialog.append(...children)
  return dialog
}

function createButton(documentRef, id, text, className, type = 'button') {
  return createElement(documentRef, 'button', { id, text, className, type })
}

const modalFocusableSelector = 'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])'

export function mobileModalFocusables(modal) {
  return [...modal.querySelectorAll(modalFocusableSelector)].filter(element =>
    !element.closest('.hidden') && element.getClientRects().length > 0)
}

/** Own the open/close transitions and stacked focus restoration for mobile dialogs. */
export function createMobileModalController({ findById, documentRef = globalThis.document }) {
  const returnFocusByModal = new WeakMap()
  return {
    open(id) {
      const modal = findById(id)
      if (!modal || !modal.classList.contains('hidden')) return false
      returnFocusByModal.set(modal, documentRef.activeElement)
      modal.classList.remove('hidden')
      const surface = modal.querySelector('[role="dialog"]')
      ;(mobileModalFocusables(modal)[0] || surface)?.focus()
      return true
    },
    close(id) {
      const modal = findById(id)
      if (!modal || modal.classList.contains('hidden')) return false
      modal.classList.add('hidden')
      const remaining = [...documentRef.querySelectorAll('.modal-backdrop:not(.hidden)')].at(-1)
      const returnFocus = returnFocusByModal.get(modal)
      if (remaining) {
        if (returnFocus?.isConnected && remaining.contains(returnFocus)) returnFocus.focus()
        else (mobileModalFocusables(remaining)[0] || remaining.querySelector('[role="dialog"]'))?.focus()
        return true
      }
      if (returnFocus?.isConnected && !returnFocus.closest?.('.hidden')) returnFocus.focus()
      return true
    }
  }
}

/** Keep keyboard focus inside a modal while allowing normal Tab movement within it. */
export function trapMobileModalTab(event, modal, focusables = mobileModalFocusables(modal), activeElement = globalThis.document?.activeElement) {
  if (event.key !== 'Tab') return false
  if (!focusables.length) {
    event.preventDefault()
    modal.querySelector('[role="dialog"]')?.focus()
    return true
  }
  const first = focusables[0]
  const last = focusables.at(-1)
  if (event.shiftKey && (activeElement === first || !modal.contains(activeElement))) {
    event.preventDefault()
    last.focus()
  } else if (!event.shiftKey && (activeElement === last || !modal.contains(activeElement))) {
    event.preventDefault()
    first.focus()
  }
  return true
}

/** Apply Escape and Tab behavior for the currently active mobile modal. */
export function handleMobileModalKeydown(event, modal, {
  onEscape = () => {},
  documentRef = globalThis.document
} = {}) {
  if (event.key === 'Escape') {
    event.preventDefault()
    onEscape(modal)
    return true
  }
  if (event.key === 'Tab') {
    trapMobileModalTab(event, modal, mobileModalFocusables(modal), documentRef?.activeElement)
    return true
  }
  return false
}

/** Mount shared mobile-style confirmation and message-detail dialogs into the sidebar. */
export function mountMobileSidebarDialogs(parent, documentRef = globalThis.document) {
  mountMobilePollVotesDialog(parent, documentRef)

  const discardTitle = createElement(documentRef, 'h2', { id: 'editorDiscardTitle', text: 'Discard changes?' })
  const discardDescription = createElement(documentRef, 'p', { id: 'editorDiscardDescription', text: 'Your unsaved changes will be lost.' })
  const discardActions = createElement(documentRef, 'div', { className: 'invite-actions' })
  discardActions.append(
    createButton(documentRef, 'keepEditorChanges', 'Keep editing', 'secondary'),
    createButton(documentRef, 'discardEditorChanges', 'Discard', 'danger-action')
  )
  parent.append(createBackdrop(documentRef, 'editorDiscardDialog', createDialog(documentRef, {
    titleId: 'editorDiscardTitle',
    descriptionId: 'editorDiscardDescription',
    children: [discardTitle, discardDescription, discardActions]
  })))

  const confirmTitle = createElement(documentRef, 'h2', { id: 'sidebarConfirmTitle', text: 'Confirm action' })
  const confirmMessage = createElement(documentRef, 'p', { id: 'sidebarConfirmMessage', className: 'field-hint' })
  const confirmActions = createElement(documentRef, 'div', { className: 'invite-actions' })
  confirmActions.append(
    createButton(documentRef, 'cancelSidebarActionConfirm', 'Cancel', 'secondary'),
    createButton(documentRef, 'confirmSidebarAction', 'Confirm', 'primary')
  )
  parent.append(createBackdrop(documentRef, 'sidebarActionConfirmDialog', createDialog(documentRef, {
    titleId: 'sidebarConfirmTitle',
    descriptionId: 'sidebarConfirmMessage',
    children: [confirmTitle, confirmMessage, confirmActions]
  })))

  const reactionTitle = createElement(documentRef, 'h2', { id: 'reactionDetailsTitle', text: 'Reactions' })
  const reactionFilters = createElement(documentRef, 'div', {
    id: 'reactionDetailFilters',
    className: 'reaction-detail-filters',
    attributes: { role: 'group', 'aria-label': 'Filter by reaction' }
  })
  const reactionPeople = createElement(documentRef, 'div', {
    id: 'reactionDetailPeople',
    className: 'reaction-detail-people',
    attributes: { 'aria-live': 'polite' }
  })
  const reactionActions = createElement(documentRef, 'div', { className: 'invite-actions' })
  reactionActions.append(createButton(documentRef, 'closeReactionDetails', 'Done', 'secondary'))
  parent.append(createBackdrop(documentRef, 'reactionDetailsDialog', createDialog(documentRef, {
    titleId: 'reactionDetailsTitle',
    className: 'modal-card reaction-details-card',
    children: [reactionTitle, reactionFilters, reactionPeople, reactionActions]
  })))

  const messageTitle = createElement(documentRef, 'h2', { id: 'selectedMessageInfoTitle', text: 'Message details' })
  const messageContent = createElement(documentRef, 'div', { className: 'selected-message-info-content' })
  const messageText = createElement(documentRef, 'p', { id: 'selectedMessageInfoText' })
  const senderRow = createElement(documentRef, 'p', { className: 'field-hint' })
  senderRow.append(createElement(documentRef, 'strong', { text: 'From' }), createElement(documentRef, 'span', { id: 'selectedMessageInfoSender' }))
  const timeRow = createElement(documentRef, 'p', { className: 'field-hint' })
  timeRow.append(createElement(documentRef, 'strong', { id: 'selectedMessageInfoTimeLabel', text: 'Sent' }), createElement(documentRef, 'time', { id: 'selectedMessageInfoTime' }))
  const expiryRow = createElement(documentRef, 'p', { id: 'selectedMessageInfoExpiryRow', className: 'field-hint hidden' })
  expiryRow.append(createElement(documentRef, 'strong', { text: 'Disappears' }), createElement(documentRef, 'time', { id: 'selectedMessageInfoExpiry' }))
  const messageIdRow = createElement(documentRef, 'p', { className: 'field-hint' })
  messageIdRow.append(createElement(documentRef, 'strong', { text: 'Message ID' }), createElement(documentRef, 'code', { id: 'selectedMessageInfoId' }))
  messageContent.append(messageText, senderRow, timeRow, expiryRow, messageIdRow)
  const messageActions = createElement(documentRef, 'div', { className: 'invite-actions' })
  messageActions.append(
    createButton(documentRef, 'copySelectedMessageId', 'Copy ID', 'secondary'),
    createButton(documentRef, 'closeSelectedMessageInfo', 'Done', 'primary')
  )
  parent.append(createBackdrop(documentRef, 'selectedMessageInfoDialog', createDialog(documentRef, {
    titleId: 'selectedMessageInfoTitle',
    className: 'modal-card selected-message-info-card',
    children: [messageTitle, messageContent, messageActions]
  })))
}
