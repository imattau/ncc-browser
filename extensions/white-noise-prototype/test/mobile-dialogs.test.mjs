import test from 'node:test'
import assert from 'node:assert/strict'
import { mountMobileSidebarDialogs } from '../mobile-dialogs.js'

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

  for (const id of ['editorDiscardDialog', 'sidebarActionConfirmDialog', 'reactionDetailsDialog', 'selectedMessageInfoDialog']) {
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
  assert.equal(root.children.length, 4)
})
