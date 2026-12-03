/** Mount the mobile-style invitation delivery surface inside group details. */
export function mountMobileInviteDeliveryStatus(parent, documentRef = globalThis.document) {
  const target = documentRef.createElement('section')
  target.className = 'invite-delivery-status hidden'
  target.setAttribute('aria-live', 'polite')
  target.setAttribute('aria-label', 'Invitation delivery status')
  parent.append(target)
  return target
}

/** Recognize Rust's terminal missing-copy response without exposing protocol error text. */
export function isWelcomeRetryUnavailableError(error) {
  const text = typeof error === 'string' ? error : error?.message
  if (typeof text !== 'string') return false
  return text.includes('stored message is not an outbound sent record') ||
    text.includes('This Welcome is no longer queued for retry')
}

/** Keep Rust queue rows visible even when the delivery history read is stale or unavailable. */
export function projectMobileInviteDeliveryStatus({
  groupId,
  deliveries = [],
  pendingWelcomes = [],
  unavailableIds = new Set()
} = {}) {
  const groupDeliveries = (Array.isArray(deliveries) ? deliveries : [])
    .filter(item => item.group_id_hex === groupId)
  const groupPending = (Array.isArray(pendingWelcomes) ? pendingWelcomes : [])
    .filter(item => item.group_id_hex === groupId)
  return {
    deliveries: groupDeliveries,
    queuedWelcomes: groupPending.filter(item => !unavailableIds.has(item.message_id_hex)),
    unavailableWelcomes: groupPending.filter(item => unavailableIds.has(item.message_id_hex))
  }
}

/** Render group invitation delivery status; delivery reads and retries are injected by the sidebar. */
export function renderMobileInviteDeliveryStatus(target, {
  groupId,
  deliveries = [],
  queuedWelcomes = [],
  unavailableWelcomes = [],
  historyError = null,
  queueError = null,
  deliveryStatusAvailable = true,
  formatAddress = value => value,
  stateLabel = value => String(value),
  documentRef = globalThis.document
} = {}) {
  target.replaceChildren()
  target.classList.add('hidden')
  if (!deliveries.length && !queuedWelcomes.length && !unavailableWelcomes.length && !historyError && !queueError) return
  const heading = documentRef.createElement('strong')
  heading.textContent = 'Invitation delivery'
  target.append(heading)
  if (historyError) {
    const row = documentRef.createElement('p')
    row.textContent = `Delivery history could not be loaded: ${historyError}`
    target.append(row)
  }
  if (queueError) {
    const row = documentRef.createElement('p')
    row.textContent = `Queued Welcome status could not be checked: ${queueError}`
    target.append(row)
  }
  for (const delivery of deliveries) {
    const row = documentRef.createElement('p')
    row.textContent = `${formatAddress(delivery.recipient_hex)} · ${stateLabel(delivery.state, delivery)}`
    target.append(row)
  }
  const deliveryByWelcomeId = new Map(deliveries.flatMap(delivery =>
    (Array.isArray(delivery.devices) ? delivery.devices : []).map(device => [device.delivery_id_hex, device])))
  for (const item of unavailableWelcomes) {
    const row = documentRef.createElement('p')
    const status = deliveryByWelcomeId.get(item.message_id_hex)
    const state = typeof status?.state === 'string'
      ? status.state
      : Object.keys(status?.state || {})[0]
    if (state === 'undeliverable' || state === 'cancelled') {
      row.textContent = `A Welcome to ${formatAddress(item.recipient_hex)} is ${state === 'undeliverable' ? 'undeliverable' : 'cancelled'} and cannot be retried. Check with the recipient before inviting them again.`
    } else {
      row.textContent = `A Welcome to ${formatAddress(item.recipient_hex)} is listed as pending, but its sent copy is unavailable for retry. Check with the recipient before inviting them again.`
    }
    target.append(row)
  }
  for (const item of queuedWelcomes) {
    if (!deliveryStatusAvailable) {
      const row = documentRef.createElement('p')
      row.textContent = `A Welcome to ${formatAddress(item.recipient_hex)} is queued, but its retry status is unavailable.`
      target.append(row)
      continue
    }
    const row = documentRef.createElement('p')
    const status = deliveryByWelcomeId.get(item.message_id_hex)
    const statusName = typeof status?.state === 'string'
      ? status.state
      : Object.keys(status?.state || {})[0] || 'status unavailable'
    const retryable = statusName === 'sending' || statusName === 'waiting'
    row.textContent = status
      ? retryable
        ? `A Welcome to ${formatAddress(item.recipient_hex)} is still queued for delivery.`
        : `A Welcome to ${formatAddress(item.recipient_hex)} is no longer retryable (${statusName}).`
      : `A Welcome to ${formatAddress(item.recipient_hex)} is no longer awaiting delivery.`
    if (retryable) {
      const button = documentRef.createElement('button')
      button.type = 'button'
      button.dataset.retryWelcomeId = item.message_id_hex
      button.dataset.retryWelcomeGroupId = groupId
      button.textContent = 'Retry Welcome'
      row.append(documentRef.createTextNode(' '), button)
    }
    target.append(row)
  }
  target.classList.remove('hidden')
}
