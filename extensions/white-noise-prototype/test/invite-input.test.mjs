import assert from 'node:assert/strict'
import test from 'node:test'
import { parseInviteAddresses } from '../invite-input.js'

const alice = 'a'.repeat(64)
const bob = 'b'.repeat(64)
const decode = value => ({ 'npub-alice': alice, 'npub-bob': bob })[value] || value

test('parses multiple newline or comma separated addresses and deduplicates canonical keys', () => {
  assert.deepEqual(parseInviteAddresses(` npub-alice\n${bob.toUpperCase()}, npub-alice `, decode), [alice, bob])
})

test('rejects an empty invite list', () => {
  assert.throws(() => parseInviteAddresses(' \n, ', decode), /Paste at least one/)
})

test('rejects malformed addresses and self-invites before calling MarmotApp', () => {
  assert.throws(() => parseInviteAddresses('not-a-key', decode), /valid public key/)
  assert.throws(() => parseInviteAddresses('npub-alice', decode, alice.toUpperCase()), /already in the group/)
})
