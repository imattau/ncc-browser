import assert from 'node:assert/strict'
import test from 'node:test'

import { renderMobileMessageSelectionToolbar, renderMobileSelectedMessageInfo } from '../mobile-message-selection-toolbar.js'

class Stub {
  constructor() { this.textContent = ''; this.classes = new Set() }
  classList = {
    toggle: (name, enabled) => enabled ? this.classes.add(name) : this.classes.delete(name),
    contains: name => this.classes.has(name),
  }
}

function elements() {
  return {
    content: new Stub(), sender: new Stub(), timeLabel: new Stub(), time: new Stub(),
    id: new Stub(), expiryRow: new Stub(), expiry: new Stub(),
  }
}

test('selected message info renders content and retention expiry', () => {
  const view = elements()
  renderMobileSelectedMessageInfo(view, {
    content: 'Hello', sender: 'You', timeLabel: 'Sent', timeText: 'Today',
    messageId: 'event-id', expiry: 'Tomorrow',
  })
  assert.equal(view.content.textContent, 'Hello')
  assert.equal(view.sender.textContent, 'You')
  assert.equal(view.timeLabel.textContent, 'Sent')
  assert.equal(view.time.textContent, 'Today')
  assert.equal(view.id.textContent, 'event-id')
  assert.equal(view.expiryRow.classList.contains('hidden'), false)
  assert.equal(view.expiry.textContent, 'Tomorrow')
})

test('selected message info hides missing expiry and supplies safe empty content', () => {
  const view = elements()
  renderMobileSelectedMessageInfo(view, {
    content: '', sender: 'npub', timeLabel: 'Received', timeText: 'Yesterday', messageId: 'id',
  })
  assert.equal(view.content.textContent, 'No text content')
  assert.equal(view.expiryRow.classList.contains('hidden'), true)
})

test('delete action is hidden by default and enabled only when policy allows it', () => {
  const button = new Stub()
  const toolbar = new Stub()
  const header = new Stub()
  const view = {
    count: new Stub(), copy: new Stub(), forward: new Stub(), info: new Stub(),
    save: new Stub(), reply: new Stub(), delete: button, toolbar, header
  }
  renderMobileMessageSelectionToolbar(view, {
    count: 2, active: true, canCopy: true, canForward: false, canInspect: false,
    canSaveAttachments: false, canReply: false
  })
  assert.equal(button.disabled, true)
  assert.equal(button.classList.contains('hidden'), true)
  renderMobileMessageSelectionToolbar(view, {
    count: 2, active: true, canCopy: true, canForward: false, canInspect: false,
    canSaveAttachments: false, canReply: false, canDelete: true
  })
  assert.equal(button.disabled, false)
  assert.equal(button.classList.contains('hidden'), false)
})
