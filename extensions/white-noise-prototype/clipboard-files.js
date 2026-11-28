/**
 * Extract files exposed by a paste event across Chromium/Electron clipboard
 * providers. Some providers populate DataTransfer.files, while others expose
 * image/file entries only through DataTransfer.items.
 */
export function filesFromClipboard(clipboardData) {
  if (!clipboardData) return []
  const files = [...(clipboardData.files || [])]
  for (const item of [...(clipboardData.items || [])]) {
    if (item.kind !== 'file' || typeof item.getAsFile !== 'function') continue
    const file = item.getAsFile()
    if (file && !files.includes(file)) files.push(file)
  }
  return files
}
