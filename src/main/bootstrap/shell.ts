import { app } from 'electron'
import { join } from 'node:path'
import type { TabKind } from '@shared/types'
import { BookmarkStore } from '../bookmarks'
import { HistoryStore } from '../history'
import { OmniboxService } from '../omnibox'
import { toHexPubkey } from '../ncc/resolver'
import { partitionFor } from '../sessions'
import { SessionStore, type SavedSession } from '../session-store'
import { HomeSiteStore } from '../home-sites'
import type { HomeSite } from '@shared/home-sites'
import { BrowserShell, browserShells, type ShellDeps } from '../shell'
import {
  installShellCameraPermission,
  installSitePermissionPrompts
} from '../site-permissions'
import type { BrowserStack } from './browser'
import type { Foundation } from './foundation'
import type { Runtime } from './runtime'
import { openStartupAppRoute } from './lifecycle'

export interface ShellStack {
  shell: BrowserShell
  bookmarks: BookmarkStore
  history: HistoryStore
  omnibox: OmniboxService
  sessionStore: SessionStore
  initialSession: SavedSession | null
  createWindow: (saved?: SavedSession | null, bounds?: { x: number; y: number }) => BrowserShell
  createAppWindow: (site: HomeSite) => BrowserShell
  homeSites: HomeSiteStore
}

/** The chrome window and the stores that only it uses. */
export function createShellStack(
  runtime: Runtime,
  foundation: Foundation,
  browser: BrowserStack
): ShellStack {
  openStartupAppRoute(runtime, process.argv)
  const bookmarks = new BookmarkStore(join(app.getPath('userData'), 'bookmarks.json'))
  const history = new HistoryStore(join(app.getPath('userData'), 'history.json'))
  const omnibox = new OmniboxService({
    history,
    bookmarks,
    config: () => foundation.config.get()
  })
  const sessionStore = new SessionStore(
    join(app.getPath('userData'), 'session.json')
  )
  const homeSites = new HomeSiteStore(join(app.getPath('userData'), 'home-sites.json'))
  const initialSession = sessionStore.load()

  const baseDeps: Omit<ShellDeps, 'initialSession' | 'initialBounds' | 'deferInitialTabs'> = {
    preloadPath: join(__dirname, '../preload/index.js'),
    contentPreloadPath: join(__dirname, '../preload/content.js'),
    rendererUrl: process.env.ELECTRON_RENDERER_URL,
    rendererFile: join(__dirname, '../renderer/index.html'),
    activeServices: browser.activeServices,
    httpPolicies: browser.httpPolicies,
    omnibox,
    partitionFor,
    releaseSession: browser.releaseSession,
    bookmarks,
    sessionStore,
    transport: browser.transport,
    tor: browser.tor,
    torGuard: browser.torGuard,
    protectionScriptForUrl: (url: string, kind: TabKind) =>
      foundation.protection.cosmeticScript(url, kind),
    health: foundation.health,
    preferTor: () => foundation.config.get().preferTor,
    appearance: () => foundation.config.get().appearance,
    updateAppearance: (patch) => {
      const config = foundation.config.setAppearance(patch)
      for (const entry of browserShells()) {
        entry.applyAppearance()
        entry.sendConfig(config)
      }
    },
    onContentWebContents: (contents) => {
      // Remote content must never be able to keep the window from closing.
      contents.on('will-prevent-unload', (event) => event.preventDefault())
    },
    extensionContextItems: (url) => runtime.extensions?.contextMenuItems(url) ?? [],
    invalidateSite: browser.invalidateSite,
    onHostedResolved: (activity) => {
      if (!activity.locator?.encrypted) return
      const owner = toHexPubkey(activity.pubkey)
      if (!owner) return
      foundation.hosting.recordReceived({
        owner,
        dTag: activity.locator.dTag,
        expiresAt: activity.locator.expiresAt,
        ...(activity.locator.notes ? { title: activity.locator.notes } : {}),
        encrypted: true
      })
    },
    createWindow: (bounds) => createWindow(null, bounds),
    createAppWindow: (site) => createAppWindow(site),
    homeSiteById: (id) => homeSites.list().find((site) => site.id === id) ?? null,
    onSessionChanged: () =>
      sessionStore.saveWindows(browserShells().filter((entry) => !entry.isAppWindow()).map((entry) => entry.sessionSnapshot()))
  }

  let createWindow: ShellStack['createWindow']
  const createAppWindow = (site: HomeSite): BrowserShell => {
    const existing = browserShells().find((entry) => entry.isAppFor(site.id))
    if (existing) {
      existing.window.show()
      existing.window.focus()
      return existing
    }
    const savedSite = homeSites.list().find((entry) => entry.id === site.id)
    if (!savedSite) throw new Error('This saved app is no longer available.')
    // App windows must not become the primary session window restored as browser chrome.
    const appWindowDeps: ShellDeps = {
      ...baseDeps,
      onSessionChanged: () => {
        const browserWindows = browserShells().filter((entry) => !entry.isAppWindow())
        if (browserWindows.length > 0) sessionStore.saveWindows(browserWindows.map((entry) => entry.sessionSnapshot()))
      }
    }
    const child = new BrowserShell({ ...appWindowDeps, deferInitialTabs: true, appMode: true, appSite: savedSite })
    child.window.once('closed', () => {
      if (!runtime.startupAppMode || process.platform === 'darwin') return
      const visibleWindowRemains = browserShells().some(
        (entry) => !entry.window.isDestroyed() && entry.window.isVisible()
      )
      if (!visibleWindowRemains) app.quit()
    })
    child.loadChrome()
    return child
  }
  const shell = new BrowserShell({ ...baseDeps, initialSession, showOnReady: !runtime.pendingAppSiteId })
  createWindow = (saved, bounds) => {
    const child = new BrowserShell({
      ...baseDeps,
      initialSession: saved,
      initialBounds: bounds,
      deferInitialTabs: !saved,
      showOnReady: !runtime.startupAppMode
    })
    child.loadChrome()
    return child
  }

  runtime.shell = shell
  runtime.createFallbackShell = () => createWindow(null)

  for (const saved of initialSession?.windows ?? []) {
    createWindow({ version: 1, ...saved, savedAt: initialSession?.savedAt ?? 0 })
  }

  installShellCameraPermission(
    shell.window.webContents.session,
    () => shell.window.webContents,
    process.env.ELECTRON_RENDERER_URL
  )
  installSitePermissionPrompts(
    [
      { session: browser.content.normal, kind: 'normal' },
      { session: browser.content.private, kind: 'private' },
      { session: browser.content.tor, kind: 'tor' }
    ],
    () => browserShells().find((entry) => !entry.window.isDestroyed() && entry.window.isVisible())?.window ?? shell.window,
    foundation.sitePermissions
  )

  return { shell, bookmarks, history, omnibox, sessionStore, initialSession, createWindow, createAppWindow, homeSites }
}
