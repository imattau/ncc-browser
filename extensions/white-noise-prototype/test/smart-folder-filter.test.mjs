import test from 'node:test'
import assert from 'node:assert/strict'
import { chatMatchesFolderRule, folderRuleSummary, normalizeFolderRule } from '../folder-projection.js'
import { normalizeSmartFolderFilter, smartFolderFilterCanUseRustQuery, smartFolderFilterMatches, smartFolderFilterReferences, smartFolderFilterSummary } from '../smart-folder-filter.js'
import { mountSmartFolderTreeEditor } from '../smart-folder-editor.js'

const group = (children, { all = true, not = false } = {}) => ({ kind: 'group', all, not, children })
const condition = (field, mode = 'PRESENT', values = [], not = false) => ({ kind: 'condition', field, mode, values, not })
const filter = root => ({ version: 1, root })

class ElementStub {
  constructor(tagName, ownerDocument) {
    this.tagName = tagName
    this.ownerDocument = ownerDocument
    this.children = []
    this.attributes = {}
    this.listeners = {}
    this.classList = { add() {}, remove() {}, toggle() {} }
    this.value = ''
  }
  append(...children) { this.children.push(...children) }
  replaceChildren(...children) { this.children = [...children] }
  setAttribute(name, value) { this.attributes[name] = value }
  addEventListener(name, callback) { this.listeners[name] = callback }
  click() { this.listeners.click?.() }
  focus() {}
  querySelector(selector) { return selector === 'button' ? findElement(this, node => node.tagName === 'button') : null }
}

function findElement(root, predicate) {
  for (const child of root.children) {
    if (predicate(child)) return child
    const nested = findElement(child, predicate)
    if (nested) return nested
  }
  return null
}

const createDocument = () => ({ createElement(tag) { return new ElementStub(tag, this) } })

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

test('advanced filter reference lookup covers nested groups', () => {
  const tree = filter(group([group([condition('PARTICIPANTS', 'ANY_OF', ['a'.repeat(64)])])]))
  assert.equal(smartFolderFilterReferences(tree, 'PARTICIPANTS'), true)
  assert.equal(smartFolderFilterReferences(tree, 'TITLE'), false)
  assert.match(smartFolderFilterSummary(tree), /all of \(all of \(any of 1 selected people\)\)/)
})

test('native Rust smart-folder queries exclude title and participant semantics', () => {
  assert.equal(smartFolderFilterCanUseRustQuery(filter(group([condition('UNREAD'), condition('TYPE', 'GROUP')]))), true)
  assert.equal(smartFolderFilterCanUseRustQuery(filter(group([condition('TITLE', 'CONTAINS', ['release'])]))), false)
  assert.equal(smartFolderFilterCanUseRustQuery(filter(group([condition('PARTICIPANTS', 'ANY_OF', ['a'.repeat(64)])]))), false)
  const folder = { id: 'native', rule: { smartFilter: filter(group([condition('UNREAD')])) } }
  assert.equal(chatMatchesFolderRule(folder, { unread: false, smartFolderMatches: { native: true } }), true)
})

test('sidebar tree editor builds, edits, and serializes a bounded condition tree', () => {
  const documentRef = createDocument()
  const container = documentRef.createElement('div')
  const editor = mountSmartFolderTreeEditor(container, { documentRef })
  container.children[0].children.find(child => child.className === 'smart-filter-actions').children[0].click()
  let selects = []
  const collect = node => {
    if (node.tagName === 'select') selects.push(node)
    node.children.forEach(collect)
  }
  collect(container)
  const fieldSelect = selects.find(select => select.attributes['aria-label'] === 'Condition field')
  fieldSelect.value = 'TITLE'
  fieldSelect.listeners.change()
  const text = findElement(container, node => node.tagName === 'input' && node.type !== 'checkbox')
  text.value = 'release'
  text.listeners.input()
  assert.deepEqual(editor.getFilter(), filter(group([condition('TITLE', 'CONTAINS', ['release'])])))
})

test('folder projection preserves valid advanced filters and evaluates them', () => {
  const rule = normalizeFolderRule({ smartFilter: filter(group([condition('UNREAD')])) })
  assert.ok(rule?.smartFilter)
  assert.match(folderRuleSummary({ rule }), /all of \(unread\)/)
  assert.equal(chatMatchesFolderRule({ id: 'unread', rule }, { unread: true }), true)
  assert.equal(chatMatchesFolderRule({ id: 'unread', rule }, { unread: false }), false)
  assert.equal(normalizeFolderRule({ smartFilter: filter(group([])) }), null)
  assert.equal(normalizeFolderRule({ keyword: 'release', smartFilter: filter(group([])) }), null)
})
