import assert from 'node:assert/strict'
import test from 'node:test'
import { discardInvitesForExistingGroups } from './existing-group-invites.js'

const existingGroupId = Uint8Array.from([0xde, 0xad, 0xbe, 0xef])
const missingGroupId = Uint8Array.from([0xca, 0xfe, 0xba, 0xbe])

function createClient() {
  const markedRead = []
  return {
    markedRead,
    groups: { loadAll: async () => [{ idStr: 'deadbeef' }] },
    invites: { markAsRead: async id => markedRead.push(id) },
    readInviteGroupInfo: async rumor => {
      if (rumor.invalid) throw new Error('invalid welcome')
      return { groupContext: { groupId: rumor.groupId } }
    }
  }
}

test('marks repeated welcomes for an already joined group as read', async () => {
  const client = createClient()
  const pending = await discardInvitesForExistingGroups(client, [
    { id: 'welcome-1', groupId: existingGroupId },
    { id: 'welcome-2', groupId: existingGroupId },
    { id: 'welcome-3', groupId: existingGroupId },
    { id: 'welcome-new', groupId: missingGroupId }
  ])

  assert.deepEqual(client.markedRead, ['welcome-1', 'welcome-2', 'welcome-3'])
  assert.deepEqual(pending.map(invite => invite.id), ['welcome-new'])
})

test('keeps welcomes visible when their group metadata cannot be read', async () => {
  const client = createClient()
  const pending = await discardInvitesForExistingGroups(client, [
    { id: 'welcome-invalid', invalid: true }
  ])

  assert.deepEqual(pending.map(invite => invite.id), ['welcome-invalid'])
  assert.deepEqual(client.markedRead, [])
})
