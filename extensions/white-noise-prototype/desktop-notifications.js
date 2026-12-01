export async function saveDesktopNotifications(storage, enabled) {
  const value = Boolean(enabled)
  await storage.set({ desktopNotifications: value })
  return value
}
