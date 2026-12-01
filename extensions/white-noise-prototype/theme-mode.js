const THEME_MODES = new Set(['system', 'light', 'dark', 'amoled'])

export function normalizeThemeMode(mode) {
  return THEME_MODES.has(mode) ? mode : 'system'
}

export function applyThemeMode(root, mode) {
  const normalized = normalizeThemeMode(mode)
  root.dataset.theme = normalized
  return normalized
}
