import assert from 'node:assert/strict'
import test from 'node:test'

import { mountMobileGroupSettingsForm, selectMobileGroupRetention, setMobileGroupRelayEditorAvailable } from '../mobile-group-settings.js'
import { renderMobileGroupDetails } from '../mobile-group-details.js'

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

test('group relay editor can be hidden when shared routing mutation is unavailable', () => {
  const calls = []
  const editor = { classList: { toggle(...args) { calls.push(args) } } }
  setMobileGroupRelayEditorAvailable(editor, false)
  setMobileGroupRelayEditorAvailable(editor, true)
  assert.deepEqual(calls, [['hidden', true], ['hidden', false]])
})

test('group retention selection preserves known values and labels Rust-only durations', () => {
  const options = ['0', '3600'].map(value => ({ value, textContent: value }))
  const select = {
    options,
    appended: [],
    append(option) { this.appended.push(option); this.options.push(option) }
  }
  const documentRef = { createElement: tag => ({ tag, value: '', textContent: '' }) }

  selectMobileGroupRetention(select, 3600, documentRef)
  assert.equal(select.value, '3600')
  assert.equal(select.appended.length, 0)

  selectMobileGroupRetention(select, 43200, documentRef)
  assert.equal(select.value, '43200')
  assert.deepEqual(select.appended, [{ tag: 'option', value: '43200', textContent: '43200 seconds' }])

  selectMobileGroupRetention(select, null, documentRef)
  assert.equal(select.value, '0')
  assert.equal(select.appended.length, 1)
})

test('group details render retention through the shared mobile duration labels', () => {
  const documentRef = {
    createElement: tag => ({
      tag,
      children: [],
      append(...children) { this.children.push(...children) }
    })
  }
  const parent = { children: [], append(...children) { this.children.push(...children) } }

  renderMobileGroupDetails(parent, { name: 'Test group' }, {
    name: 'Test group',
    description: '',
    member_count: 1,
    relays: [],
    retention_seconds: 3600,
    media_enabled: true,
    media_locator_kinds: [],
    self_is_admin: false
  }, { documentRef })

  const retentionRow = parent.children.find(row => row.children?.[0]?.textContent === 'Disappearing messages')
  assert.equal(retentionRow?.children?.[1]?.textContent, '1 hour')
})
