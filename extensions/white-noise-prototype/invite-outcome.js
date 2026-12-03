export function summarizeMemberInvites(outcome, formatPubkey = value => String(value || '')) {
  const memberOutcomes = Array.isArray(outcome?.member_outcomes) ? outcome.member_outcomes : []
  const operationSubmitted = Boolean(outcome?.operation)
  const selected = memberOutcomes.filter(item => operationSubmitted && item.status === 'selected' && hasSelectedDevices(item))
  const selectedSet = new Set(selected)
  const skipped = memberOutcomes.filter(item => !selectedSet.has(item))
  const selectedDevices = selected.reduce((total, item) => total + item.selected_device_count, 0)
  const skippedSummary = skipped.map(item => {
    const account = formatPubkey(item.account_id_hex)
    if (item.status === 'selected') {
      if (!operationSubmitted) return account ? `${account}: no invitation was submitted` : 'no invitation was submitted'
      return account ? `${account}: no confirmed devices were selected` : 'no confirmed devices were selected'
    }
    const status = String(item.status || 'not selected').replaceAll('_', ' ')
    return account ? `${account}: ${status}` : status
  }).join('; ')

  if (!outcome?.operation || memberOutcomes.length === 0 || selected.length === 0) {
    return {
      text: skippedSummary || (memberOutcomes.length
        ? 'MarmotApp returned no confirmed invitation recipients. Check invitation delivery before retrying.'
        : 'MarmotApp did not report invitation recipients. Check invitation delivery before retrying.'),
      error: true,
      warning: false,
      selectedMembers: selected.length,
      selectedDevices,
      skippedMembers: skipped.length
    }
  }

  return {
    text: `Invitation update submitted to MarmotApp for ${selected.length} member${selected.length === 1 ? '' : 's'} across ${selectedDevices} device${selectedDevices === 1 ? '' : 's'}.${skippedSummary ? ` Not included: ${skippedSummary}` : ''}`,
    error: false,
    warning: skipped.length > 0,
    selectedMembers: selected.length,
    selectedDevices,
    skippedMembers: skipped.length
  }
}

export function projectMemberInviteOutcomes(outcome, formatPubkey = value => String(value || '')) {
  const operationSubmitted = Boolean(outcome?.operation)
  const rows = (Array.isArray(outcome?.member_outcomes) ? outcome.member_outcomes : []).map(item => ({
    account: formatPubkey(item.account_id_hex),
    status: item.status === 'selected' && !operationSubmitted
      ? 'not submitted'
      : item.status === 'selected' && !hasSelectedDevices(item)
      ? 'invalid selection'
      : String(item.status || 'unknown').replaceAll('_', ' '),
    detail: item.status === 'selected' && !operationSubmitted
      ? 'MarmotApp selected this recipient, but returned no group update operation. No invitation was submitted.'
      : item.status === 'selected' && !hasSelectedDevices(item)
      ? 'MarmotApp returned a selected recipient without a confirmed device count. Check invitation delivery before retrying.'
      : item.status === 'selected'
        ? `${item.selected_device_count} device(s) selected. Welcome delivery and recipient joining are not confirmed here.`
      : memberInviteFailureDetail(item.status)
  }))
  for (const item of outcome?.outcomes || []) {
    const state = item.kind === 'succeeded' ? 'relay accepted' : item.kind === 'delivery'
      ? String(typeof item.delivery?.state === 'string' ? item.delivery.state : Object.keys(item.delivery?.state || {})[0] || 'unknown').replaceAll('_', ' ')
      : 'failed'
    rows.push({
      account: formatPubkey(item.account),
      status: state,
      detail: item.kind === 'failed' ? String(item.error || 'Invitation delivery could not be confirmed.')
        : item.kind === 'delivery' ? inviteDeliveryStateLabel(item.delivery?.state, item.delivery)
          : 'An inbox relay accepted a Welcome. Recipient receipt or joining is not confirmed.'
    })
  }
  return rows
}

function hasSelectedDevices(item) {
  return Number.isSafeInteger(item?.selected_device_count) && item.selected_device_count > 0
}

function memberInviteFailureDetail(status) {
  const details = {
    missing_inbox_route: 'No invitation was submitted. This account has no usable inbox route. Ask the contact to finish inbox-relay setup, then retry.',
    missing_key_package: 'No invitation was submitted. This account has no current published KeyPackage. Ask the contact to check White Noise account setup, then retry.',
    obsolete_key_package: 'No invitation was submitted. The available KeyPackage is outdated. Ask the contact to reopen White Noise and refresh account setup, then retry.',
    invalid_key_package: 'No invitation was submitted. The available KeyPackage could not be validated. Ask the contact to refresh account setup, then retry.',
    incompatible_key_package: 'No invitation was submitted. The available device does not support this group configuration.',
    incomplete: 'No invitation was submitted because member discovery did not finish. Check your relay connection and retry.'
  }
  return details[status] || 'MarmotApp returned an unrecognized recipient status. Check invitation delivery before retrying.'
}

export function inviteDeliveryStateLabel(state, delivery) {
  const stateName = typeof state === 'string' ? state : Object.keys(state || {})[0] || 'unknown'
  if (stateName === 'relay_accepted') {
    const acceptedDevices = delivery?.accepted_device_count
    const totalDevices = delivery?.device_count
    if (!Number.isSafeInteger(acceptedDevices) || acceptedDevices < 1 ||
        !Number.isSafeInteger(totalDevices) || totalDevices < acceptedDevices) {
      return 'An inbox relay accepted a Welcome, but its device counts were unavailable. This does not confirm the recipient received or joined.'
    }
    return `Inbox relay accepted a Welcome for ${delivery.accepted_device_count} of ${delivery.device_count} device${delivery.device_count === 1 ? '' : 's'}. This does not confirm the recipient received or joined.`
  }
  if (stateName === 'waiting') return 'The group update is waiting to confirm before the Welcome can be sent.'
  if (stateName === 'sending') {
    const problem = state?.sending?.last_problem
    return `Welcome delivery is pending${problem ? ` (${String(problem).replaceAll('_', ' ')})` : ''}.`
  }
  if (stateName === 'undeliverable') return `Welcome could not be delivered (${String(state?.undeliverable?.cause || 'unknown').replaceAll('_', ' ')}).`
  if (stateName === 'cancelled') return `Welcome was cancelled (${String(state?.cancelled?.reason || 'unknown').replaceAll('_', ' ')}).`
  return 'Welcome delivery status is not available.'
}

export function summarizeCompatibilityInvites(outcomes, formatPubkey = value => String(value || '')) {
  if (!Array.isArray(outcomes) || outcomes.length === 0) {
    return {
      text: 'The messaging runtime returned no invitation outcomes. Check invitation delivery before retrying.',
      accepted: 0,
      failed: 0,
      error: true,
      warning: false
    }
  }
  const lines = []
  let accepted = 0
  let failed = 0
  for (const item of outcomes) {
    const account = formatPubkey(item.account)
    if (item.kind === 'succeeded') {
      accepted += 1
      lines.push(`${account}: Welcome accepted by an inbox relay; recipient receipt or joining is unconfirmed.`)
    } else if (item.kind === 'delivery') {
      const state = typeof item.delivery?.state === 'string'
        ? item.delivery.state
        : Object.keys(item.delivery?.state || {})[0]
      const label = inviteDeliveryStateLabel(item.delivery?.state, item.delivery)
      if (state === 'relay_accepted') accepted += 1
      else if (state === 'undeliverable' || state === 'cancelled') failed += 1
      lines.push(`${account}: ${label}`)
    } else {
      failed += 1
      lines.push(`${account}: ${item.error || 'Invitation delivery could not be confirmed.'}`)
    }
  }
  return {
    text: lines.join(' '),
    accepted,
    failed,
    error: accepted === 0 && failed > 0,
    warning: outcomes.some(item => item.kind === 'delivery') && (accepted > 0 || failed === 0)
  }
}
