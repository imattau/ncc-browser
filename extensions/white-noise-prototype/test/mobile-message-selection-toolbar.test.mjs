import assert from 'node:assert/strict'
import test from 'node:test'

import { renderMobileSelectedMessageInfo } from '../mobile-message-selection-toolbar.js'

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
