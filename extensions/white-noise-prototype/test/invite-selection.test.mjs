import test from 'node:test'
import assert from 'node:assert/strict'
import { mergeInviteSelections } from '../invite-selection.js'

test('selected invite contacts merge into the review field without duplicates', () => {
  assert.equal(mergeInviteSelections('npub-existing, NPUB-DUPLICATE', ['npub-duplicate', 'npub-new']),
    'npub-existing\nNPUB-DUPLICATE\nnpub-new')
  assert.equal(mergeInviteSelections('', []), '')
})
