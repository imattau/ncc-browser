import assert from 'node:assert/strict'
import test from 'node:test'
import { inviteDeliveryStateLabel, summarizeCompatibilityInvites, summarizeMemberInvites, projectMemberInviteOutcomes } from '../invite-outcome.js'

const outcomes = [
  { account_id_hex: 'a'.repeat(64), status: 'selected', selected_device_count: 2 },
  { account_id_hex: 'b'.repeat(64), status: 'missing_key_package', selected_device_count: 0 },
  { account_id_hex: 'c'.repeat(64), status: 'selected', selected_device_count: 1 }
]
const format = pubkey => pubkey.slice(0, 4)

test('summarizes partial invite success with member and device counts kept distinct', () => {
  assert.deepEqual(summarizeMemberInvites({ operation: 'committed', member_outcomes: outcomes }, format), {
    text: 'Invitation update submitted to MarmotApp for 2 members across 3 devices. Not included: bbbb: missing key package',
    error: false,
    warning: true,
    selectedMembers: 2,
    selectedDevices: 3,
    skippedMembers: 1
  })
})

test('projects Rust and compatibility outcomes without implying recipient acceptance', () => {
  assert.deepEqual(projectMemberInviteOutcomes({ operation: 'committed', member_outcomes: outcomes }, format), [
    { account: 'aaaa', status: 'selected', detail: '2 device(s) selected. Welcome delivery and recipient joining are not confirmed here.' },
    { account: 'bbbb', status: 'missing key package', detail: 'No invitation was submitted. This account has no current published KeyPackage. Ask the contact to check White Noise account setup, then retry.' },
    { account: 'cccc', status: 'selected', detail: '1 device(s) selected. Welcome delivery and recipient joining are not confirmed here.' }
  ])
  assert.deepEqual(projectMemberInviteOutcomes({ outcomes: [{ account: 'a'.repeat(64), kind: 'failed', error: 'No relay accepted it.' }] }, format), [
    { account: 'aaaa', status: 'failed', detail: 'No relay accepted it.' }
  ])
})

test('gives per-status next steps for Rust member readiness failures', () => {
  const statuses = [
    'missing_inbox_route',
    'missing_key_package',
    'obsolete_key_package',
    'invalid_key_package',
    'incompatible_key_package',
    'incomplete',
    'future_status'
  ]
  const rows = projectMemberInviteOutcomes({
    member_outcomes: statuses.map((status, index) => ({ account_id_hex: String(index).repeat(64), status }))
  }, format)

  assert.deepEqual(rows.map(row => row.detail), [
    'No invitation was submitted. This account has no usable inbox route. Ask the contact to finish inbox-relay setup, then retry.',
    'No invitation was submitted. This account has no current published KeyPackage. Ask the contact to check White Noise account setup, then retry.',
    'No invitation was submitted. The available KeyPackage is outdated. Ask the contact to reopen White Noise and refresh account setup, then retry.',
    'No invitation was submitted. The available KeyPackage could not be validated. Ask the contact to refresh account setup, then retry.',
    'No invitation was submitted. The available device does not support this group configuration.',
    'No invitation was submitted because member discovery did not finish. Check your relay connection and retry.',
    'MarmotApp returned an unrecognized recipient status. Check invitation delivery before retrying.'
  ])
})

test('reports each unresolved member when MarmotApp could not create an invite operation', () => {
  assert.deepEqual(summarizeMemberInvites({ operation: null, member_outcomes: [outcomes[1]] }, format), {
    text: 'bbbb: missing key package',
    error: true,
    warning: false,
    selectedMembers: 0,
    selectedDevices: 0,
    skippedMembers: 1
  })
})

test('does not report selected recipients when MarmotApp returned no invite operation', () => {
  const outcome = {
    operation: null,
    member_outcomes: [{ account_id_hex: 'a'.repeat(64), status: 'selected', selected_device_count: 2 }]
  }

  assert.deepEqual(summarizeMemberInvites(outcome, format), {
    text: 'aaaa: no invitation was submitted',
    error: true,
    warning: false,
    selectedMembers: 0,
    selectedDevices: 0,
    skippedMembers: 1
  })
  assert.deepEqual(projectMemberInviteOutcomes(outcome, format), [{
    account: 'aaaa',
    status: 'not submitted',
    detail: 'MarmotApp selected this recipient, but returned no group update operation. No invitation was submitted.'
  }])
})

test('uses a clear fallback if the runtime returns no per-member outcomes', () => {
  assert.deepEqual(summarizeMemberInvites({ operation: null }), {
    text: 'MarmotApp did not report invitation recipients. Check invitation delivery before retrying.',
    error: true,
    warning: false,
    selectedMembers: 0,
    selectedDevices: 0,
    skippedMembers: 0
  })
})

test('does not report a submitted invitation when no recipient selection is confirmed', () => {
  const summary = summarizeMemberInvites({
    operation: 'committed',
    member_outcomes: [{ account_id_hex: 'd'.repeat(64), status: 'future_status' }]
  }, format)
  assert.deepEqual(summary, {
    text: 'dddd: future status',
    error: true,
    warning: false,
    selectedMembers: 0,
    selectedDevices: 0,
    skippedMembers: 1
  })
})

test('does not claim a selected recipient was invited without a positive integer device count', () => {
  const malformed = [
    { account_id_hex: 'd'.repeat(64), status: 'selected', selected_device_count: 0 },
    { account_id_hex: 'e'.repeat(64), status: 'selected', selected_device_count: '2' }
  ]

  assert.deepEqual(summarizeMemberInvites({ operation: 'committed', member_outcomes: malformed }, format), {
    text: 'dddd: no confirmed devices were selected; eeee: no confirmed devices were selected',
    error: true,
    warning: false,
    selectedMembers: 0,
    selectedDevices: 0,
    skippedMembers: 2
  })
  assert.deepEqual(projectMemberInviteOutcomes({ operation: 'committed', member_outcomes: malformed }, format), [
    {
      account: 'dddd',
      status: 'invalid selection',
      detail: 'MarmotApp returned a selected recipient without a confirmed device count. Check invitation delivery before retrying.'
    },
    {
      account: 'eeee',
      status: 'invalid selection',
      detail: 'MarmotApp returned a selected recipient without a confirmed device count. Check invitation delivery before retrying.'
    }
  ])
})

test('distinguishes relay acceptance from recipient receipt or joining', () => {
  assert.equal(inviteDeliveryStateLabel('relay_accepted', {
    accepted_device_count: 1,
    device_count: 2
  }), 'Inbox relay accepted a Welcome for 1 of 2 devices. This does not confirm the recipient received or joined.')
})

test('does not render malformed Welcome device counts as a relay acceptance total', () => {
  const expected = 'An inbox relay accepted a Welcome, but its device counts were unavailable. This does not confirm the recipient received or joined.'
  assert.equal(inviteDeliveryStateLabel('relay_accepted', {}), expected)
  assert.equal(inviteDeliveryStateLabel('relay_accepted', { accepted_device_count: 3, device_count: 2 }), expected)
  assert.equal(inviteDeliveryStateLabel('relay_accepted', { accepted_device_count: '1', device_count: 2 }), expected)
})

test('explains why a Welcome remains pending and preserves retry status', () => {
  assert.equal(inviteDeliveryStateLabel({ sending: { last_problem: 'relays_unreachable' } }, {}),
    'Welcome delivery is pending (relays unreachable).')
  assert.equal(inviteDeliveryStateLabel('waiting', {}),
    'The group update is waiting to confirm before the Welcome can be sent.')
})

test('summarizes compatibility relay acceptance per recipient without claiming they joined', () => {
  const summary = summarizeCompatibilityInvites([
    { kind: 'delivery', account: 'a'.repeat(64), delivery: { state: 'relay_accepted', accepted_device_count: 1, device_count: 1 } },
    { kind: 'delivery', account: 'b'.repeat(64), delivery: { state: { sending: { last_problem: 'relays_unreachable' } }, accepted_device_count: 0, device_count: 1 } }
  ], format)
  assert.deepEqual(summary, {
    text: 'aaaa: Inbox relay accepted a Welcome for 1 of 1 device. This does not confirm the recipient received or joined. bbbb: Welcome delivery is pending (relays unreachable).',
    accepted: 1,
    failed: 0,
    error: false,
    warning: true
  })
})

test('preserves per-recipient compatibility failures and uses an error when none were accepted', () => {
  assert.deepEqual(summarizeCompatibilityInvites([
    { kind: 'failed', account: 'a'.repeat(64), error: 'No usable key package.' }
  ], format), {
    text: 'aaaa: No usable key package.',
    accepted: 0,
    failed: 1,
    error: true,
    warning: false
  })
})

test('reports an empty compatibility invite response as an error', () => {
  const expected = {
    text: 'The messaging runtime returned no invitation outcomes. Check invitation delivery before retrying.',
    accepted: 0,
    failed: 0,
    error: true,
    warning: false
  }
  assert.deepEqual(summarizeCompatibilityInvites([]), expected)
  assert.deepEqual(summarizeCompatibilityInvites(null), expected)
})
