import assert from 'node:assert/strict'
import test from 'node:test'
import { summarizeMemberInvites } from '../invite-outcome.js'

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

test('uses a clear fallback if the runtime returns no per-member outcomes', () => {
  assert.equal(summarizeMemberInvites({ operation: null }).text,
    'No compatible White Noise devices were found for these contacts.')
})
