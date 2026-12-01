export function summarizeMemberInvites(outcome, formatPubkey = value => String(value || '')) {
  const memberOutcomes = Array.isArray(outcome?.member_outcomes) ? outcome.member_outcomes : []
  const selected = memberOutcomes.filter(item => item.status === 'selected')
  const skipped = memberOutcomes.filter(item => item.status !== 'selected')
  const selectedDevices = selected.reduce((total, item) => total + Math.max(0, Number(item.selected_device_count) || 0), 0)
  const skippedSummary = skipped.map(item => {
    const account = formatPubkey(item.account_id_hex)
    const status = String(item.status || 'not selected').replaceAll('_', ' ')
    return account ? `${account}: ${status}` : status
  }).join('; ')

  if (!outcome?.operation) {
    return {
      text: skippedSummary || 'No compatible White Noise devices were found for these contacts.',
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
