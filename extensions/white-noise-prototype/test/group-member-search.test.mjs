import test from 'node:test'
import assert from 'node:assert/strict'
import { memberMatchesSearch } from '../group-member-search.js'
import { mountMobileGroupMemberList, renderMobileGroupDetails } from '../mobile-group-details.js'
import { mountMobileInviteDeliveryStatus } from '../mobile-invite-delivery.js'

class ElementStub {
  constructor(tagName, ownerDocument) {
    this.tagName = tagName
    this.ownerDocument = ownerDocument
    this.children = []
    this.attributes = {}
    this.listeners = {}
    this.classList = { add() {}, remove() {} }
    this.value = ''
  }
  append(...children) { this.children.push(...children) }
  replaceChildren(...children) { this.children = [...children] }
  setAttribute(name, value) { this.attributes[name] = value }
  addEventListener(name, callback) { this.listeners[name] = callback }
}

const documentRef = { createElement: tag => new ElementStub(tag, documentRef) }

test('member search matches resolved names, explicit display names, and public keys', () => {
  const member = { member_id_hex: 'a1B2c3', display_name: '' }
  assert.equal(memberMatchesSearch(member, { name: 'Alice Example' }, 'alice'), true)
  assert.equal(memberMatchesSearch({ ...member, display_name: 'Group Alias' }, { name: 'Alice Example' }, 'alias'), true)
  assert.equal(memberMatchesSearch(member, null, 'B2C'), true)
  assert.equal(memberMatchesSearch(member, { name: 'Alice Example' }, 'nobody'), false)
  assert.equal(memberMatchesSearch(member, null, '  '), true)
})

test('mobile group details owns accessible member search and empty states', () => {
  const parent = new ElementStub('section', documentRef)
  const members = [{ name: 'Alice' }, { name: 'Bob' }]
  const view = mountMobileGroupMemberList(parent, members, {
    documentRef,
    matches: (member, query) => member.name.toLowerCase().includes(query.toLowerCase()),
    renderMember: (list, member) => {
      const row = documentRef.createElement('article')
      row.textContent = member.name
      list.append(row)
    }
  })
  assert.equal(view.heading.textContent, 'Members')
  assert.equal(view.search.attributes['aria-label'], 'Search group members')
  assert.equal(view.list.attributes['aria-live'], 'polite')
  assert.deepEqual(view.list.children.map(row => row.textContent), ['Alice', 'Bob'])
  view.search.value = 'bob'
  view.search.listeners.input()
  assert.deepEqual(view.list.children.map(row => row.textContent), ['Bob'])
  view.search.value = 'nobody'
  view.search.listeners.input()
  assert.equal(view.list.children[0].textContent, 'No members match this search.')
})

test('group detail and roster components render one Members heading and an accessible delivery region', () => {
  const parent = new ElementStub('section', documentRef)
  renderMobileGroupDetails(parent, { name: 'Team' }, {
    name: 'Team', description: '', member_count: 1, relays: [], retention_seconds: 0,
    media_enabled: true, media_locator_kinds: [], self_is_admin: false
  }, { documentRef })
  mountMobileGroupMemberList(parent, [], { documentRef })
  const headings = parent.children.filter(child => child.tagName === 'h3' && child.textContent === 'Members')
  assert.equal(headings.length, 1)
  const status = mountMobileInviteDeliveryStatus(parent, documentRef)
  assert.equal(status.attributes['aria-live'], 'polite')
  assert.equal(status.attributes['aria-label'], 'Invitation delivery status')
})

test('quarantined group details expose retry or the required reconnect recovery step', () => {
  const parent = new ElementStub('section', documentRef)
  let retried = false
  renderMobileGroupDetails(parent, { name: 'Damaged' }, {
    recoveryRequired: true,
    hydration_quarantine_reason: 'openmls_load_failed'
  }, { documentRef, onRetryHydration: () => { retried = true } })

  assert.deepEqual(parent.children.slice(0, 2).map(row => row.children[1].textContent), [
    'Group recovery required', 'openmls load failed'
  ])
  assert.equal(parent.children[2].textContent, 'Retry group recovery')
  parent.children[2].listeners.click()
  assert.equal(retried, true)

  const rewind = new ElementStub('section', documentRef)
  renderMobileGroupDetails(rewind, { name: 'Damaged' }, {
    recoveryRequired: true,
    hydration_quarantine_reason: 'rewind_restore_failed'
  }, { documentRef, onRetryHydration: () => { throw new Error('must reconnect instead') } })
  assert.equal(rewind.children[2].children[1].textContent, 'Reconnect this account to restore the saved group state.')
})
