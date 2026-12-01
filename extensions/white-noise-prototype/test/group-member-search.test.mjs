import test from 'node:test'
import assert from 'node:assert/strict'
import { memberMatchesSearch } from '../group-member-search.js'

test('member search matches resolved names, explicit display names, and public keys', () => {
  const member = { member_id_hex: 'a1B2c3', display_name: '' }
  assert.equal(memberMatchesSearch(member, { name: 'Alice Example' }, 'alice'), true)
  assert.equal(memberMatchesSearch({ ...member, display_name: 'Group Alias' }, { name: 'Alice Example' }, 'alias'), true)
  assert.equal(memberMatchesSearch(member, null, 'B2C'), true)
  assert.equal(memberMatchesSearch(member, { name: 'Alice Example' }, 'nobody'), false)
  assert.equal(memberMatchesSearch(member, null, '  '), true)
})
