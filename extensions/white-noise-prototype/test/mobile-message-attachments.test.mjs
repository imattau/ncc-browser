import assert from 'node:assert/strict'
import test from 'node:test'

import { appendMobileAttachmentPreview, renderMobileMessageAttachments } from '../mobile-message-attachments.js'

class Stub {
  constructor(tag = '') { this.tag = tag; this.children = []; this.listeners = {}; this.attributes = {}; this.textContent = '' }
  append(...children) { for (const child of children) child.parent = this; this.children.push(...children) }
  addEventListener(name, callback) { this.listeners[name] = callback }
  setAttribute(name, value) { this.attributes[name] = value }
  replaceWith(replacement) {
    const index = this.parent.children.indexOf(this)
    replacement.parent = this.parent
    this.parent.children[index] = replacement
  }
}

const documentRef = { createElement: tag => new Stub(tag) }

test('mobile attachment view shows rejected metadata and delegates accepted downloads', async () => {
  const root = new Stub('root')
  const outcomes = [
    { kind: 'rejected', attachmentIndex: 0, rejection: { kind: 'missing_field' } },
    { kind: 'accepted', attachment: { filename: 'photo.png', mediaType: 'image/png' } }
  ]
  let load
  const view = renderMobileMessageAttachments(root, outcomes, [null], {
    documentRef,
    onLoad: value => { load = value }
  })

  assert.equal(root.children[0].textContent, 'Attachment 1: missing attachment details.')
  assert.equal(root.children[1].className, 'attachment-content')
  assert.equal(root.children[2].hidden, true)
  assert.equal(root.children[3].textContent, 'Load photo.png')
  assert.equal(view.shouldAutoLoad, true)
  root.children[3].listeners.click()
  assert.equal(load.accepted.length, 1)
  assert.equal(load.button, root.children[3])
  assert.equal(load.content, root.children[1])

  view.setLoadFailure(true)
  assert.equal(root.children[2].hidden, false)
  assert.equal(root.children[2].attributes.role, 'status')
  assert.match(root.children[2].textContent, /Retry attachments/)
  assert.equal(root.children[3].textContent, 'Retry attachments')
  view.setLoadFailure(false)
  assert.equal(root.children[2].hidden, true)
  assert.equal(root.children[3].textContent, 'Reload attachments')
})

test('mobile attachment view reports invalid-only messages without a download control', () => {
  const root = new Stub('root')
  renderMobileMessageAttachments(root, [
    { kind: 'rejected', attachmentIndex: 1, rejection: { kind: 'unsupported_format' } }
  ], [], { documentRef })
  assert.equal(root.children.length, 1)
  assert.equal(root.children[0].textContent, 'Attachment 2: unsupported attachment format.')
})

test('mobile attachment previews use accessible native media elements', () => {
  const root = new Stub('root')
  appendMobileAttachmentPreview(root, {
    url: 'blob:audio', attachment: { filename: 'voice.ogg', mediaType: 'audio/ogg' }
  }, documentRef)
  assert.equal(root.children[0].tag, 'audio')
  assert.equal(root.children[0].attributes['aria-label'], 'voice.ogg')
  assert.equal(root.children[2].download, 'voice.ogg')
  assert.equal(root.children[2].href, 'blob:audio')
  root.children[0].listeners.error()
  assert.equal(root.children[1].hidden, false)
  assert.equal(root.children[1].attributes.role, 'status')
  assert.equal(root.children[1].textContent, 'Preview unavailable · voice.ogg')
  assert.equal(root.children[2].download, 'voice.ogg')
})

test('mobile attachment previews render video controls and a downloadable file link', () => {
  const root = new Stub('root')
  appendMobileAttachmentPreview(root, {
    url: 'blob:video', attachment: { filename: 'clip.webm', mediaType: 'video/webm' }
  }, documentRef)
  assert.equal(root.children[0].tag, 'video')
  assert.equal(root.children[0].controls, true)
  assert.equal(root.children[0].preload, 'metadata')
  assert.equal(root.children[0].attributes['aria-label'], 'clip.webm')
  assert.equal(root.children[1].textContent, 'clip.webm')
  assert.equal(root.children[3].download, 'clip.webm')
  assert.equal(root.children[3].href, 'blob:video')
  root.children[0].listeners.error()
  assert.equal(root.children[2].hidden, false)
  assert.equal(root.children[2].attributes.role, 'status')
  assert.equal(root.children[2].textContent, 'Preview unavailable · clip.webm')
  assert.equal(root.children[3].download, 'clip.webm')
})

test('mobile attachment previews render images and generic files as save links', () => {
  const root = new Stub('root')
  appendMobileAttachmentPreview(root, {
    url: 'blob:image', attachment: { filename: 'photo.png', mediaType: 'image/png' }
  }, documentRef)
  appendMobileAttachmentPreview(root, {
    url: 'blob:file', attachment: { filename: 'notes.txt', mediaType: 'text/plain' }
  }, documentRef)
  const [imageLink, fileLink] = root.children
  assert.equal(imageLink.href, 'blob:image')
  assert.equal(imageLink.download, 'photo.png')
  assert.equal(imageLink.children[0].tag, 'img')
  assert.equal(imageLink.children[0].alt, 'photo.png')
  assert.equal(fileLink.href, 'blob:file')
  assert.equal(fileLink.download, 'notes.txt')
  assert.equal(fileLink.textContent, 'notes.txt · text/plain · click to save')
  imageLink.children[0].listeners.error()
  assert.equal(imageLink.children[0].tag, 'span')
  assert.equal(imageLink.children[0].attributes.role, 'status')
  assert.equal(imageLink.children[0].textContent, 'Preview unavailable · photo.png')
  assert.equal(imageLink.download, 'photo.png')
})
