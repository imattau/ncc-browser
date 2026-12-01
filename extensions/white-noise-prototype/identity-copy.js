export async function copyIdentityValue(clipboard, value) {
  const text = String(value || '').trim()
  if (!text) throw new Error('This identity value is unavailable.')
  if (!clipboard?.writeText) throw new Error('Clipboard access is unavailable.')
  await clipboard.writeText(text)
}
