import test from 'node:test'
import assert from 'node:assert/strict'
import { createMobileModalController, handleMobileModalKeydown, mobileModalFocusables, mountMobileSidebarDialogs, trapMobileModalTab } from '../mobile-dialogs.js'

class ElementStub {
  constructor(tagName) {
    this.tagName = tagName
    this.children = []
    this.attributes = {}
  }

  append(...children) { this.children.push(...children) }
  setAttribute(name, value) { this.attributes[name] = value }
}

const documentRef = { createElement: tagName => new ElementStub(tagName) }

function findById(root, id) {
  if (root.id === id) return root
  for (const child of root.children) {
    const found = findById(child, id)
    if (found) return found
  }
  return null
}

test('mounts shared confirmation, reaction, and message-info dialogs with accessible structure', () => {
  const root = new ElementStub('div')
  mountMobileSidebarDialogs(root, documentRef)

  for (const id of ['editorDiscardDialog', 'sidebarActionConfirmDialog', 'reactionDetailsDialog', 'selectedMessageInfoDialog', 'pollVotesDialog']) {
    const backdrop = findById(root, id)
    assert.ok(backdrop, `${id} is mounted`)
    assert.match(backdrop.className, /modal-backdrop/)
    const dialog = backdrop.children[0]
    assert.equal(dialog.attributes.role, 'dialog')
    assert.equal(dialog.attributes['aria-modal'], 'true')
    assert.ok(dialog.attributes['aria-labelledby'])
    assert.equal(dialog.tabIndex, -1)
  }

  assert.equal(findById(root, 'editorDiscardDialog').children[0].attributes['aria-describedby'], 'editorDiscardDescription')
  assert.equal(findById(root, 'sidebarActionConfirmDialog').children[0].attributes['aria-describedby'], 'sidebarConfirmMessage')
  assert.equal(findById(root, 'reactionDetailFilters').attributes['aria-label'], 'Filter by reaction')
  assert.equal(findById(root, 'reactionDetailPeople').attributes['aria-live'], 'polite')
  assert.equal(findById(root, 'selectedMessageInfoTime').tagName, 'time')
  assert.equal(findById(root, 'selectedMessageInfoExpiryRow').className, 'field-hint hidden')
  assert.equal(findById(root, 'confirmSidebarAction').type, 'button')
  assert.equal(findById(root, 'discardEditorChanges').className, 'danger-action')
  assert.equal(findById(root, 'pollVotesContent').attributes.role, 'region')
  assert.equal(findById(root, 'pollVotesContent').attributes['aria-live'], undefined)
  assert.equal(findById(root, 'pollVotesStatus').attributes.role, 'status')
  assert.equal(findById(root, 'pollVotesStatus').attributes['aria-live'], 'polite')
  assert.equal(root.children.length, 5)
})

function focusTarget({ visible = true } = {}) {
  return {
    focused: false,
    closest: () => null,
    getClientRects: () => visible ? [{}] : [],
    focus() { this.focused = true }
  }
}

function tabEvent({ shiftKey = false } = {}) {
  return { key: 'Tab', shiftKey, prevented: false, preventDefault() { this.prevented = true } }
}

test('dialog focusables exclude hidden controls and Tab wraps at both boundaries', () => {
  const first = focusTarget()
  const last = focusTarget()
  const hidden = focusTarget({ visible: false })
  const modal = {
    querySelectorAll: () => [first, hidden, last],
    contains: element => element === first || element === last
  }
  const focusables = mobileModalFocusables(modal)
  assert.deepEqual(focusables, [first, last])

  const forward = tabEvent()
  assert.equal(trapMobileModalTab(forward, modal, focusables, last), true)
  assert.equal(forward.prevented, true)
  assert.equal(first.focused, true)

  const backward = tabEvent({ shiftKey: true })
  assert.equal(trapMobileModalTab(backward, modal, focusables, first), true)
  assert.equal(backward.prevented, true)
  assert.equal(last.focused, true)
})

test('dialog Tab handling focuses the dialog surface when it has no visible controls', () => {
  const surface = focusTarget()
  const modal = {
    querySelectorAll: () => [],
    querySelector: selector => selector === '[role="dialog"]' ? surface : null,
    contains: () => false
  }
  const event = tabEvent()
  assert.equal(trapMobileModalTab(event, modal, [], null), true)
  assert.equal(event.prevented, true)
  assert.equal(surface.focused, true)
})

test('mobile modal controller restores focus through nested dialogs and back to the launcher', () => {
  const documentRef = { activeElement: null, querySelectorAll: () => [] }
  const focusTarget = () => ({
    isConnected: true,
    closest: () => null,
    getClientRects: () => [{}],
    focus() { documentRef.activeElement = this; this.focused = true }
  })
  const makeModal = () => {
    const classes = new Set(['hidden'])
    const controls = [focusTarget(), focusTarget()]
    const surface = focusTarget()
    const modal = {
      classes,
      classList: {
        add: name => classes.add(name),
        remove: name => classes.delete(name),
        contains: name => classes.has(name)
      },
      querySelectorAll: () => controls,
      querySelector: selector => selector === '[role="dialog"]' ? surface : null,
      contains: target => controls.includes(target) || target === surface
    }
    return { modal, controls }
  }
  const launcher = focusTarget()
  documentRef.activeElement = launcher
  const parent = makeModal()
  const child = makeModal()
  const modals = [parent.modal, child.modal]
  documentRef.querySelectorAll = selector => selector === '.modal-backdrop:not(.hidden)'
    ? modals.filter(modal => !modal.classList.contains('hidden'))
    : []
  const controller = createMobileModalController({
    documentRef,
    findById: id => id === 'parent' ? parent.modal : child.modal
  })

  assert.equal(controller.open('parent'), true)
  assert.equal(documentRef.activeElement, parent.controls[0])
  assert.equal(controller.open('child'), true)
  assert.equal(documentRef.activeElement, child.controls[0])
  assert.equal(controller.close('child'), true)
  assert.equal(documentRef.activeElement, parent.controls[0])
  assert.equal(controller.close('parent'), true)
  assert.equal(documentRef.activeElement, launcher)
  assert.equal(controller.close('parent'), false)
})

test('mobile modal key handling owns Escape and Tab while delegating cancellation', () => {
  const escape = tabEvent()
  escape.key = 'Escape'
  const modal = { querySelectorAll: () => [] }
  let cancelled = null
  assert.equal(handleMobileModalKeydown(escape, modal, { onEscape: active => { cancelled = active } }), true)
  assert.equal(escape.prevented, true)
  assert.equal(cancelled, modal)

  const first = focusTarget()
  const last = focusTarget()
  const tab = tabEvent()
  assert.equal(handleMobileModalKeydown(tab, {
    querySelectorAll: () => [first, last],
    contains: target => target === first || target === last
  }, { documentRef: { activeElement: last } }), true)
  assert.equal(tab.prevented, true)
  assert.equal(first.focused, true)
  assert.equal(handleMobileModalKeydown({ key: 'ArrowDown' }, modal), false)
})
