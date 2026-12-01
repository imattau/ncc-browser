import test from 'node:test'
import assert from 'node:assert/strict'
import { groupRelayListFromInput, sameRelaySet } from '../group-relay-input.js'

test('normalizes group relay entries and removes duplicate canonical URLs', () => {
  assert.deepEqual(groupRelayListFromInput(' wss://relay.example/\n\nwss://relay.example:443 '), ['wss://relay.example'])
})

test('requires secure relay URLs without credentials or fragments', () => {
  for (const value of ['ws://relay.example', 'https://relay.example', 'wss://user:pass@relay.example', 'wss://relay.example/#fragment']) {
    assert.throws(() => groupRelayListFromInput(value), /wss:\/\//)
  }
  assert.throws(() => groupRelayListFromInput(''), /between 1 and 16/)
})

test('enforces relay count and byte-length limits before submission', () => {
  assert.throws(() => groupRelayListFromInput(Array.from({ length: 17 }, (_, index) => `wss://relay-${index}.example`).join('\n')), /between 1 and 16/)
  assert.throws(() => groupRelayListFromInput(`wss://${'a'.repeat(520)}.example`), /512-byte limit/)
})

test('compares relay sets without depending on row order', () => {
  assert.equal(sameRelaySet(['wss://one.example', 'wss://two.example'], ['wss://two.example', 'wss://one.example']), true)
  assert.equal(sameRelaySet(['wss://one.example'], ['wss://one.example', 'wss://two.example']), false)
})
