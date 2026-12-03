import test from 'node:test'
import assert from 'node:assert/strict'
import { createMobileFolderEditor, mountMobileFolderAssignmentDialog, renderMobileFolderAssignmentOptions, renderMobileFolderBar, renderMobileFolderManagerList } from '../mobile-folder-manager.js'
import { parseFolderParticipantInput } from '../folder-participant-input.js'

class ElementStub {
  constructor(tagName) {
    this.tagName = tagName
    this.children = []
    this.attributes = {}
    this.dataset = {}
    this.listeners = {}
    this.classes = new Set()
  }

  append(...children) { this.children.push(...children) }
  replaceChildren(...children) { this.children = [...children] }
  setAttribute(name, value) { this.attributes[name] = value }
  addEventListener(name, callback) { this.listeners[name] = callback }
  click() { this.listeners.click?.() }
  focus() { this.focused = true }
  classList = {
    add: name => this.classes.add(name),
    remove: name => this.classes.delete(name),
    toggle: (name, enabled) => enabled ? this.classes.add(name) : this.classes.delete(name),
    contains: name => this.classes.has(name),
  }
}

const documentRef = { createElement: tagName => new ElementStub(tagName) }

test('mobile folder editor projects basic and advanced form state', () => {
  const ids = [
    'folderManagerList', 'createFolderButton', 'folderEditorForm', 'folderManagerTitle',
    'folderManagerSubtitle', 'folderRuleEditor', 'smartFolderEditorSection', 'toggleFolderRuleMode',
    'folderName', 'folderDescription', 'folderSort', 'folderShowWhenEmpty', 'folderKeyword',
    'folderIncludeAll', 'folderUnreadOnly', 'folderMentionsOnly', 'folderDraftOnly',
    'folderPendingSendOnly', 'folderGroupsOnly', 'folderDirectChatsOnly', 'folderPinnedOnly',
    'folderArchivedOnly', 'folderIncludeMuted', 'folderParticipants', 'folderParticipantMode',
    'folderParticipantNot'
  ]
  const elements = new Map(ids.map(id => [id, new ElementStub('field')]))
  const root = { querySelector: selector => elements.get(selector.slice(1)) || null }
  const filterCalls = []
  const editor = createMobileFolderEditor(root, {
    smartFolderTreeUi: { setFilter: value => filterCalls.push(value) },
    normalizeRule: rule => ({ smartFilter: rule.smartFilter || null })
  })

  editor.open({
    name: 'Team', description: 'People', sort: 'name', showWhenEmpty: true,
    rule: { keyword: 'project', includeAll: true, participantPubkeys: ['aa', 'bb'], participantMode: 'ALL_OF', participantNot: true }
  })
  assert.equal(elements.get('folderManagerTitle').textContent, 'Edit folder')
  assert.equal(elements.get('folderName').value, 'Team')
  assert.equal(elements.get('folderKeyword').value, 'project')
  assert.equal(elements.get('folderParticipants').value, 'aa\nbb')
  assert.equal(elements.get('folderParticipantMode').value, 'ALL_OF')
  assert.equal(elements.get('folderName').focused, true)
  assert.equal(editor.advanced, false)

  const filter = { version: 1, root: { kind: 'group', all: true, not: false, children: [] } }
  editor.open({ name: 'Advanced', rule: { smartFilter: filter } })
  assert.equal(editor.advanced, true)
  assert.deepEqual(filterCalls, [null, filter])
  assert.equal(elements.get('folderRuleEditor').classList.contains('hidden'), true)
  assert.equal(elements.get('smartFolderEditorSection').classList.contains('hidden'), false)
  assert.equal(elements.get('toggleFolderRuleMode').textContent, 'Use basic filters')

  editor.setAdvanced(false)
  editor.close()
  assert.equal(elements.get('folderEditorForm').classList.contains('hidden'), true)
  assert.equal(elements.get('folderManagerList').classList.contains('hidden'), false)
  assert.equal(elements.get('folderManagerTitle').textContent, 'Chat folders')
  assert.equal(elements.get('toggleFolderRuleMode').attributes['aria-expanded'], 'false')
})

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

test('mobile folder menu renders unboxed choices and delegates selection and management', () => {
  const bar = new ElementStub('div')
  const calls = []
  renderMobileFolderBar(bar, [{ id: 'work', name: 'Work' }], 'work', {
    documentRef,
    onSelect: id => calls.push(['select', id]),
    onManage: () => calls.push(['manage']),
  })
  assert.deepEqual(bar.children.map(button => button.textContent), ['All', 'Work', 'Manage folders'])
  assert.equal(bar.children[1].className, 'folder-menu-item')
  assert.equal(bar.children[1].attributes.role, 'menuitemradio')
  assert.equal(bar.children[1].attributes['aria-checked'], 'true')
  bar.children[0].click()
  bar.children[2].click()
  assert.deepEqual(calls, [['select', 'all'], ['manage']])

  renderMobileFolderBar(bar, [], 'all', { hidden: true, documentRef })
  assert.equal(bar.children.length, 0)
  assert.equal(bar.classList.contains('hidden'), true)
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

test('folder assignment choices render mobile folder data and preserve the current selection', () => {
  const select = new ElementStub('select')
  const stale = new ElementStub('option')
  select.append(stale)
  renderMobileFolderAssignmentOptions(select, [
    { id: 'work', name: 'Work' },
    { id: 'quiet', name: 'Quiet' }
  ], 'quiet', { documentRef })

  assert.deepEqual(select.children.map(option => [option.value, option.textContent]), [
    ['', 'No folder'], ['work', 'Work'], ['quiet', 'Quiet']
  ])
  assert.equal(select.value, 'quiet')

  renderMobileFolderAssignmentOptions(select, [], null, { documentRef })
  assert.deepEqual(select.children.map(option => [option.value, option.textContent]), [['', 'No folder']])
  assert.equal(select.value, '')
})

test('folder participant input accepts hex and decoded npub keys, removes duplicates, and enforces bounds', () => {
  const first = 'a'.repeat(64)
  const second = 'b'.repeat(64)
  const parse = value => parseFolderParticipantInput(value, input => input === 'npub-test' ? second : /^[0-9a-f]{64}$/i.test(input) ? input : null)
  assert.deepEqual(parse(`${first}, npub-test\n${first}`), [first, second])
  assert.throws(() => parse('not-a-key'), /valid npub or 64-character public key/)
  assert.throws(() => parse(Array.from({ length: 65 }, (_, index) => index.toString(16).padStart(64, '0')).join(' ')), /at most 64/)
})
