import assert from 'node:assert/strict'
import test from 'node:test'
import { applyThemeMode, normalizeThemeMode } from './theme-mode.js'

test('normalizes the mobile theme modes and falls back to system', () => {
  for (const mode of ['system', 'light', 'dark', 'amoled']) {
    assert.equal(normalizeThemeMode(mode), mode)
  }
  for (const value of [undefined, null, '', 'AMOLED', 'sepia']) {
    assert.equal(normalizeThemeMode(value), 'system')
  }
})

test('applies the normalized theme to the document root', () => {
  const root = { dataset: {} }
  assert.equal(applyThemeMode(root, 'amoled'), 'amoled')
  assert.equal(root.dataset.theme, 'amoled')
  assert.equal(applyThemeMode(root, 'invalid'), 'system')
  assert.equal(root.dataset.theme, 'system')
})
