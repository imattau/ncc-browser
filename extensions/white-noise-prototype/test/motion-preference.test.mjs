import assert from 'node:assert/strict'
import test from 'node:test'

import { scrollBehaviorForMotionPreference } from '../motion-preference.js'

test('source-message navigation avoids animation for reduced-motion users', () => {
  assert.equal(scrollBehaviorForMotionPreference(() => ({ matches: true })), 'instant')
})

test('source-message navigation keeps smooth scrolling when motion is allowed', () => {
  assert.equal(scrollBehaviorForMotionPreference(() => ({ matches: false })), 'smooth')
})

test('scrolling remains available when matchMedia is unavailable or throws', () => {
  assert.equal(scrollBehaviorForMotionPreference(undefined), 'smooth')
  assert.equal(scrollBehaviorForMotionPreference(() => { throw new Error('unavailable') }), 'smooth')
})
