import assert from 'node:assert/strict'
import test from 'node:test'

import {
  dismissOnboardingEditor,
  onboardingEditorDraftChanged,
  snapshotOnboardingEditorDraft,
} from '../onboarding-editor-draft.js'
import { collectMobileOnboardingEdit, mergeMobileLinkedDeviceRoster, mobileAccountSetupFailureMessage, mountMobileAccountSettings, onboardingEditorProposal, renderMobileAccountDeviceSummary, renderMobileDeviceLinkState, renderMobileLinkedDevices, renderMobileOnboardingEditorFields, renderMobileOnboardingProposal } from '../mobile-account-settings.js'

class ElementStub {
  constructor(tagName) {
    this.tagName = tagName
    this.children = []
    this.dataset = {}
    this.attributes = {}
    this.value = ''
    this.classes = new Set()
    this.classList = { toggle: (name, enabled) => enabled ? this.classes.add(name) : this.classes.delete(name) }
  }
  append(...children) { this.children.push(...children) }
  prepend(...children) { this.children.unshift(...children) }
  replaceChildren(...children) { this.children = [...children] }
  setAttribute(name, value) { this.attributes[name] = value }
  getAttribute(name) { return this.attributes[name] }
}

const documentRef = {
  createElement: tagName => new ElementStub(tagName),
  createTextNode: textContent => Object.assign(new ElementStub('#text'), { textContent }),
}

function makeEditor(fields = []) {
  const classes = new Set(['hidden'])
  return {
    dataset: {},
    classList: {
      add(name) { classes.add(name) },
      remove(name) { classes.delete(name) },
      contains(name) { return classes.has(name) },
    },
    querySelectorAll() { return fields },
  }
}

function makeField(key, identity, value) {
  return { dataset: { [key]: identity }, value }
}

test('Account settings offers optional metadata refresh without exposing onboarding steps', () => {
  const template = { content: {}, innerHTML: '' }
  const parent = { replaceChildren(...children) { this.children = [...children] } }
  mountMobileAccountSettings(parent, { createElement: () => template })
  assert.match(template.innerHTML, /id="refreshAccountMetadataButton"[^>]*hidden[^>]*>Refresh account details/)
  assert.match(template.innerHTML, /id="marmotOnboardingSteps"[^>]*hidden/)
  assert.deepEqual(parent.children, [template.content])
})

test('onboarding editor detects changed profile, follow, and relay drafts', () => {
  const fields = [
    makeField('profileField', 'name', 'Alice'),
    makeField('followList', 'follows', 'a'.repeat(64)),
    makeField('relayRole', 'read_relays', 'wss://relay.example'),
  ]
  const editor = makeEditor(fields)
  editor.classList.remove('hidden')
  editor.dataset.initialDraft = snapshotOnboardingEditorDraft(editor)
  assert.equal(onboardingEditorDraftChanged(editor), false)

  fields[1].value = 'b'.repeat(64)
  assert.equal(onboardingEditorDraftChanged(editor), true)
})

test('discovery relay drafts are tracked and hidden editors are not dirty', () => {
  const editor = makeEditor([makeField('discoveryRelays', 'discovery_relays', '')])
  editor.classList.remove('hidden')
  editor.dataset.initialDraft = snapshotOnboardingEditorDraft(editor)
  editor.querySelectorAll()[0].value = 'wss://discovery.example'
  assert.equal(onboardingEditorDraftChanged(editor), true)

  editor.classList.add('hidden')
  assert.equal(onboardingEditorDraftChanged(editor), false)
})

test('dismissing the editor clears its draft snapshot', () => {
  const editor = makeEditor([makeField('profileField', 'name', 'Alice')])
  editor.classList.remove('hidden')
  editor.dataset.initialDraft = snapshotOnboardingEditorDraft(editor)
  editor.querySelectorAll()[0].value = 'Bob'
  dismissOnboardingEditor(editor)

  assert.equal(editor.classList.contains('hidden'), true)
  assert.equal(Object.hasOwn(editor.dataset, 'initialDraft'), false)
  assert.equal(onboardingEditorDraftChanged(editor), false)
})

test('mobile onboarding editor renders profile, follows, discovery, and relay fields from proposals', () => {
  const fields = new ElementStub('div')
  renderMobileOnboardingEditorFields(fields, 'EditProfile', 'Profile', { profile: { name: 'Alice', about: 'Hello', website: 'nsite://alice/site' } }, documentRef)
  const profileInputs = fields.children.flatMap(child => child.children || []).filter(child => child.dataset.profileField)
  assert.equal(profileInputs.find(field => field.dataset.profileField === 'name').value, 'Alice')
  assert.equal(profileInputs.find(field => field.dataset.profileField === 'name').required, true)
  assert.equal(profileInputs.find(field => field.dataset.profileField === 'about').tagName, 'textarea')
  assert.equal(profileInputs.find(field => field.dataset.profileField === 'website').value, 'nsite://alice/site')
  assert.equal(profileInputs.find(field => field.dataset.profileField === 'website').type, 'url')
  assert.match(fields.children.find(child => child.className === 'field-hint').textContent, /valid http:\/\/ or https:\/\/ URL/)

  renderMobileOnboardingEditorFields(fields, 'EditFollows', 'Follows', { follows: ['a'.repeat(64)] }, documentRef)
  assert.equal(fields.children[0].children[0].dataset.followList, 'follows')
  assert.equal(fields.children[0].children[0].value, 'a'.repeat(64))

  renderMobileOnboardingEditorFields(fields, 'EditDiscoveryRelays', 'Profile', {}, documentRef)
  assert.equal(fields.children[0].children[0].dataset.discoveryRelays, 'discovery_relays')
  assert.match(fields.children[1].textContent, /do not become your published read or write relays/)

  renderMobileOnboardingEditorFields(fields, 'EditRelays', 'Relays', { read_relays: ['wss://read'], write_relays: ['wss://write'] }, documentRef)
  assert.deepEqual(fields.children.slice(0, 2).map(label => label.children[0].dataset.relayRole), ['read_relays', 'write_relays'])
  renderMobileOnboardingEditorFields(fields, 'EditRelays', 'InboxRelays', { read_relays: ['wss://inbox'], write_relays: ['wss://ignored'] }, documentRef)
  assert.equal(fields.children[0].children[0].getAttribute('aria-label'), 'Inbox relays')
  assert.equal(fields.children.length, 2)
})

test('profile edit sends explicit clears for typed fields and null for legacy website', () => {
  const editor = makeEditor([
    makeField('profileField', 'about', '  '),
    makeField('profileField', 'picture', ''),
    makeField('profileField', 'website', '  ')
  ])
  assert.deepEqual(collectMobileOnboardingEdit(editor, 'EditProfile'), {
    about: '', picture: '', website: null
  })
})

test('malformed profile editor can use discovered metadata without overriding a Rust proposal', () => {
  const profile = { name: 'Alice', website: 'nsite://alice/site' }
  assert.deepEqual(onboardingEditorProposal(null, profile), { profile })
  const proposal = { profile: { name: 'Reviewed Alice' } }
  assert.equal(onboardingEditorProposal(proposal, profile), proposal)
  assert.equal(onboardingEditorProposal(null, null), null)
})

test('inbox relay edits send an explicit empty write-relay list to MarmotApp', () => {
  const inbox = makeEditor([makeField('relayRole', 'read_relays', ' wss://inbox.example \n')])
  assert.deepEqual(collectMobileOnboardingEdit(inbox, 'EditRelays'), {
    read_relays: ['wss://inbox.example'],
    write_relays: [],
  })

  const relays = makeEditor([
    makeField('relayRole', 'read_relays', 'wss://read.example'),
    makeField('relayRole', 'write_relays', 'wss://write.example'),
  ])
  assert.deepEqual(collectMobileOnboardingEdit(relays, 'EditRelays'), {
    read_relays: ['wss://read.example'],
    write_relays: ['wss://write.example'],
  })
})

test('mobile onboarding proposal preserves safe review copy and complete relay/follow summary', () => {
  const target = new ElementStub('div')
  renderMobileOnboardingProposal(target, {
    inconclusive: true,
    profile: { name: 'Alice', website: 'https://example.org', ignored: { unsafe: true } },
    read_relays: ['wss://read'],
    write_relays: ['wss://write'],
    follows: ['a'.repeat(64)],
    relay_repair: { mode: 'remove', changes: [{ disposition: 'Removed', endpoint: 'wss://bad', role: 'read' }] }
  }, documentRef)
  assert.equal(target.children.length, 1)
  const [card] = target.children
  assert.match(card.children[1].textContent, /inconclusive/)
  assert.match(card.children[2].textContent, /name: Alice/)
  assert.match(card.children[2].textContent, /website: https:\/\/example.org/)
  assert.doesNotMatch(card.children[2].textContent, /ignored/)
  assert.match(card.children[2].textContent, /Read relays:/)
  assert.match(card.children[2].textContent, /Followed public keys \(1\)/)
  assert.match(card.children[2].textContent, /Removed · wss:\/\/bad · read/)
})

test('mobile onboarding proposal makes an explicit website clear visible for approval', () => {
  const target = new ElementStub('div')
  renderMobileOnboardingProposal(target, {
    profile: { name: 'Alice', about: '', picture: '', website: null }
  }, documentRef)
  assert.match(target.children[0].children[2].textContent, /about: clear/)
  assert.match(target.children[0].children[2].textContent, /picture: clear/)
  assert.match(target.children[0].children[2].textContent, /website: clear/)
})

test('mobile linked-device cards preserve settings and action routing metadata', () => {
  const target = new ElementStub('div')
  renderMobileLinkedDevices(target, [
    { label: 'Laptop', slot_id_hex: 'slot-a', platform: 'Linux', client: 'NCC', linked_at: 1, add_to_all_chats: true, bring_history: false, keep_while_inactive: true },
    { label: 'Phone', slot_id_hex: 'slot-b', is_this_device: true, removal_pending: true },
  ], documentRef)

  assert.equal(target.children.length, 2)
  const [laptop, phone] = target.children
  assert.equal(laptop.children[0].textContent, 'Laptop')
  assert.match(laptop.children[1].textContent, /Linux · NCC · Linked/)
  assert.equal(laptop.children.find(child => child.dataset?.deviceLabel !== undefined).value, 'Laptop')
  assert.deepEqual(laptop.children.filter(child => child.dataset?.deviceAction).map(child => [child.dataset.deviceAction, child.dataset.slotId]), [
    ['rename', 'slot-a'], ['settings', 'slot-a'], ['remove', 'slot-a'],
  ])
  const settings = laptop.children.find(child => child.className === 'device-link-options')
  assert.deepEqual(settings.children.map(row => [row.children[0].dataset.deviceSetting, row.children[0].checked]), [
    ['addToAllChats', true], ['bringHistory', false], ['keepWhileInactive', true],
  ])
  assert.equal(phone.children[0].textContent, 'Phone · This device')
  assert.equal(phone.children.some(child => child.dataset?.deviceAction === 'remove'), false)
})

test('mobile device-link cards render comparison codes and preserve shell actions', () => {
  const target = new ElementStub('div')
  renderMobileDeviceLinkState(target, {
    new_device: {
      state: 'comparing',
      code: [{ emoji: '🔐', description: 'lock' }],
    },
    prompts: [{
      prompt_id: 'prompt-1',
      status: { state: 'comparing', code: [{ emoji: '🌙', description: 'moon' }] },
    }],
    device_group_stalled: true,
  }, documentRef)

  assert.equal(target.children.length, 3)
  assert.equal(target.children[0].children[0].textContent, 'Compare device codes')
  assert.equal(target.children[0].children[2].getAttribute('aria-label'), 'lock')
  assert.deepEqual(target.children[0].children.slice(3).map(button => [button.dataset.deviceAction, button.textContent]), [
    ['confirm', 'They match'], ['cancel', 'Cancel link'],
  ])
  assert.deepEqual(target.children[1].children.slice(3).map(button => [button.dataset.deviceAction, button.dataset.promptId]), [
    ['link', 'prompt-1'], ['decline', 'prompt-1'],
  ])
  assert.equal(target.children[2].children[0].textContent, 'Device group needs repair')
})

test('mobile account summary explains connection, unavailable state, and linked devices', () => {
  const target = new ElementStub('p')
  renderMobileAccountDeviceSummary(target, { accountRef: null })
  assert.match(target.textContent, /sync encrypted chats and invitations/)
  renderMobileAccountDeviceSummary(target, { accountRef: 'account', deviceState: { available: false, error: 'offline' } })
  assert.match(target.textContent, /could not be loaded: offline/)
  renderMobileAccountDeviceSummary(target, {
    accountRef: 'account',
    deviceState: { available: true, chat_count: 3, devices: [
      { label: 'Desktop', is_this_device: true }, { platform: 'Android' },
    ] },
  })
  assert.equal(target.textContent, '3 encrypted conversations. Linked devices (2): Desktop (this device), Android')
})

test('pending onboarding exposes one progress indicator instead of duplicate account status', () => {
  const target = new ElementStub('p')
  renderMobileAccountDeviceSummary(target, {
    accountRef: 'account', connecting: true, onboardingPending: true
  })
  assert.equal(target.classes.has('hidden'), true)
  assert.equal(target.textContent, '')
  assert.equal(target.attributes['aria-busy'], 'true')

  renderMobileAccountDeviceSummary(target, { accountRef: 'account', connecting: true })
  assert.equal(target.classes.has('hidden'), false)
  assert.equal(target.classes.has('account-setup-progress'), true)
  assert.match(target.textContent, /Setting up your secure account/)
})

test('account onboarding failures give a retry step without exposing MarmotApp internals', () => {
  const internal = new Error('MarmotApp onboarding step InboxRelays failed: RelayQuorumUnavailable')
  assert.equal(mobileAccountSetupFailureMessage(internal, true),
    'Check your connection and choose Connect account to retry.')
  assert.equal(mobileAccountSetupFailureMessage(Object.assign(new Error(), { code: 'ONBOARDING_INCOMPLETE' }), true),
    'Account setup needs one more step. Choose Connect account to continue.')
  assert.equal(mobileAccountSetupFailureMessage(Object.assign(new Error(), { code: 'ONBOARDING_CONTINUATION_DECLINED' }), true),
    'Account setup is paused. Choose Connect account to continue when you are ready.')
  assert.equal(mobileAccountSetupFailureMessage(new Error('Browser signer is unavailable.'), false),
    'Browser signer is unavailable.')
})

test('scoped linked-device refresh merges only a valid roster and retains prior account state on failure', () => {
  const prior = { available: true, chat_count: 3, chats: ['chat'], devices: [{ label: 'Laptop' }] }
  assert.equal(mergeMobileLinkedDeviceRoster(prior, { available: false, devices: [], error: 'offline' }), prior)
  assert.equal(mergeMobileLinkedDeviceRoster(prior, { available: true }), prior)

  const devices = [{ label: 'Phone' }]
  assert.deepEqual(mergeMobileLinkedDeviceRoster(prior, { available: true, devices }), {
    ...prior,
    devices,
  })
  assert.deepEqual(mergeMobileLinkedDeviceRoster(null, { available: true, devices }), { devices })
})
