import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { applyThemeMode, normalizeThemeMode } from './theme-mode.js'

const mobileUiCss = await readFile(new URL('./mobile-ui.css', import.meta.url), 'utf8')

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

test('dark and system-dark home controls use the raised charcoal mobile surface', () => {
  assert.match(mobileUiCss, /:root\[data-theme="dark"\]\{[^}]*--wn-background:#171717;[^}]*--wn-surface-bright:#262626;[^}]*--wn-surface-container:#000;/)
  assert.match(mobileUiCss, /@media\(prefers-color-scheme:dark\)\{:root\[data-theme="system"\]\{[^}]*--wn-background:#171717;[^}]*--wn-surface-bright:#262626;[^}]*--wn-surface-container:#000;/)
})

test('mobile chat rows and empty-state actions do not render as bounded cards', () => {
  assert.match(mobileUiCss, /\.chat-swipe-shell\{border-radius:0\}/)
  assert.match(mobileUiCss, /\.chat-swipe-shell>\.chat-row\{background:transparent\}/)
  assert.match(mobileUiCss, /\.empty \.primary\{background:transparent;color:var\(--wn-on-surface-variant\);border-color:transparent\}/)
})

test('AMOLED keeps background, row, and raised surfaces pure black', () => {
  assert.match(mobileUiCss, /:root\[data-theme="amoled"\]\s*\{[^}]*--wn-background:\s*#000;[^}]*--wn-surface-bright:\s*#000;[^}]*--wn-surface-container:\s*#000;/s)
})
