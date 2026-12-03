import assert from 'node:assert/strict'
import test from 'node:test'

import { stopSharedMediaPlayback } from '../shared-media-lifecycle.js'

test('stops and rewinds every gallery audio and video player', () => {
  const players = [
    { paused: false, currentTime: 12, pause() { this.paused = true } },
    { paused: false, currentTime: 37, pause() { this.paused = true } },
  ]
  const root = { querySelectorAll(selector) {
    assert.equal(selector, 'audio, video')
    return players
  } }

  stopSharedMediaPlayback(root)

  assert.deepEqual(players.map(player => [player.paused, player.currentTime]), [[true, 0], [true, 0]])
})

test('ignores a missing gallery root', () => {
  assert.doesNotThrow(() => stopSharedMediaPlayback(null))
})

test('stops playback across all media views during account cleanup', () => {
  const players = [{ paused: false, currentTime: 8, pause() { this.paused = true } }]
  const documentRoot = { querySelectorAll: () => players }
  stopSharedMediaPlayback(documentRoot)
  assert.deepEqual(players.map(player => [player.paused, player.currentTime]), [[true, 0]])
})
