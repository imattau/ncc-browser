import test from 'node:test'
import assert from 'node:assert/strict'
import { mountMobileFolderAssignmentDialog, renderMobileFolderManagerList } from '../mobile-folder-manager.js'
import { parseFolderParticipantInput } from '../folder-participant-input.js'

class ElementStub {
  constructor(tagName) {
    this.tagName = tagName
    this.children = []
    this.attributes = {}
    this.dataset = {}
    this.listeners = {}
  }

  append(...children) { this.children.push(...children) }
  replaceChildren(...children) { this.children = [...children] }
  setAttribute(name, value) { this.attributes[name] = value }
  addEventListener(name, callback) { this.listeners[name] = callback }
  click() { this.listeners.click?.() }
}

const documentRef = { createElement: tagName => new ElementStub(tagName) }

test('folder manager renders account data and routes row actions to the shell', () => {
  const parent = new ElementStub('div')
  const calls = []
  const folders = [
    { id: 'work', name: 'Work', description: 'Team chats' },
    { id: 'quiet', name: 'Quiet' }
  ]
  const chats = [
    { folderId: 'work' },
    { folderId: 'work' },
    { folderId: 'other' }
  ]

  renderMobileFolderManagerList(parent, folders, chats, {
    documentRef,
    onEdit: id => calls.push(['edit', id]),
    onDelete: (id, button) => calls.push(['delete', id, button])
  })

  assert.equal(parent.children.length, 2)
  assert.equal(parent.children[0].className, 'folder-manager-row')
  assert.equal(parent.children[0].children[0].children[1].textContent, '2 chats · Team chats')
  assert.equal(parent.children[1].children[0].children[1].textContent, '0 chats')

  const [, edit, remove] = parent.children[0].children
  assert.equal(edit.attributes['aria-label'], 'Edit Work')
  assert.equal(remove.attributes['aria-label'], 'Delete Work')
  edit.click()
  remove.click()
  assert.deepEqual(calls, [['edit', 'work'], ['delete', 'work', remove]])
})

test('folder manager counts automatic matches and exposes Restore defaults only when needed', () => {
  const parent = new ElementStub('div')
  const calls = []
  const folders = [{ id: 'unread', name: 'Unread', rule: { unreadOnly: true, includeMuted: true } }]
  const chats = [{ unread: true, folderId: null }, { unread: false, folderId: null }]
  renderMobileFolderManagerList(parent, folders, chats, {
    documentRef,
    missingDefaults: true,
    onRestoreDefaults: button => calls.push(button)
  })
  assert.equal(parent.children[0].children[0].children[1].textContent, '1 chat · Filters: unread')
  const restore = parent.children[1]
  assert.equal(restore.textContent, 'Restore default folders')
  assert.equal(restore.attributes['aria-label'], 'Restore missing default folders')
  restore.click()
  assert.deepEqual(calls, [restore])
})

test('folder manager uses complete native smart-folder IDs and includes manual assignments', () => {
  const parent = new ElementStub('div')
  const folders = [{ id: 'native', name: 'Unread', rule: { smartFilter: { version: 1 } } }]
  const chats = [
    { id: 'loaded-match', unread: true },
    { id: 'manual-only', folderId: 'native', unread: false }
  ]
  renderMobileFolderManagerList(parent, folders, chats, {
    documentRef,
    nativeSmartFolderMatchIds: new Map([['native', new Set(['loaded-match', 'not-loaded'])]])
  })
  assert.equal(parent.children[0].children[0].children[1].textContent, '3 chats')
})

test('folder manager summarizes participant rules with a singular label', () => {
  const parent = new ElementStub('div')
  const participant = 'a'.repeat(64)
  renderMobileFolderManagerList(parent, [{ id: 'team', name: 'Team', rule: { participantPubkeys: [participant] } }], [
    { conversationKind: 'group', memberPubkeys: [participant] }
  ], { documentRef })
  assert.equal(parent.children[0].children[0].children[1].textContent, '1 chat · Filters: 1 participant, muted excluded')
})

test('empty folder manager renders its empty state', () => {
  const parent = new ElementStub('div')
  renderMobileFolderManagerList(parent, [], [], { documentRef })

  assert.equal(parent.children.length, 1)
  assert.equal(parent.children[0].tagName, 'p')
  assert.equal(parent.children[0].textContent, 'Create folders to organize your chats.')
})

test('folder assignment dialog mounts accessible mobile dialog semantics', () => {
  const parent = new ElementStub('div')
  const backdrop = mountMobileFolderAssignmentDialog(parent, documentRef)
  const [form] = backdrop.children
  const [title, label, select, actions] = form.children
  const [cancel, save] = actions.children

  assert.equal(parent.children[0], backdrop)
  assert.equal(backdrop.id, 'folderAssignmentDialog')
  assert.equal(form.attributes.role, 'dialog')
  assert.equal(form.attributes['aria-modal'], 'true')
  assert.equal(form.attributes['aria-labelledby'], 'folderAssignmentTitle')
  assert.equal(title.textContent, 'Move chat to folder')
  assert.equal(label.attributes.for, 'folderAssignmentSelect')
  assert.equal(select.id, 'folderAssignmentSelect')
  assert.equal(cancel.id, 'cancelFolderAssignment')
  assert.equal(cancel.type, 'button')
  assert.equal(save.type, 'submit')
})

test('folder participant input accepts hex and decoded npub keys, removes duplicates, and enforces bounds', () => {
  const first = 'a'.repeat(64)
  const second = 'b'.repeat(64)
  const parse = value => parseFolderParticipantInput(value, input => input === 'npub-test' ? second : /^[0-9a-f]{64}$/i.test(input) ? input : null)
  assert.deepEqual(parse(`${first}, npub-test\n${first}`), [first, second])
  assert.throws(() => parse('not-a-key'), /valid npub or 64-character public key/)
  assert.throws(() => parse(Array.from({ length: 65 }, (_, index) => index.toString(16).padStart(64, '0')).join(' ')), /at most 64/)
})
