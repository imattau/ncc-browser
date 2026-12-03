import assert from 'node:assert/strict'
import test from 'node:test'

import { renderMobileProfileAvatar } from '../mobile-profile-avatar.js'

class Avatar {
  constructor() {
    this.classes = new Set()
    this.classList = {
      add: name => this.classes.add(name),
      remove: name => this.classes.delete(name)
    }
    this.style = { backgroundImage: 'url(old)' }
    this.textContent = ''
  }
}

test('profile avatar shows an initial when there is no picture and clears stale photos', () => {
  const avatar = new Avatar()
  renderMobileProfileAvatar(avatar, { name: 'alice' }, '●')
  assert.equal(avatar.textContent, 'A')
  assert.equal(avatar.style.backgroundImage, '')
  assert.equal(avatar.classes.has('profile-avatar'), true)
  assert.equal(avatar.classes.has('profile-photo'), false)
})

test('profile avatar displays the picture and hides the initial', () => {
  const avatar = new Avatar()
  renderMobileProfileAvatar(avatar, { name: 'alice', pictureDataUrl: 'data:image/png;base64,AA==' }, '•')
  assert.equal(avatar.textContent, '')
  assert.equal(avatar.style.backgroundImage, 'url("data:image/png;base64,AA==")')
  assert.equal(avatar.classes.has('profile-avatar'), true)
  assert.equal(avatar.classes.has('profile-photo'), true)
})

test('profile avatar uses the supplied fallback when the profile has no name', () => {
  const avatar = new Avatar()
  renderMobileProfileAvatar(avatar, null, '●')
  assert.equal(avatar.textContent, '●')
})
