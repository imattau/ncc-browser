import test from 'node:test'
import assert from 'node:assert/strict'
import { bindMobileTimelineScroll } from '../mobile-timeline-scroll.js'

class FakeElement {
  listeners = new Map()
  scrollHeight = 1000
  scrollTop = 0
  clientHeight = 400

  addEventListener(type, callback) {
    const callbacks = this.listeners.get(type) || []
    callbacks.push(callback)
    this.listeners.set(type, callbacks)
  }

  removeEventListener(type, callback) {
    this.listeners.set(type, (this.listeners.get(type) || []).filter(item => item !== callback))
  }

  fire(type) {
    for (const callback of this.listeners.get(type) || []) callback()
  }
}

test('mobile timeline scroll follows the latest edge and requests older history at the top', () => {
  const list = new FakeElement()
  const latestButton = new FakeElement()
  let following = false
  const loads = []
  let updates = 0
  bindMobileTimelineScroll({
    list,
    latestButton,
    getActiveGroup: () => ({ id: 'group' }),
    loadOlder: group => loads.push(group),
    getFollowingLatest: () => following,
    setFollowingLatest: value => { following = value },
    updateLatestButton: () => { updates += 1 }
  })

  list.scrollTop = 570
  list.fire('scroll')
  assert.equal(following, true)
  assert.equal(loads.length, 0)

  list.scrollTop = 0
  list.fire('scroll')
  assert.equal(following, false)
  assert.deepEqual(loads, [{ id: 'group' }])
  assert.equal(updates, 2)

  list.scrollTop = 333
  latestButton.fire('click')
  assert.equal(following, true)
  assert.equal(list.scrollTop, list.scrollHeight)
})

test('media growth preserves latest-following and updates latest-button state', () => {
  const list = new FakeElement()
  const latestButton = new FakeElement()
  let following = true
  let updates = 0
  bindMobileTimelineScroll({
    list,
    latestButton,
    getFollowingLatest: () => following,
    updateLatestButton: () => { updates += 1 }
  })
  list.scrollTop = 200
  list.fire('load')
  assert.equal(list.scrollTop, 1000)
  list.scrollTop = 200
  following = false
  list.fire('loadedmetadata')
  assert.equal(list.scrollTop, 200)
  assert.equal(updates, 2)
})
