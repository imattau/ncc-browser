import { app } from 'electron'
import { createHash } from 'node:crypto'
import { unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { HomeSite } from '@shared/home-sites'

function safeName(title: string): string {
  return title.normalize('NFKD').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '').trim().slice(0, 70) || 'Website'
}

function desktopQuote(value: string): string {
  return `"${value.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`
}

function shortcutPath(site: HomeSite): string {
  const suffix = createHash('sha256').update(site.url).digest('hex').slice(0, 10)
  const name = `${safeName(site.title)}-${suffix}`
  const extension = process.platform === 'win32' ? '.url' : process.platform === 'darwin' ? '.webloc' : '.desktop'
  return join(app.getPath('desktop'), `${name}${extension}`)
}

/** Create a URL launcher on the current user's desktop. */
export function createHomeShortcut(site: HomeSite): void {
  const file = shortcutPath(site)
  if (process.platform === 'win32') {
    writeFileSync(file, `[InternetShortcut]\r\nURL=nostrnavigator://app/${site.id}\r\n`, { mode: 0o600 })
    return
  }
  if (process.platform === 'darwin') {
    const target = `nostrnavigator://app/${site.id}`
    const escaped = target.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    writeFileSync(file, `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict><key>URL</key><string>${escaped}</string></dict></plist>\n`, { mode: 0o600 })
    return
  }
  const target = `nostrnavigator://app/${site.id}`
  const exec = process.env.FLATPAK_ID
    ? `flatpak run ${desktopQuote(process.env.FLATPAK_ID)} ${desktopQuote(target)}`
    : `${desktopQuote(process.env.APPIMAGE || process.execPath)} ${desktopQuote(target)}`
  const desktopFile = `[Desktop Entry]\nType=Application\nName=${site.title.replace(/[\r\n]/g, ' ')}\nComment=Open ${site.url}\nExec=${exec}\nTerminal=false\nCategories=Network;WebBrowser;\nURL=${target}\n`
  writeFileSync(file, desktopFile, { mode: 0o700 })
}

/** Remove the desktop launcher NCC created for a saved app. */
export function removeHomeShortcut(site: HomeSite): void {
  try { unlinkSync(shortcutPath(site)) } catch { /* It may already have been deleted. */ }
}
