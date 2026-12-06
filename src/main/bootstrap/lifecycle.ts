import { app } from 'electron'
import { browserShells } from '../shell'
import { closeSharedPool } from '../ncc/resolver'
import type { Runtime } from './runtime'

/** Open one saved app, even when the user has closed every regular browser window. */
function openAppSite(runtime: Runtime, id: string): boolean {
  const existing = browserShells().find((entry) => entry.isAppFor(id))
  if (existing) {
    existing.window.show()
    existing.window.focus()
    return true
  }
  let target = browserShells().find((entry) => !entry.isAppWindow())
  let temporary = false
  if (!target) {
    target = runtime.createFallbackShell?.() ?? undefined
    temporary = target !== undefined
  }
  if (!target) return false
  const opened = target.openHomeSiteById(id)
  if (temporary) {
    if (opened) target.window.hide()
    else target.window.close()
  }
  return opened
}

/** macOS can deliver a browser URL before the app is ready. */
export function installUrlOpener(runtime: Runtime): void {
  app.on('open-url', (event, url) => {
    event.preventDefault()
    const appSite = /^nostrnavigator:\/\/app\/([a-zA-Z0-9_-]{1,80})$/i.exec(url)
    if (appSite) {
      if (!runtime.servicesReady) {
        runtime.pendingAppSiteId = appSite[1]
        runtime.startupAppMode = true
        return
      }
      openAppSite(runtime, appSite[1])
      return
    }
    if (!/^(https?|ncc|nsite):\/\//i.test(url)) return
    if (!runtime.servicesReady) {
      runtime.pendingExternalUrl = url
      return
    }
    const target =
      browserShells().find((entry) => !entry.isAppWindow()) ??
      (runtime.shell && !runtime.shell.window.isDestroyed() ? runtime.shell : null)
    if (target) {
      target.window.show()
      target.window.focus()
      void target.navigate(url)
    }
    else runtime.pendingExternalUrl = url
  })
}

/** Windows and Linux cold launches pass the app route as a process argument. */
export function openStartupAppRoute(runtime: Runtime, argv: string[]): void {
  if (process.platform === 'darwin') return
  const route = argv.find((arg) => /^nostrnavigator:\/\/app\/[a-zA-Z0-9_-]{1,80}$/i.test(arg))
  if (!route) return
  const id = route.split('/').at(-1)
  if (!id) return
  runtime.pendingAppSiteId = id
  runtime.startupAppMode = true
}

export function installWindowLifecycle(runtime: Runtime): void {
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })

  app.on('activate', () => {
    const target = browserShells()[0] ?? runtime.createFallbackShell?.() ?? null
    if (!target) return
    target.window.show()
    target.window.focus()
  })
}

/** Called after startup so the resource-owning services are already registered. */
export function installSecondInstance(runtime: Runtime): void {
  app.on('second-instance', (_event, argv) => {
    const appRoute = argv.find((arg) => /^nostrnavigator:\/\/app\/[a-zA-Z0-9_-]{1,80}$/i.test(arg))
    const appSiteId = appRoute?.split('/').at(-1) ?? null
    if (appSiteId) {
      if (!runtime.servicesReady) {
        runtime.pendingAppSiteId = appSiteId
        runtime.startupAppMode = true
        return
      }
      openAppSite(runtime, appSiteId)
      return
    }
    const address = argv.find((arg) => /^(ncc|nsite|https?):\/\//i.test(arg))
    if (!runtime.servicesReady) {
      if (address) runtime.pendingExternalUrl = address
      return
    }
    let target = browserShells().find((entry) => !entry.isAppWindow()) ?? null
    if (!target && runtime.createFallbackShell) target = runtime.createFallbackShell()
    if (!target) return
    if (target.window.isMinimized()) target.window.restore()
    target.window.show()
    target.window.focus()
    if (address) void target.navigate(address)
  })
}

export function installShutdown(runtime: Runtime): void {
  app.on('before-quit', () => {
    runtime.shell?.saveSessionNow()
    runtime.passwords?.dispose()
    runtime.walletService?.dispose()
    runtime.nwcService?.dispose()
    runtime.extensions?.dispose()
    void runtime.onionManager?.shutdown()
    runtime.tlsProxyManager?.shutdown()
    void runtime.portMappings?.removeAll()
    runtime.relaySync?.stop()
    closeSharedPool()
    void runtime.torManager?.stop()
    runtime.torRelays?.close()
  })
}
