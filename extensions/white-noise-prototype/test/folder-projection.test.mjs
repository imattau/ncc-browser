import test from 'node:test'
import assert from 'node:assert/strict'
import { removeDeletedFolderAssignment, sortChatsForFolder, visibleChatFolders } from '../folder-projection.js'

test('empty folders are hidden unless the folder is configured to remain visible', () => {
  const folders = [
    { id: 'used', showWhenEmpty: false },
    { id: 'empty-hidden', showWhenEmpty: false },
    { id: 'empty-visible', showWhenEmpty: true }
  ]
  const chats = [{ folderId: 'used' }, { folderId: null }]

  assert.deepEqual(visibleChatFolders(folders, chats).map(folder => folder.id), ['used', 'empty-visible'])
})

test('folder sorts support name, unread-first, and stable recent order without mutating input', () => {
  const chats = [
    { id: 'b', name: 'Beta', unread: false, pinned: false, order: 0 },
    { id: 'a', name: 'Alpha', unread: true, pinned: false, order: 1 },
    { id: 'p', name: 'Pinned', unread: false, pinned: true, order: 2 }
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
