import assert from 'node:assert/strict'
import test from 'node:test'

import { renderMobileGroupMenu } from '../mobile-group-menu.js'

class MenuButton {
  constructor() {
    this.textContent = ''
    this.classes = new Set()
    this.classList = {
      add: name => this.classes.add(name),
      remove: name => this.classes.delete(name),
      toggle: (name, force) => force ? this.classes.add(name) : this.classes.delete(name)
    }
  }
}

class Menu {
  constructor() {
    this.buttons = new Map(['shared-media', 'clear', 'delete', 'rename', 'pin', 'mute', 'unread', 'archive']
      .map(action => [action, new MenuButton()]))
  }
  querySelector(selector) {
    const action = selector.match(/data-group-action="([^"]+)"/)?.[1]
    return this.buttons.get(action) || null
  }
}

test('group menu projects clear and delete actions from the active runtime capability', () => {
  const menu = new Menu()

  renderMobileGroupMenu(menu, { pinned: false, muted: false, unread: false, archived: false }, { isMarmotApp: false })
  assert.equal(menu.buttons.get('clear').classes.has('hidden'), false)
  assert.equal(menu.buttons.get('delete').classes.has('hidden'), true)

  renderMobileGroupMenu(menu, { pinned: false, muted: false, unread: false, archived: false }, { isMarmotApp: true })
  assert.equal(menu.buttons.get('clear').classes.has('hidden'), true)
  assert.equal(menu.buttons.get('delete').classes.has('hidden'), false)
})
