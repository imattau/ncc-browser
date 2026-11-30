import test from 'node:test'
import assert from 'node:assert/strict'
import { createMarmotAppSession, createMarmotUiOperations } from '../marmot-app-session.js'

test('an active MarmotApp account selects the Rust runtime without a compatibility client', () => {
  const session = createMarmotAppSession('nostr-pubkey', 'account-ref', 'marmot-identity')
  assert.equal(session.backend, 'marmot-app')
  assert.equal(session.pubkey, 'nostr-pubkey')
  assert.equal(session.accountRef, 'account-ref')
  assert.equal(session.marmotIdentity, 'marmot-identity')
  assert.equal(session.client, null)
  assert.equal(session.live, null)
})

test('an absent MarmotApp account leaves the compatibility runtime available', () => {
  assert.equal(createMarmotAppSession('nostr-pubkey', null), null)
  assert.equal(createMarmotAppSession('nostr-pubkey', '   '), null)
})

test('shared reaction action binds add and remove to the MarmotApp account', async () => {
  const calls = []
  const session = createMarmotAppSession('nostr-pubkey', 'account-ref')
  const operations = createMarmotUiOperations(session, {
    marmot: {
      reactToMessage: async (...args) => calls.push(['add', ...args]),
      unreactFromMessage: async (...args) => calls.push(['remove', ...args])
    },
    compatibility: { react: async () => { throw new Error('wrong backend') } }
  })
  const group = { marmotApp: true, idStr: 'group-hex' }
  const target = { id: 'event-id' }

  assert.equal(await operations.toggleReaction(group, target, '❤️', false), 'added')
  assert.equal(await operations.toggleReaction(group, target, '❤️', true), 'removed')
  assert.deepEqual(calls, [
    ['add', 'account-ref', 'group-hex', 'event-id', '❤️'],
    ['remove', 'account-ref', 'group-hex', 'event-id', '❤️']
  ])
})

test('shared reaction action delegates compatibility sessions to their client', async () => {
  const client = { backend: 'marmot-wasm' }
  let args
  const operations = createMarmotUiOperations({ client }, {
    marmot: { reactToMessage: async () => { throw new Error('wrong backend') } },
    compatibility: {
      react: async (...values) => {
        args = values
        return { action: 'added' }
      }
    }
  })
  const group = { id: new Uint8Array([1, 2]) }
  const target = { id: 'event-id' }

  assert.equal(await operations.toggleReaction(group, target, '🎉', false), 'added')
  assert.deepEqual(args, [client, group.id, target, '🎉'])
})

test('shared poll actions normalize and bind MarmotApp calls to the account', async () => {
  const calls = []
  const session = createMarmotAppSession('nostr-pubkey', 'account-ref')
  const operations = createMarmotUiOperations(session, {
    marmot: {
      createPoll: async (...args) => calls.push(['create', ...args]),
      castPollVote: async (...args) => calls.push(['vote', ...args])
    },
    compatibility: {}
  })
  const group = { marmotApp: true, idStr: 'group-hex' }

  await operations.createPoll(group, ' Question ', [' First ', 'Second '], 'singlechoice')
  await operations.castPollVote(group, 'poll-id', ['option-id'])
  assert.deepEqual(calls, [
    ['create', 'account-ref', 'group-hex', 'Question', ['First', 'Second'], 'singlechoice'],
    ['vote', 'account-ref', 'group-hex', 'poll-id', ['option-id']]
  ])
})

test('shared poll actions delegate compatibility calls without changing their inputs', async () => {
  const client = { backend: 'marmot-wasm' }
  const calls = []
  const operations = createMarmotUiOperations({ client }, {
    marmot: {},
    compatibility: {
      createPoll: async (...args) => calls.push(['create', ...args]),
      votePoll: async (...args) => calls.push(['vote', ...args])
    }
  })
  const group = { id: new Uint8Array([3, 4]) }
  const options = [' First ', 'Second ']
  await operations.createPoll(group, ' Question ', options, 'singlechoice')
  await operations.castPollVote(group, 'poll-id', ['option-id'])
  assert.deepEqual(calls, [
    ['create', client, group.id, ' Question ', options, 'singlechoice'],
    ['vote', client, group.id, 'poll-id', ['option-id']]
  ])
})
