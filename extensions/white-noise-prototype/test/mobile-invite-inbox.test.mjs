import assert from 'node:assert/strict'
import test from 'node:test'

import { renderMobileInviteInbox } from '../mobile-invite-inbox.js'
import { isWelcomeRetryUnavailableError, mountMobileInviteDeliveryStatus, projectMobileInviteDeliveryStatus, renderMobileInviteDeliveryStatus } from '../mobile-invite-delivery.js'
import { hideMobileInviteReview, projectMobileInviteReview, showMobileInviteReview } from '../mobile-invite-review.js'

class Element {
  constructor(tagName) {
    this.tagName = tagName
    this.children = []
    this.listeners = new Map()
    this.dataset = {}
    this.classes = new Set()
    this.classList = {
      add: name => this.classes.add(name),
      remove: name => this.classes.delete(name),
      toggle: (name, force) => force ? this.classes.add(name) : this.classes.delete(name)
    }
    this.focused = false
  }
  set className(value) { this.classes = new Set(String(value).split(/\s+/).filter(Boolean)) }
  get className() { return [...this.classes].join(' ') }
  append(...nodes) { this.children.push(...nodes) }
  setAttribute() {}
  replaceChildren(...nodes) { this.children = [...nodes] }
  addEventListener(name, listener) { this.listeners.set(name, listener) }
  click() { this.listeners.get('click')?.({ target: this }) }
  focus() { this.focused = true }
}

const documentRef = {
  createElement: tag => new Element(tag),
  createTextNode: textContent => ({ textContent })
}

test('mobile invitation delivery renders retry controls only for explicitly queued Welcome records', () => {
  const section = mountMobileInviteDeliveryStatus(new Element('div'), documentRef)
  renderMobileInviteDeliveryStatus(section, {
    groupId: 'group',
    documentRef,
    queuedWelcomes: [
      { recipient_hex: 'retryable', message_id_hex: 'welcome-retry' },
      { recipient_hex: 'stale', message_id_hex: 'welcome-stale' },
      { recipient_hex: 'expired', message_id_hex: 'welcome-expired' }
    ],
    deliveries: [{ devices: [
      { delivery_id_hex: 'welcome-retry', state: { sending: { last_problem: 'relays_unreachable' } } },
      { delivery_id_hex: 'welcome-accepted', state: 'relay_accepted' },
      { delivery_id_hex: 'welcome-expired', state: { undeliverable: { cause: 'deadline' } } }
    ] }]
  })

  const retryButtons = section.children.flatMap(node => node.children || [])
    .filter(node => node.dataset?.retryWelcomeId)
  assert.deepEqual(retryButtons.map(button => button.dataset.retryWelcomeId), ['welcome-retry'])
  assert.ok(section.children.some(node => /retryable is still queued for delivery/.test(node.textContent)))
  assert.equal(section.children.some(node => /retryable \(sending\)/.test(node.textContent)), false)
  assert.ok(section.children.some(node => /no longer awaiting delivery/.test(node.textContent)))
  assert.ok(section.children.some(node => /no longer retryable \(undeliverable\)/.test(node.textContent)))
})

test('mobile invitation delivery avoids stale claims and retry controls when status is unavailable', () => {
  const section = mountMobileInviteDeliveryStatus(new Element('div'), documentRef)
  renderMobileInviteDeliveryStatus(section, {
    documentRef,
    deliveryStatusAvailable: false,
    historyError: 'temporary failure',
    queuedWelcomes: [{ recipient_hex: 'recipient', message_id_hex: 'welcome' }]
  })
  const allNodes = section.children.flatMap(node => [node, ...(node.children || [])])
  assert.equal(allNodes.some(node => node.dataset?.retryWelcomeId), false)
  assert.ok(allNodes.some(node => /retry status is unavailable/.test(node.textContent)))
  assert.ok(allNodes.some(node => /could not be loaded/.test(node.textContent)))
})

test('keeps queued Welcome rows visible when Rust delivery history is unavailable', () => {
  const status = projectMobileInviteDeliveryStatus({
    groupId: 'group',
    deliveries: [],
    pendingWelcomes: [{ group_id_hex: 'group', recipient_hex: 'recipient', message_id_hex: 'welcome' }]
  })
  const section = mountMobileInviteDeliveryStatus(new Element('div'), documentRef)
  renderMobileInviteDeliveryStatus(section, {
    ...status,
    groupId: 'group',
    deliveryStatusAvailable: false,
    historyError: 'temporary failure',
    documentRef
  })

  const allNodes = section.children.flatMap(node => [node, ...(node.children || [])])
  assert.ok(allNodes.some(node => /Welcome to recipient is queued, but its retry status is unavailable/.test(node.textContent)))
  assert.equal(allNodes.some(node => node.dataset?.retryWelcomeId), false)
})

test('retains stale and unavailable queued Welcome explanations without exposing unsafe retry buttons', () => {
  const status = projectMobileInviteDeliveryStatus({
    groupId: 'group',
    deliveries: [{ group_id_hex: 'group', devices: [
      { delivery_id_hex: 'welcome-retry', state: 'waiting' },
      { delivery_id_hex: 'welcome-terminal', state: 'cancelled' }
    ] }],
    pendingWelcomes: [
      { group_id_hex: 'group', recipient_hex: 'retry', message_id_hex: 'welcome-retry' },
      { group_id_hex: 'group', recipient_hex: 'stale', message_id_hex: 'welcome-stale' },
      { group_id_hex: 'group', recipient_hex: 'terminal', message_id_hex: 'welcome-terminal' },
      { group_id_hex: 'group', recipient_hex: 'unavailable', message_id_hex: 'welcome-unavailable' }
    ],
    unavailableIds: new Set(['welcome-unavailable'])
  })
  const section = mountMobileInviteDeliveryStatus(new Element('div'), documentRef)
  renderMobileInviteDeliveryStatus(section, { ...status, groupId: 'group', documentRef })

  const allNodes = section.children.flatMap(node => [node, ...(node.children || [])])
  assert.ok(allNodes.some(node => /stale is no longer awaiting delivery/.test(node.textContent)))
  assert.ok(
    allNodes.some(node => /terminal is no longer retryable \(cancelled\)/.test(node.textContent)),
    `Unexpected Welcome status rows: ${allNodes.map(node => node.textContent).join(' | ')}`
  )
  assert.ok(allNodes.some(node => /unavailable is listed as pending, but its sent copy is unavailable/.test(node.textContent)))
  assert.deepEqual(allNodes.filter(node => node.dataset?.retryWelcomeId).map(node => node.dataset.retryWelcomeId), ['welcome-retry'])
})

test('a Welcome with a missing outbound copy is explained and stays out of the retry controls', () => {
  assert.equal(isWelcomeRetryUnavailableError(new Error('stored message is not an outbound sent record')), true)
  assert.equal(isWelcomeRetryUnavailableError(new Error('This Welcome is no longer queued for retry. Refresh invitation status and try again.')), true)
  assert.equal(isWelcomeRetryUnavailableError(new Error('relay unavailable')), false)

  const section = mountMobileInviteDeliveryStatus(new Element('div'), documentRef)
  renderMobileInviteDeliveryStatus(section, {
    groupId: 'group',
    documentRef,
    deliveries: [{ devices: [{ delivery_id_hex: 'welcome', state: 'waiting' }] }],
    unavailableWelcomes: [{ recipient_hex: 'recipient', message_id_hex: 'welcome' }]
  })

  const allNodes = section.children.flatMap(node => [node, ...(node.children || [])])
  assert.equal(allNodes.some(node => node.dataset?.retryWelcomeId), false)
  assert.ok(allNodes.some(node => /sent copy is unavailable for retry/.test(node.textContent)))
})

test('an expired Welcome with a missing outbound copy is described as terminal', () => {
  const section = mountMobileInviteDeliveryStatus(new Element('div'), documentRef)
  renderMobileInviteDeliveryStatus(section, {
    groupId: 'group',
    documentRef,
    deliveries: [{ devices: [{
      delivery_id_hex: 'welcome-expired',
      state: { undeliverable: { cause: 'deadline' } }
    }] }],
    unavailableWelcomes: [{ recipient_hex: 'recipient', message_id_hex: 'welcome-expired' }]
  })

  const allNodes = section.children.flatMap(node => [node, ...(node.children || [])])
  assert.equal(allNodes.some(node => node.dataset?.retryWelcomeId), false)
  assert.ok(allNodes.some(node => /undeliverable and cannot be retried/.test(node.textContent)))
})

test('mobile invitation inbox renders shared cards and delegates dismiss and review actions', () => {
  const section = new Element('section')
  const reviewed = []
  const dismissed = []
  const invitations = [
    { kind: 'compatibility', title: 'Old invitation', detail: 'Invited by Alice', item: { id: 1 } },
    { kind: 'marmot-app', title: 'Rust invitation', detail: 'Authenticated invite', item: { id: 2 } }
  ]

  const cards = renderMobileInviteInbox(section, invitations, {
    documentRef,
    onDismissAll: button => dismissed.push(button),
    onReview: (invitation, button) => reviewed.push([invitation, button])
  })

  assert.equal(section.classes.has('hidden'), false)
  assert.equal(section.children.length, 3)
  assert.deepEqual(cards.map(card => card.details.textContent), ['Invited by Alice', 'Authenticated invite'])
  section.children[0].children[1].click()
  cards[1].element.children[2].children[0].click()
  assert.equal(dismissed.length, 1)
  assert.equal(reviewed.length, 1)
  assert.equal(reviewed[0][0], invitations[1])
})

test('mobile invitation inbox clears and hides when no invitations remain', () => {
  const section = new Element('section')
  section.append(new Element('article'))
  section.classes.add('hidden')

  assert.deepEqual(renderMobileInviteInbox(section, [], { documentRef }), [])
  assert.deepEqual(section.children, [])
  assert.equal(section.classes.has('hidden'), true)
})

test('mobile invite review projects compatibility acceptance and dismissal copy', () => {
  const joinable = projectMobileInviteReview({
    kind: 'compatibility',
    item: {
      canJoin: true,
      preview: { inviter: 'author-key', group: { name: 'Field notes', relays: ['wss://one', 'wss://two'] } }
    },
    formatPubkey: () => 'Alice'
  })
  assert.deepEqual(joinable, {
    title: 'Field notes',
    details: 'Invited by Alice · 2 group relays',
    notice: 'Joining adds this encrypted group to the connected account.',
    canAccept: true,
    acceptLabel: 'Accept invitation',
    declineLabel: 'Dismiss'
  })

  const unavailable = projectMobileInviteReview({
    kind: 'compatibility',
    item: { canJoin: false, preview: {} }
  })
  assert.equal(unavailable.canAccept, false)
  assert.equal(unavailable.declineLabel, 'Dismiss invitation')
  assert.match(unavailable.notice, /no longer has the information/i)
})

test('mobile invite review projects authenticated MarmotApp invitation copy', () => {
  const review = projectMobileInviteReview({
    kind: 'marmot-app',
    item: { row: { group_name: 'Fallback title', relays: ['wss://one'] }, presentation: { title: 'Community' } },
    formatTitle: value => value
  })
  assert.deepEqual(review, {
    title: 'Community',
    details: '1 group relay',
    notice: 'This authenticated White Noise invitation will add the group to this MarmotApp account.',
    canAccept: true,
    acceptLabel: 'Join group',
    declineLabel: 'Decline'
  })
})

test('mobile invite review owns inbox visibility and page focus transitions', () => {
  const inbox = new Element('section')
  const mainView = new Element('main')
  const review = new Element('section')
  review.classes.add('hidden')

  showMobileInviteReview(review, mainView, inbox)
  assert.equal(inbox.classes.has('hidden'), true)
  assert.equal(mainView.classes.has('invite-review-open'), true)
  assert.equal(review.classes.has('hidden'), false)
  assert.equal(review.focused, true)

  hideMobileInviteReview(review, mainView)
  assert.equal(mainView.classes.has('invite-review-open'), false)
  assert.equal(review.classes.has('hidden'), true)
})
