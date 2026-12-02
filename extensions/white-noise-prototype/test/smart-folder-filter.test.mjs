import test from 'node:test'
import assert from 'node:assert/strict'
import { chatMatchesFolderRule, normalizeFolderRule } from '../folder-projection.js'
import { normalizeSmartFolderFilter, smartFolderFilterMatches } from '../smart-folder-filter.js'

const group = (children, { all = true, not = false } = {}) => ({ kind: 'group', all, not, children })
const condition = (field, mode = 'PRESENT', values = [], not = false) => ({ kind: 'condition', field, mode, values, not })
const filter = root => ({ version: 1, root })

test('Android smart-folder tree evaluates nested AND, OR, and negation', () => {
  const tree = filter(group([
    condition('TYPE', 'GROUP'),
    group([condition('UNREAD'), condition('PINNED')], { all: false, not: true })
  ]))
  assert.equal(smartFolderFilterMatches(tree, { conversationKind: 'group', unread: false, pinned: false }), true)
  assert.equal(smartFolderFilterMatches(tree, { conversationKind: 'direct', unread: false, pinned: false }), false)
  assert.equal(smartFolderFilterMatches(tree, { conversationKind: 'group', unread: true, pinned: false }), false)
})

test('conditions match fields, NONE mode, title text, and participant roster modes', () => {
  const keyA = 'a'.repeat(64)
  const keyB = 'b'.repeat(64)
  const chat = { name: 'Project Release', conversationKind: 'group', unread: false, memberPubkeys: [keyA] }
  assert.equal(smartFolderFilterMatches(filter(group([condition('UNREAD', 'NONE'), condition('TITLE', 'CONTAINS', ['release']), condition('PARTICIPANTS', 'ANY_OF', [keyA, keyB])])), chat), true)
  assert.equal(smartFolderFilterMatches(filter(group([condition('PARTICIPANTS', 'ALL_OF', [keyA, keyB])])), chat), false)
  assert.equal(smartFolderFilterMatches(filter(group([condition('PARTICIPANTS', 'EXCLUDES', [keyB])])), chat), true)
  assert.equal(smartFolderFilterMatches(filter(group([condition('PARTICIPANTS', 'ANY_OF', [keyA], true)])), { ...chat, memberPubkeys: undefined }), false)
})

test('invalid or over-limit Android smart-folder trees are rejected as a whole', () => {
  assert.equal(normalizeSmartFolderFilter(filter(group([]))), null)
  assert.equal(normalizeSmartFolderFilter(filter(group([condition('PARTICIPANTS', 'ANY_OF', ['bad'])]))), null)
  assert.equal(normalizeSmartFolderFilter(filter(group([condition('TYPE', 'DIRECT', ['unexpected'])]))), null)
  assert.equal(normalizeSmartFolderFilter(filter(group([condition('UNREAD', 'PRESENT', [], true), null]))), null)
  let node = condition('UNREAD')
  for (let depth = 0; depth < 6; depth++) node = group([node])
  assert.equal(normalizeSmartFolderFilter(filter(node)), null)
})

test('folder projection preserves valid advanced filters and evaluates them', () => {
  const rule = normalizeFolderRule({ smartFilter: filter(group([condition('UNREAD')])) })
  assert.ok(rule?.smartFilter)
  assert.equal(chatMatchesFolderRule({ id: 'unread', rule }, { unread: true }), true)
  assert.equal(chatMatchesFolderRule({ id: 'unread', rule }, { unread: false }), false)
  assert.equal(normalizeFolderRule({ smartFilter: filter(group([])) }), null)
  assert.equal(normalizeFolderRule({ keyword: 'release', smartFilter: filter(group([])) }), null)
})
