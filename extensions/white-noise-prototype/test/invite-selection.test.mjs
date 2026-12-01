import test from 'node:test'
import assert from 'node:assert/strict'
import { currentInviteRecipientIds, filterInvitePubkeys, mergeInviteSelections } from '../invite-selection.js'

test('selected invite contacts merge into the review field without duplicates', () => {
  assert.equal(mergeInviteSelections('npub-existing, NPUB-DUPLICATE', ['npub-duplicate', 'npub-new']),
    'npub-existing\nNPUB-DUPLICATE\nnpub-new')
  assert.equal(mergeInviteSelections('', []), '')
})

test('invite candidates omit existing members, self, and duplicate keys', () => {
  assert.deepEqual(filterInvitePubkeys(['A', 'b', 'C', 'c'], ['a'], 'B'), {
    eligible: ['c'], skipped: ['A', 'b', 'c']
  })
})

test('invite delivery states exclude active and relay-accepted recipients but allow terminal failures', () => {
  const currentInvites = currentInviteRecipientIds([
    { recipient_hex: 'A', state: 'waiting' },
    { recipient_hex: 'b', state: { sending: { last_problem: 'timeout' } } },
    { recipient_hex: 'A', state: { relay_accepted: {} } },
    { recipient_hex: 'c', state: { undeliverable: { cause: 'no_relay' } } },
    { recipient_hex: 'd', state: { cancelled: { reason: 'replaced' } } },
    { recipient_hex: '', state: 'waiting' }
  ])
  assert.deepEqual(currentInvites, ['a', 'b'])
  assert.deepEqual(filterInvitePubkeys(['A', 'b', 'c', 'd', 'e'], ['e', ...currentInvites]), {
    eligible: ['c', 'd'], skipped: ['A', 'b', 'e']
  })
})
