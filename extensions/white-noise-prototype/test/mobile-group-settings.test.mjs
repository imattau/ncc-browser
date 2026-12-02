import assert from 'node:assert/strict'
import test from 'node:test'

import { mountMobileGroupSettingsForm } from '../mobile-group-settings.js'

class Parent {
  replaceChildren(...children) { this.children = children }
}

class Template {
  content = { firstElementChild: { id: 'groupSettingsForm' } }
  set innerHTML(value) { this.markup = value }
}

test('group relay and retention controls belong to the shared visible mobile form', () => {
  const template = new Template()
  const parent = new Parent()
  const form = mountMobileGroupSettingsForm(parent, { createElement: () => template })

  assert.equal(parent.children[0], form)
  assert.match(template.markup, /<div id="groupRelayEditor">/)
  assert.match(template.markup, /<label for="editGroupRetention">Disappearing messages<\/label>/)
  assert.doesNotMatch(template.markup, /id="groupRelayEditor" class="hidden"/)
})
