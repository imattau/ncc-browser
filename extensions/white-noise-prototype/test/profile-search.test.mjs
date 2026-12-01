import test from 'node:test'
import assert from 'node:assert/strict'
import { projectProfileSearchResults } from '../profile-search.js'

const key = letter => letter.repeat(64)

test('profile search projects unique public kind-0 results, newest first, excluding supplied keys', () => {
  const results = projectProfileSearchResults([
    { kind: 0, pubkey: key('a').toUpperCase(), created_at: 2, content: JSON.stringify({ name: 'Older' }) },
    { kind: 0, pubkey: key('a'), created_at: 5, content: JSON.stringify({ display_name: 'Newest', nip05: 'new@example.test' }) },
    { kind: 0, pubkey: key('b'), created_at: 3, content: JSON.stringify({ name: 'Second' }) },
    { kind: 3, pubkey: key('c'), created_at: 9, content: '{}' },
    { kind: 0, pubkey: 'not-a-pubkey', created_at: 10, content: '{}' },
    { kind: 0, pubkey: key('d'), created_at: 11, content: '{broken' }
  ], [key('b')])

  assert.deepEqual(results, [
    { pubkey: key('a'), displayName: 'Newest', name: '', nip05: 'new@example.test' }
  ])
})

test('profile search ignores array metadata and normalizes missing fields', () => {
  assert.deepEqual(projectProfileSearchResults([
    { kind: 0, pubkey: key('c'), created_at: 1, content: '[]' },
    { kind: 0, pubkey: key('d'), created_at: 1, content: '{}' }
  ]), [{ pubkey: key('d'), displayName: '', name: '', nip05: '' }])
})
