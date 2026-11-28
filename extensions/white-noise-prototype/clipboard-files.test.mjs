import assert from 'node:assert/strict'
import test from 'node:test'
import { filesFromClipboard } from './clipboard-files.js'

const png = { name: 'clipboard.png', size: 128 }

test('reads files from the clipboard files list', () => {
  assert.deepEqual(filesFromClipboard({ files: [png] }), [png])
})

test('reads file-kind clipboard items when files is empty', () => {
  const clipboardData = {
    files: [],
    items: [
      { kind: 'string', getAsFile: () => ({ name: 'text.txt' }) },
      { kind: 'file', getAsFile: () => png }
    ]
  }
  assert.deepEqual(filesFromClipboard(clipboardData), [png])
})

test('deduplicates the same file exposed by files and items', () => {
  const clipboardData = {
    files: [png],
    items: [{ kind: 'file', getAsFile: () => png }]
  }
  assert.deepEqual(filesFromClipboard(clipboardData), [png])
})

test('ignores missing clipboard data and file items without a File', () => {
  assert.deepEqual(filesFromClipboard(null), [])
  assert.deepEqual(filesFromClipboard({ items: [{ kind: 'file', getAsFile: () => null }] }), [])
})
