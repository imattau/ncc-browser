import test from 'node:test'
import assert from 'node:assert/strict'
import { chatMatchesFolder, chatMatchesFolderRule, folderRuleSummary, missingDefaultFolders, normalizeFolderRule, participantRuleMatches, removeDeletedFolderAssignment, restoreDefaultFolders, sortChatsForFolder, visibleChatFolders } from '../folder-projection.js'

test('empty folders are hidden unless the folder is configured to remain visible', () => {
  const folders = [
    { id: 'used', showWhenEmpty: false },
    { id: 'empty-hidden', showWhenEmpty: false },
    { id: 'empty-visible', showWhenEmpty: true },
    { id: 'automatic', showWhenEmpty: false, rule: { unreadOnly: true, includeMuted: true } }
  ]
  const chats = [{ folderId: 'used' }, { folderId: null, unread: true }]

  assert.deepEqual(visibleChatFolders(folders, chats).map(folder => folder.id), ['used', 'empty-visible', 'automatic'])
})

test('folder sorts put newest activity at the bottom and keep stable order for ties', () => {
  const chats = [
    { id: 'b', name: 'Beta', unread: false, pinned: false, order: 0, last: { created_at: 20 } },
    { id: 'a', name: 'Alpha', unread: true, pinned: false, order: 1, last: { created_at: 30 } },
    { id: 'p', name: 'Pinned', unread: false, pinned: true, order: 2, last: { created_at: 10 } }
  ]

  assert.deepEqual(sortChatsForFolder(chats, { sort: 'name' }).map(chat => chat.id), ['a', 'b', 'p'])
  assert.deepEqual(sortChatsForFolder(chats, { sort: 'unread' }).map(chat => chat.id), ['a', 'p', 'b'])
  assert.deepEqual(sortChatsForFolder(chats, { sort: 'recent' }).map(chat => chat.id), ['p', 'b', 'a'])
  assert.deepEqual(chats.map(chat => chat.id), ['b', 'a', 'p'])
})

test('deleting a folder clears only its assignment from the loaded chat projection', () => {
  const chats = [
    { id: 'assigned', folderId: 'deleted', name: 'Assigned' },
    { id: 'other', folderId: 'kept', name: 'Other' },
    { id: 'unassigned', folderId: null, name: 'Unassigned' }
  ]

  assert.deepEqual(removeDeletedFolderAssignment(chats, 'deleted'), [
    { id: 'assigned', folderId: null, name: 'Assigned' },
    { id: 'other', folderId: 'kept', name: 'Other' },
    { id: 'unassigned', folderId: null, name: 'Unassigned' }
  ])
  assert.equal(chats[0].folderId, 'deleted')
})

test('folder rules combine supported title and category filters, with manual assignments retained', () => {
  const folder = {
    id: 'work',
    rule: { keyword: 'release', groupsOnly: true, unreadOnly: true, includeMuted: false }
  }
  const matching = { name: 'Release notes', conversationKind: 'Group', unread: true, muted: false }
  const muted = { ...matching, muted: true }
  const read = { ...matching, unread: false }
  const direct = { ...matching, conversationKind: 'Direct' }
  const unknownType = { ...matching, conversationKind: undefined }

  assert.equal(chatMatchesFolderRule(folder, matching), true)
  assert.equal(chatMatchesFolderRule(folder, muted), false)
  assert.equal(chatMatchesFolderRule(folder, read), false)
  assert.equal(chatMatchesFolderRule(folder, direct), false)
  assert.equal(chatMatchesFolderRule(folder, unknownType), false)
  assert.equal(chatMatchesFolder({ ...folder, rule: null }, { folderId: 'work', muted: true }), true)
  assert.equal(chatMatchesFolder({ ...folder, rule: null }, { folderId: 'other' }), false)
  assert.match(folderRuleSummary(folder), /title contains “release”, unread, groups, muted excluded/)
})

test('smart folder mention, draft, and pending-send criteria consume projected Rust signals', () => {
  const folder = { id: 'attention', rule: { mentionsOnly: true, draftOnly: true, pendingSendOnly: true, includeMuted: true } }
  assert.equal(chatMatchesFolderRule(folder, { unreadMentions: true, hasDraft: true, pendingSend: true }), true)
  assert.equal(chatMatchesFolderRule(folder, { unreadMentions: true, hasDraft: true, pendingSend: false }), false)
  assert.match(folderRuleSummary(folder), /unread mentions, drafts, pending sends/)
})

test('participant rules match only when a loaded roster contains a selected key', () => {
  const folder = { id: 'people', rule: { participantPubkeys: ['a'.repeat(64)], includeMuted: true } }
  assert.equal(chatMatchesFolderRule(folder, { memberPubkeys: ['A'.repeat(64)] }), true)
  assert.equal(chatMatchesFolderRule(folder, { memberPubkeys: ['b'.repeat(64)] }), false)
  assert.equal(chatMatchesFolderRule(folder, { memberPubkeys: undefined }), false)
})

test('participant filters support any, all, exclude, and negated modes against loaded rosters', () => {
  const a = 'a'.repeat(64)
  const b = 'b'.repeat(64)
  const c = 'c'.repeat(64)
  const keys = [a, b]
  const roster = [a, b, c]

  assert.equal(participantRuleMatches({ participantPubkeys: keys }, [a]), true)
  assert.equal(participantRuleMatches({ participantPubkeys: keys, participantMode: 'ALL_OF' }, [a]), false)
  assert.equal(participantRuleMatches({ participantPubkeys: keys, participantMode: 'ALL_OF' }, [a, b]), true)
  assert.equal(participantRuleMatches({ participantPubkeys: keys, participantMode: 'EXCLUDES' }, [c]), true)
  assert.equal(participantRuleMatches({ participantPubkeys: keys, participantMode: 'EXCLUDES' }, [a, c]), false)
  assert.equal(participantRuleMatches({ participantPubkeys: keys, participantMode: 'EXCLUDES', participantNot: true }, [a, c]), true)
  assert.equal(participantRuleMatches({ participantPubkeys: keys, participantNot: true }, undefined), false)
  assert.match(folderRuleSummary({ rule: { participantPubkeys: keys, participantMode: 'ALL_OF' } }), /all 2 participants/)
})

test('keyword and participant conditions combine with AND like the Android smart-folder rule group', () => {
  const folder = { id: 'team-release', rule: { keyword: 'release', participantPubkeys: ['a'.repeat(64)] } }
  assert.equal(chatMatchesFolderRule(folder, { name: 'Release notes', memberPubkeys: ['a'.repeat(64)] }), true)
  assert.equal(chatMatchesFolderRule(folder, { name: 'Release notes', memberPubkeys: ['b'.repeat(64)] }), false)
  assert.equal(chatMatchesFolderRule(folder, { name: 'Team chat', memberPubkeys: ['a'.repeat(64)] }), false)
})

test('automatic folder rules stay on the matching active or archived side', () => {
  const activeFolder = { id: 'active', rule: { unreadOnly: true, includeMuted: true } }
  const archivedFolder = { id: 'archived', rule: { archivedOnly: true, includeMuted: true } }
  const chat = { unread: true, archived: false }
  assert.equal(chatMatchesFolderRule(activeFolder, chat), true)
  assert.equal(chatMatchesFolderRule(activeFolder, { ...chat, archived: true }), false)
  assert.equal(chatMatchesFolderRule(archivedFolder, { ...chat, archived: true }), true)
  assert.equal(chatMatchesFolderRule(archivedFolder, chat), false)
})

test('default unread and group filters restore only the missing templates', () => {
  const custom = { id: 'custom', name: 'Work' }
  const initial = restoreDefaultFolders([custom], { makeId: () => 'generated' })
  assert.deepEqual(initial.map(folder => folder.id), ['custom', 'system:unread', 'system:groups'])
  assert.deepEqual(missingDefaultFolders(initial), [])

  const afterDelete = initial.filter(folder => folder.systemKind !== 'unread')
  const restored = restoreDefaultFolders(afterDelete, { makeId: () => 'generated' })
  assert.deepEqual(restored.map(folder => folder.id), ['custom', 'system:groups', 'system:unread'])
  assert.deepEqual(restored.find(folder => folder.systemKind === 'unread').rule, { unreadOnly: true, includeMuted: true })
  assert.equal(restored.filter(folder => folder.systemKind === 'groups').length, 1)

  const folderIdCollision = restoreDefaultFolders([{ id: 'system:unread', name: 'Custom' }], { makeId: () => 'unique' })
  assert.equal(folderIdCollision[1].id, 'system:unread:unique')
})

test('folder rules discard unsupported shapes and non-boolean fields', () => {
  assert.equal(normalizeFolderRule(null), null)
  assert.equal(normalizeFolderRule({ unreadOnly: 'false', keyword: '  ' }), null)
  assert.deepEqual(normalizeFolderRule({ unreadOnly: true, includeMuted: 'true', unknown: true }), {
    keyword: '', includeAll: false, unreadOnly: true, groupsOnly: false,
    directChatsOnly: false, pinnedOnly: false, archivedOnly: false, includeMuted: false,
    mentionsOnly: false, draftOnly: false, pendingSendOnly: false, participantPubkeys: [],
    participantMode: 'ANY_OF', participantNot: false, smartFilter: null
  })
})
