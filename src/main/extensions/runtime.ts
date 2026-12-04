/**
 * Extension host. Owns background pages, message routing, storage events, toolbar
 * actions and the Nostr bridge. Content scripts are injected by the content preload;
 * this service only computes plans and answers bridge calls.
 */

import { BrowserWindow, Notification, screen } from 'electron'
import { createHash, randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { verifyEvent, type Event, type EventTemplate } from 'nostr-tools'
import {
  matchesAny,
  marmotMethodRequiresMediaPermission,
  type ExtensionInstallResult,
  type ExtensionPrepareResult,
  type ExtensionUpdateResult,
  type ExtensionInfo,
  type ExtensionManifest,
  type ExtensionPage,
  type ExtensionPlanEntry,
  type ExtensionSender,
  type ExtensionStorageArea,
  type ExtensionsState
} from '@shared/extensions'
import { compareVersions, parseReleaseReference } from '@shared/extension-release'
import type { ExtensionStore, Lookup } from './store'
import type { TabKind } from '@shared/types'
import type { BrowserShell } from '../shell'
import type { Nip07Service } from '../signer/service'
import type { IdentityProvider } from '../signer/provider'
import type { RelayPool } from '../relay/pool'
import type { ExtensionRegistry } from './registry'
import { extensionPageUrl } from './protocol'
import { publicProfileFromEvents } from './profile'
import type { ExtensionStorage, StorageChanges } from './storage'
import type { ContactsService } from '../contacts/service'
import type { PasswordService } from '../passwords/service'
import type { MarmotNativeService } from '../marmot/service'

export interface ExtensionServiceDeps {
  /** Source of signed releases. */
  store?: ExtensionStore
  registry: ExtensionRegistry
  storage: ExtensionStorage
  host: BrowserShell
  nip07: () => Nip07Service | null
  identity: () => IdentityProvider | null
  relays: RelayPool
  contacts: Pick<ContactsService, 'state' | 'refresh'>
  passwords: Pick<PasswordService, 'getWhiteNoiseRecovery' | 'setWhiteNoiseRecovery'>
  marmot?: MarmotNativeService
  preloadPath: string
  partition: string
  backgroundIdleMs?: number
  requestTimeoutMs?: number
  /** App-shipped White Noise package; still requires a normal user review. */
  bundledCompanionPath?: string
}

interface BackgroundHost {
  window: BrowserWindow
  ready: Promise<void>
  idleTimer: NodeJS.Timeout | null
  active: number
}

interface Pending<T = unknown> {
  resolve: (value: T) => void
  reject: (error: Error) => void
  timer: NodeJS.Timeout
  webContentsId: number
}

interface ContextMenuItem {
  id: string | number
  title: string
  contexts: string[]
  documentUrlPatterns: string[]
  extensionId: string
}

function revocationNotices(lookup: Lookup): string[] {
  return lookup.revocation === 'unknown'
    ? ['No relay answered the revocation check, so this release may have been revoked.']
    : []
}

const BACKGROUND_IDLE_MS = 60_000
const REQUEST_TIMEOUT_MS = 10_000

export class ExtensionService {
  private readonly backgrounds = new Map<string, BackgroundHost>()
  private readonly extensionWindows = new Map<string, Set<BrowserWindow>>()
  private readonly pending = new Map<string, Pending>()
  private readonly runs = new Map<string, Pending>()
  private readonly contextMenus = new Map<string, ContextMenuItem[]>()
  private readonly actionBadges = new Map<string, string>()
  private readonly plans = new Map<number, Set<string>>()
  private readonly startedAt = Date.now()
  private readonly startupSent = new Set<string>()
  private readonly installedSent = new Set<string>()
  private readonly requestTimeoutMs: number
  private readonly backgroundIdleMs: number
  private disposed = false

  constructor(private readonly deps: ExtensionServiceDeps) {
    this.requestTimeoutMs = deps.requestTimeoutMs ?? REQUEST_TIMEOUT_MS
    this.backgroundIdleMs = deps.backgroundIdleMs ?? BACKGROUND_IDLE_MS
  }

  start(): void {
    this.deps.registry.autoInstallFromEnv(process.env.NCC_EXTENSION_DIR)
    this.resumeConnectedCompanion()
    this.notify()
  }

  /** Restore the connected companion session without opening its visible panel. */
  private resumeConnectedCompanion(): void {
    const companion = this.deps.registry.state().extensions
      .map((extension) => this.deps.registry.get(extension.id))
      .find((record) => record?.enabled && record.manifest.name.startsWith('White Noise Companion'))
    const page = companion?.manifest.ncc.side_panel
    if (!companion || !page) return
    const saved = this.deps.storage.get(companion.id, 'local', [
      'connectedSignerPubkey',
      'onboardingSignerPubkey'
    ])
    if (typeof saved.connectedSignerPubkey !== 'string' && typeof saved.onboardingSignerPubkey !== 'string') return

    // The panel page owns the Marmot session and unread watcher. Keep it loaded
    // but hidden so normal extension startup restores the session after restart.
    this.deps.host.toggleExtensionPanel(companion.id, page, false)
  }

  state(): ExtensionsState {
    const path = this.deps.bundledCompanionPath
    const state = this.deps.registry.state()
    return {
      ...state,
      actions: state.actions.map((action) => ({
        ...action,
        badgeText: this.actionBadges.get(action.extensionId) ?? ''
      })),
      bundled: path ? this.deps.registry.bundledStatus(path) : null
    }
  }

  info(id: string): ExtensionInfo | null {
    return this.deps.registry.info(id)
  }

  prepareFolder(path: string): ExtensionPrepareResult {
    return this.deps.registry.prepareFolder(path)
  }

  prepareZip(path: string): ExtensionPrepareResult {
    return this.deps.registry.prepareZip(path)
  }

  prepareBundledCompanion(): ExtensionPrepareResult {
    const path = this.deps.bundledCompanionPath
    if (!path) return { ok: false, error: 'The bundled White Noise Companion package is unavailable.' }
    return this.deps.registry.prepareZip(path, 'bundled')
  }

  async prepareRelease(reference: string): Promise<ExtensionPrepareResult> {
    try {
      const store = this.requireStore()
      const lookup = await store.find(parseReleaseReference(reference))
      if (lookup.revoked) return { ok: false, error: `The publisher revoked this release: ${lookup.revoked}` }
      const files = await store.fetchFiles(lookup)
      return this.deps.registry.prepareRelease(files, lookup.release, revocationNotices(lookup))
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
  }

  /** Look for a newer release of a signed install, and whether this one was revoked. */
  async checkUpdate(id: string): Promise<ExtensionUpdateResult> {
    const installed = this.deps.registry.get(id)
    if (!installed?.store) return { ok: false, error: 'Only signed installs can be checked' }
    const { publisher, name, releaseId, sha256 } = installed.store
    const version = installed.manifest.version
    try {
      const store = this.requireStore()

      // The installed release first, so a revocation is recorded even if nothing newer exists.
      const current = await store.checkRevocation({
        id: releaseId,
        publisher,
        name,
        version,
        sha256
      })
      if (current.revoked) {
        this.deps.registry.markRevoked(id, current.revoked)
        this.notify()
      }
      const revoked = this.deps.registry.get(id)?.store?.revoked
      const status = revoked
        ? `The publisher revoked the installed version: ${revoked}`
        : current.checked
          ? ''
          : 'Could not check whether the installed version was revoked.'

      let lookup
      try {
        lookup = await store.find({ type: 'package', publisher, name })
      } catch (error) {
        if (!revoked) throw error
        return { ok: true, review: null, message: status }
      }
      if (compareVersions(lookup.release.version, version) <= 0) {
        return { ok: true, review: null, message: status || 'No newer version was found.' }
      }
      const files = await store.fetchFiles(lookup)
      const prepared = this.deps.registry.prepareRelease(files, lookup.release, [
        ...(status ? [status] : []),
        ...revocationNotices(lookup)
      ])
      return prepared.ok
        ? { ok: true, review: prepared.review, message: status }
        : prepared
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
  }

  private requireStore(): ExtensionStore {
    if (!this.deps.store) throw new Error('Signed installs are not available')
    return this.deps.store
  }

  confirmInstall(token: string, choices: { privateTabs: boolean }): ExtensionInstallResult {
    const replaced = this.deps.registry.replacementFor(token)
    const tabsToReload = replaced ? this.tabsFor(replaced) : []
    const panelPage =
      replaced && typeof this.deps.host.extensionPanelPage === 'function'
        ? this.deps.host.extensionPanelPage(replaced)
        : null
    const reopenPanel =
      replaced && typeof this.deps.host.extensionPanelIsVisible === 'function'
        ? this.deps.host.extensionPanelIsVisible(replaced)
        : false
    if (replaced) {
      // The old version must not keep running over the new files.
      this.deps.host.closeExtensionPanel?.(replaced)
      this.closeBackground(replaced)
      this.closeExtensionWindows(replaced)
      this.contextMenus.delete(replaced)
    }
    const result = this.deps.registry.commit(token, choices)
    if (result.ok && replaced) {
      for (const tabId of this.tabsFor(replaced)) tabsToReload.push(tabId)
      for (const tabId of new Set(tabsToReload)) this.deps.host.reloadTab(tabId)
      if (panelPage) this.deps.host.toggleExtensionPanel(replaced, panelPage, reopenPanel)
    } else if (!result.ok && replaced && panelPage) {
      this.deps.host.toggleExtensionPanel(replaced, panelPage, reopenPanel)
    }
    return this.finishInstall(result, !replaced)
  }

  cancelInstall(token: string): void {
    this.deps.registry.discard(token)
  }

  remove(id: string): void {
    this.deps.host.closeExtensionPanel(id)
    this.closeBackground(id)
    this.closeExtensionWindows(id)
    this.reloadTabsFor(id)
    this.deps.storage.removeExtension(id)
    this.deps.registry.remove(id)
    this.contextMenus.delete(id)
    this.actionBadges.delete(id)
    this.notify()
  }

  setEnabled(id: string, enabled: boolean): void {
    if (!enabled) this.reloadTabsFor(id)
    this.deps.registry.setEnabled(id, enabled)
    if (!enabled) this.closeBackground(id)
    if (!enabled) this.deps.host.closeExtensionPanel(id)
    if (!enabled) this.closeExtensionWindows(id)
    this.notify()
    if (enabled) this.reloadTabs(id)
  }

  setPrivateTabs(id: string, value: boolean): void {
    if (!value) this.reloadTabsFor(id)
    this.deps.registry.setPrivateTabs(id, value)
    this.notify()
  }

  setDeveloperMode(value: boolean): void {
    this.deps.registry.setDeveloperMode(value)
    this.notify()
  }

  reload(id: string): void {
    this.closeBackground(id)
    this.deps.registry.reload(id)
    this.notify()
    this.reloadTabs(id)
  }

  /** Compute the scripts a tab needs. Called synchronously from the preload. */
  planFor(webContentsId: number, frameUrl: string): ExtensionPlanEntry[] {
    const page = this.deps.host
      .extensionPages()
      .find((candidate) => candidate.id === webContentsId)
    if (!page) return []
    if (page.kind === 'tor') {
      this.plans.set(webContentsId, new Set())
      return []
    }
    const entries: ExtensionPlanEntry[] = []
    const infos = this.deps.registry.state().extensions.filter((entry) => entry.enabled)
    for (const [index, info] of infos.entries()) {
      const record = this.deps.registry.get(info.id)
      if (!record) continue
      if (page.kind === 'private' && !record.privateTabs) continue
      const matched = record.manifest.content_scripts.filter((script) =>
        matchesAny(script.matches, frameUrl)
      )
      const hostAllowed = matchesAny(record.manifest.host_permissions, frameUrl)
      if (matched.length === 0 && !hostAllowed) continue

      let code = ''
      let css = ''
      let runAt: ExtensionPlanEntry['runAt'] = 'document_idle'
      let first = true
      for (const script of matched) {
        if (first) {
          runAt = script.run_at
          first = false
        } else {
          runAt = earliest(runAt, script.run_at)
        }
        for (const path of script.js) {
          const value = this.deps.registry.readScript(info.id, path)
          if (value) code += `${code ? '\n;\n' : ''}${value}`
        }
        for (const path of script.css) css += this.deps.registry.readCss(info.id, path)
      }
      if (!code && !css && matched.length === 0 && hostAllowed) {
        // A host-permitted page needs a world for tabs.sendMessage and scripting,
        // but no packaged script runs until the extension asks for it.
        code = ''
      }
      entries.push({
        extensionId: info.id,
        worldId: 1000 + index,
        runAt,
        code,
        css,
        manifest: record.manifest
      })
    }
    this.plans.set(webContentsId, new Set(entries.map((entry) => entry.extensionId)))
    return entries
  }

  /** True when an extension may act on this tab frame. */
  allowed(extensionId: string, frameUrl: string, page: ExtensionPage | null): boolean {
    const record = this.deps.registry.get(extensionId)
    if (!record || !record.enabled) return false
    if (!page || page.kind === 'tor') return false
    if (page.kind === 'private' && !record.privateTabs) return false
    // Content scripts survive same-document navigation; trust the plan that was
    // actually injected rather than re-testing the current URL.
    if (this.plans.get(page.id)?.has(extensionId)) return true
    if (matchesAny(record.manifest.host_permissions, frameUrl)) return true
    return record.manifest.content_scripts.some((script) =>
      matchesAny(script.matches, frameUrl)
    )
  }

  manifest(id: string): ExtensionManifest | null {
    return this.deps.registry.get(id)?.manifest ?? null
  }

  pageForContents(id: number): ExtensionPage | null {
    return this.deps.host.extensionPages().find((page) => page.id === id) ?? null
  }

  pageForTabId(tabId: string): ExtensionPage | null {
    return this.deps.host.extensionPages().find((page) => page.tabId === tabId) ?? null
  }

  async invoke(
    extensionId: string,
    method: string,
    args: unknown[],
    sender: ExtensionSender
  ): Promise<unknown> {
    const record = this.deps.registry.get(extensionId)
    if (!record || !record.enabled) throw new Error('This extension is not installed')
    const manifest = record.manifest

    switch (method) {
      case 'ncc.panel.resize': {
        if (sender.from !== 'page') throw new Error('Only extension pages can resize a browser panel')
        this.deps.host.setExtensionPanelWidth(extensionId, Number(args[0]))
        return undefined
      }
      case 'ncc.panel.close': {
        if (sender.from !== 'page') throw new Error('Only extension pages can close a browser panel')
        if (sender.incognito) throw new Error('The companion panel is only available in a normal browser window')
        const sidePanel = this.deps.registry.get(extensionId)?.manifest.ncc.side_panel
        if (!sidePanel) throw new Error('This extension has no browser side panel')
        if (sender.extensionPagePath !== `/${sidePanel.replace(/^\/+/, '')}`) {
          throw new Error('Only the extension side panel can close its browser panel')
        }
        // Let Electron send the IPC response before destroying the calling page.
        setTimeout(() => this.deps.host.hideExtensionPanel(extensionId), 0)
        return undefined
      }
      case 'action.setBadgeText': {
        if (sender.from !== 'page' && sender.from !== 'background') {
          throw new Error('Only extension pages can update the toolbar badge')
        }
        const details = args[0] && typeof args[0] === 'object' && !Array.isArray(args[0])
          ? args[0] as { text?: unknown }
          : {}
        const text = typeof details.text === 'string' ? details.text.slice(0, 4) : ''
        const previous = this.actionBadges.get(extensionId) ?? ''
        if (previous === text) return undefined
        if (text) this.actionBadges.set(extensionId, text)
        else this.actionBadges.delete(extensionId)
        this.notify()
        return undefined
      }
      case 'ncc.identity.open-settings': {
        if (sender.from !== 'page') throw new Error('Only extension pages can open browser identity settings')
        if (sender.incognito) throw new Error('Identity settings are unavailable in a private window')
        const sidePanel = this.deps.registry.get(extensionId)?.manifest.ncc.side_panel
        if (!sidePanel || sender.extensionPagePath !== `/${sidePanel.replace(/^\/+/, '')}`) {
          throw new Error('Only the extension side panel can open browser identity settings')
        }
        this.deps.host.sendToChrome('ncc:open-settings', { section: 'identity' })
        return undefined
      }
      case 'runtime.sendMessage':
        return this.sendRuntimeMessage(record.id, args[0], sender)
      case 'storage.get': {
        this.require(manifest, 'storage')
        const area = storageArea(args[0])
        return this.deps.storage.get(extensionId, area, args[1])
      }
      case 'storage.set': {
        this.require(manifest, 'storage')
        const area = storageArea(args[0])
        const allowLargeLocalStorage = manifest.permissions.includes('storage:large')
        const result = this.deps.storage.set(extensionId, area, args[1], allowLargeLocalStorage)
        if (result.error) throw new Error(result.error)
        this.broadcastStorage(extensionId, result.changes, area)
        return undefined
      }
      case 'storage.remove': {
        this.require(manifest, 'storage')
        const area = storageArea(args[0])
        const result = this.deps.storage.remove(extensionId, area, args[1])
        this.broadcastStorage(extensionId, result.changes, area)
        return undefined
      }
      case 'storage.clear': {
        this.require(manifest, 'storage')
        const area = storageArea(args[0])
        const result = this.deps.storage.clear(extensionId, area)
        this.broadcastStorage(extensionId, result.changes, area)
        return undefined
      }
      case 'tabs.query':
        this.require(manifest, 'tabs')
        return this.queryTabs(record.id, args[0])
      case 'tabs.get': {
        this.require(manifest, 'tabs')
        const page = this.tabById(record.id, Number(args[0]))
        return page ? tabInfo(page) : null
      }
      case 'tabs.sendMessage':
        return this.sendTabMessage(record.id, args[0], args[1], sender)
      case 'tabs.create': {
        this.require(manifest, 'tabs')
        const props = args[0] && typeof args[0] === 'object' ? (args[0] as Record<string, unknown>) : {}
        const url = typeof props.url === 'string' ? props.url : undefined
        if (url && !/^(https?|ncc):\/\//i.test(url)) throw new Error('Unsupported tab URL')
        const tabId = this.deps.host.newTab(url)
        const page = this.deps.host.extensionPages().find((entry) => entry.tabId === tabId)
        return page ? tabInfo(page) : null
      }
      case 'tabs.update': {
        this.require(manifest, 'tabs')
        const page = this.tabById(record.id, Number(args[0]))
        if (!page) throw new Error('No such tab')
        const props = args[1] && typeof args[1] === 'object' ? (args[1] as Record<string, unknown>) : {}
        if (typeof props.url === 'string') {
          if (!/^(https?|ncc):\/\//i.test(props.url)) throw new Error('Unsupported tab URL')
          this.deps.host.navigateTab(page.tabId, props.url)
        }
        if (props.active === true) this.deps.host.selectTab(page.tabId)
        return tabInfo(page)
      }
      case 'tabs.remove': {
        this.require(manifest, 'tabs')
        const page = this.tabById(record.id, Number(args[0]))
        if (page) this.deps.host.closeTab(page.tabId)
        return undefined
      }
      case 'tabs.reload': {
        this.require(manifest, 'tabs')
        const page = this.tabById(record.id, Number(args[0]))
        if (!page) throw new Error('No such tab')
        this.deps.host.reloadTab(page.tabId)
        return undefined
      }
      case 'scripting.executeScript':
        return this.executeScript(record.id, args[0], sender)
      case 'contextMenus.create':
        this.require(manifest, 'contextMenus')
        return this.createContextMenu(record.id, args[0])
      case 'contextMenus.remove':
        this.require(manifest, 'contextMenus')
        this.removeContextMenu(record.id, args[0])
        return undefined
      case 'contextMenus.removeAll':
        this.require(manifest, 'contextMenus')
        this.contextMenus.delete(record.id)
        return undefined
      case 'notifications.create':
        this.require(manifest, 'notifications')
        return this.showNotification(record, args[0], args[1])
      case 'nostr.getPublicKey':
        this.require(manifest, 'nostr:pubkey')
        return this.nostr().getPublicKey(this.caller(record, sender))
      case 'nostr.getProfile':
        this.require(manifest, 'nostr:profile')
        return this.publicProfile(record.manifest, args[0], args[1])
      case 'contacts.state':
        return this.extensionContacts(record, sender, false)
      case 'contacts.refresh':
        return this.extensionContacts(record, sender, true)
      case 'blossom.groupImageRequest':
        this.require(manifest, 'blossom:group-image')
        return this.groupImageRequest(manifest, args[0])
      case 'blossom.mediaRequest':
        this.require(manifest, 'blossom:media')
        return this.mediaRequest(manifest, args[0], sender)
      case 'blossom.backupRequest':
        this.require(manifest, 'blossom:backup')
        return this.mediaRequest(manifest, args[0], sender, true)
      case 'vault.whiteNoiseRecoveryGet':
      case 'vault.whiteNoiseRecoverySet': {
        this.require(manifest, 'vault:white-noise-recovery')
        const caller = this.caller(record, sender)
        const pubkey = await this.nostr().getPublicKey(caller)
        if (args[0] !== pubkey) throw new Error('White Noise recovery is only available for the active NCC account.')
        if (method.endsWith('Get')) return this.deps.passwords.getWhiteNoiseRecovery(pubkey)
        const input = args[1]
        if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid White Noise recovery record.')
        return this.deps.passwords.setWhiteNoiseRecovery(pubkey, input as { key: string; manifest: string })
      }
      case 'nostr.signEvent':
        this.require(manifest, 'nostr:sign')
        return this.nostr().signEvent(this.caller(record, sender), args[0])
      case 'nostr.getRelays':
        this.require(manifest, 'nostr:pubkey')
        return this.nostr().getRelays()
      case 'nostr.requestEvents': {
        const relays = this.allowedRelays(record.manifest, args[0])
        const filters = Array.isArray(args[1]) ? args[1] : [args[1]]
        if (!filters.length || filters.some((filter) => !filter || typeof filter !== 'object' || Array.isArray(filter))) throw new Error('Invalid Nostr relay filters')
        const onauth = this.relayAuthSigner(record, sender)
        return Promise.all(relays.flatMap((relay) => filters.map((filter) => this.deps.relays.queryAuth([relay], filter as never, onauth))))
          .then((results) => [...new Map(results.flat().map((event) => [event.id, event])).values()])
      }
      case 'nostr.requestEventsReport': {
        const relays = this.allowedRelays(record.manifest, args[0])
        const filter = args[1]
        if (!filter || typeof filter !== 'object' || Array.isArray(filter)) throw new Error('Invalid Nostr relay filter')
        return this.deps.relays.queryAuthReport(relays, filter as never, this.relayAuthSigner(record, sender))
      }
      case 'nostr.publishEvent': {
        const relays = this.allowedRelays(record.manifest, args[0])
        const event = args[1]
        if (!event || typeof event !== 'object' || !Number.isInteger((event as { kind?: unknown }).kind) || typeof (event as { id?: unknown }).id !== 'string') throw new Error('Invalid signed Nostr event')
        const identity = this.deps.identity()
        const expectedPubkey = identity ? await identity.getPublicKey() : null
        const onauth = identity && expectedPubkey
          ? async (template: EventTemplate): Promise<Event> => {
              const signed = await identity.signEvent(template)
              if (!verifyEvent(signed) || signed.pubkey !== expectedPubkey) throw new Error('The active signer returned an invalid relay authentication event')
              return signed
            }
          : undefined
        return Promise.allSettled(relays.map((relay) => this.deps.relays.publishWithAuth(relay, event as never, onauth)))
          .then((results) => Object.fromEntries(results.map((result, index) => [relays[index], result.status === 'fulfilled' ? { from: relays[index], ok: true, message: result.value } : { from: relays[index], ok: false, message: errorMessage(result.reason) }])))
      }
      case 'nostr.nip04Encrypt':
        this.require(manifest, 'nostr:nip04')
        return this.nostr().nip04Encrypt(this.caller(record, sender), String(args[0]), args[1])
      case 'nostr.nip04Decrypt':
        this.require(manifest, 'nostr:nip04')
        return this.nostr().nip04Decrypt(this.caller(record, sender), String(args[0]), args[1])
      case 'nostr.nip44Encrypt':
        this.require(manifest, 'nostr:nip44')
        return this.nostr().nip44Encrypt(this.caller(record, sender), String(args[0]), args[1])
      case 'nostr.nip44Decrypt':
        this.require(manifest, 'nostr:nip44')
        return this.nostr().nip44Decrypt(this.caller(record, sender), String(args[0]), args[1])
      case 'marmot.list_accounts':
      case 'marmot.configure_relays':
      case 'marmot.attach_external_signer':
      case 'marmot.linked_devices':
      case 'marmot.device_link_snapshot':
      case 'marmot.start_device_link':
      case 'marmot.confirm_device_link_match':
      case 'marmot.cancel_device_link':
      case 'marmot.link_device':
      case 'marmot.decline_device_link':
      case 'marmot.rename_linked_device':
      case 'marmot.update_linked_device_settings':
      case 'marmot.remove_linked_device':
      case 'marmot.upload_media':
      case 'marmot.download_media':
      case 'marmot.update_group_image':
      case 'marmot.download_group_image':
      case 'marmot.create_group':
      case 'marmot.start_direct_conversation':
      case 'marmot.publish_key_package':
      case 'marmot.create_poll':
      case 'marmot.cast_poll_vote':
      case 'marmot.delete_message':
      case 'marmot.discard_failed_send':
      case 'marmot.react_to_message':
      case 'marmot.unreact_from_message':
      case 'marmot.poll_votes':
      case 'marmot.account_overview':
      case 'marmot.check_account_relays':
      case 'marmot.wait_for_update':
      case 'marmot.timeline_messages':
      case 'marmot.group_details':
      case 'marmot.quarantined_groups':
      case 'marmot.retry_group_hydration':
      case 'marmot.group_member_ids_page':
      case 'marmot.smart_folder_chat_ids':
      case 'marmot.update_group_relays':
      case 'marmot.enable_group_media':
      case 'marmot.update_group_profile':
      case 'marmot.update_message_retention':
      case 'marmot.remove_group_member':
      case 'marmot.set_group_member_admin':
      case 'marmot.invite_group_members':
      case 'marmot.group_invite_deliveries':
      case 'marmot.all_invite_deliveries':
      case 'marmot.pending_welcome_deliveries':
      case 'marmot.redeliver_welcome':
      case 'marmot.send_text':
      case 'marmot.chat_action':
      case 'marmot.begin_external_signer_onboarding':
      case 'marmot.onboarding_snapshot':
      case 'marmot.account_inbox_relays':
      case 'marmot.republish_account_inbox_relays':
      case 'marmot.set_account_inbox_relays':
      case 'marmot.run_onboarding':
      case 'marmot.acknowledge_onboarding_single_device':
      case 'marmot.onboarding_action':
      case 'marmot.cancel_onboarding': {
        if (!this.deps.marmot) throw new Error('Marmot runtime is not configured')
        const params = args[0] && typeof args[0] === 'object' && !Array.isArray(args[0])
          ? args[0] as Record<string, unknown>
          : {}
        if (marmotMethodRequiresMediaPermission(method, params)) this.require(manifest, 'blossom:media')
        return this.deps.marmot.invoke(method, params, sender, manifest)
      }
      default:
        throw new Error(`Unknown extension API: ${method}`)
    }
  }

  async clickAction(id: string, anchor: { top: number; left: number }): Promise<void> {
    const record = this.deps.registry.get(id)
    if (!record?.enabled || !record.manifest.action) {
      throw new Error('This extension action is no longer available. Refresh the browser window and try again.')
    }
    if (record.manifest.ncc.side_panel) {
      this.deps.host.toggleExtensionPanel(record.id, record.manifest.ncc.side_panel)
      return
    }
    if (record.manifest.action.default_popup) {
      this.openPopup(record.id, record.manifest.action.default_popup, anchor)
      return
    }
    const page = this.activePage()
    await this.fireBackground(record.id, 'action.clicked', { tab: page ? tabInfo(page) : null })
  }

  openOptions(id: string): void {
    const record = this.deps.registry.get(id)
    const page = record?.manifest.options_page
    if (!record || !page) return
    const win = new BrowserWindow({
      width: 780,
      height: 640,
      show: false,
      parent: this.deps.host.window,
      autoHideMenuBar: true,
      title: `${record.manifest.name} options`,
      backgroundColor: '#111318',
      webPreferences: this.pagePreferences()
    })
    win.webContents.setWindowOpenHandler(({ url }) => {
      if (/^(https?|ncc):\/\//i.test(url)) this.deps.host.newTab(url)
      return { action: 'deny' }
    })
    this.trackExtensionWindow(id, win)
    win.once('ready-to-show', () => win.show())
    void win.loadURL(extensionPageUrl(id, page))
  }

  contextMenuItems(url: string): Array<{ label: string; click: () => void }> {
    const items: Array<{ label: string; click: () => void }> = []
    const page = this.activePage()
    if (page?.kind === 'tor') return items
    for (const [extensionId, list] of this.contextMenus) {
      const record = this.deps.registry.get(extensionId)
      if (!record?.enabled) continue
      if (page && !this.allowed(extensionId, url, page)) continue
      for (const item of list) {
        if (!item.contexts.includes('all') && !item.contexts.includes('page')) continue
        if (item.documentUrlPatterns.length && !matchesAny(item.documentUrlPatterns, url)) {
          continue
        }
        items.push({
          label: item.title,
          click: () => {
            void this.fireBackground(extensionId, 'contextMenus.clicked', {
              menuItemId: item.id,
              pageUrl: url,
              tab: page ? tabInfo(page) : null
            })
          }
        })
      }
    }
    return items
  }

  onSessionReleased(kind: TabKind): void {
    if (kind === 'private') this.deps.storage.clearPrivate()
  }

  handleEventResult(webContentsId: number, payload: unknown): void {
    if (!payload || typeof payload !== 'object') return
    const value = payload as { requestId?: unknown; result?: unknown; error?: unknown }
    if (typeof value.requestId !== 'string') return
    const pending = this.pending.get(value.requestId) ?? this.runs.get(value.requestId)
    if (!pending || pending.webContentsId !== webContentsId) return
    this.pending.delete(value.requestId)
    this.runs.delete(value.requestId)
    clearTimeout(pending.timer)
    if (typeof value.error === 'string') pending.reject(new Error(value.error))
    else pending.resolve(value.result)
  }

  dispose(): void {
    this.disposed = true
    void this.deps.marmot?.close()
    for (const id of [...this.backgrounds.keys()]) this.closeBackground(id)
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer)
      pending.reject(new Error('The extension runtime stopped'))
    }
    this.pending.clear()
    for (const pending of this.runs.values()) {
      clearTimeout(pending.timer)
      pending.reject(new Error('The extension runtime stopped'))
    }
    this.runs.clear()
  }

  private finishInstall(result: ExtensionInstallResult, reloadTabs = true): ExtensionInstallResult {
    if (!result.ok || !result.extension) {
      if (result.error) console.warn('[extensions] install failed:', result.error)
      return result
    }
    this.notify()
    if (reloadTabs) this.reloadTabs(result.extension.id)
    return result
  }

  private notify(): void {
    this.deps.host.sendToChrome('ncc:extensions-state', this.state())
  }

  private activePage(): ExtensionPage | null {
    return this.deps.host.extensionPages().find((page) => page.active) ?? null
  }

  private require(manifest: ExtensionManifest, permission: string): void {
    if (!manifest.permissions.includes(permission)) {
      throw new Error(`The extension does not have the "${permission}" permission`)
    }
  }

  private async extensionContacts(
    record: { id: string; manifest: ExtensionManifest },
    sender: ExtensionSender,
    refresh: boolean
  ): Promise<unknown> {
    this.require(record.manifest, 'contacts:read')
    const caller = this.caller(record, sender)
    const pubkey = await this.nostr().getPublicKey(caller)
    if (refresh) await this.deps.contacts.refresh(pubkey)
    const state = this.deps.contacts.state()
    // Never return a cached list belonging to a different active browser account.
    return state.owner === pubkey
      ? state
      : { owner: pubkey, list: null, refreshing: false }
  }

  private async groupImageRequest(manifest: ExtensionManifest, input: unknown): Promise<unknown> {
    if (!input || typeof input !== 'object') throw new Error('Invalid group image request')
    const request = input as Record<string, unknown>
    const method = request.method
    if (method !== 'GET' && method !== 'PUT') throw new Error('Unsupported group image method')
    if (typeof request.url !== 'string' || request.url.length > 2048) throw new Error('Invalid group image URL')
    const url = new URL(request.url)
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || url.port && url.port !== '443') throw new Error('Only standard HTTPS Blossom URLs are allowed')
    if (method === 'PUT' ? url.pathname !== '/upload' : !/^\/[a-f0-9]{64}$/.test(url.pathname)) throw new Error('Invalid group image path')
    if (!matchesAny(manifest.host_permissions, `https://${url.host}/`)) throw new Error(`The extension has no permission for ${url.host}`)
    const headers = request.headers
    if (!headers || typeof headers !== 'object' || Array.isArray(headers)) throw new Error('Invalid group image headers')
    const normalized = new Map(Object.entries(headers as Record<string, unknown>).map(([key, value]) => [key.toLowerCase(), value]))
    let body: Uint8Array | undefined
    if (method === 'PUT') {
      if (normalized.size !== 3 || normalized.get('content-type') !== 'application/octet-stream' || typeof normalized.get('x-sha-256') !== 'string' || !/^[a-f0-9]{64}$/.test(normalized.get('x-sha-256') as string) || typeof normalized.get('authorization') !== 'string' || !(request.body instanceof Uint8Array)) throw new Error('Invalid Blossom upload request')
      body = request.body
      if (body.byteLength < 16 || body.byteLength > 5 * 1024 * 1024 || createHash('sha256').update(body).digest('hex') !== normalized.get('x-sha-256')) throw new Error('Blossom image hash or size is invalid')
      const authorization = normalized.get('authorization') as string
      if (authorization.length > 8192 || !/^Nostr [A-Za-z0-9_-]+$/.test(authorization)) throw new Error('Invalid Blossom upload authorization')
      try {
        const event = JSON.parse(Buffer.from(authorization.slice(6), 'base64url').toString('utf8')) as Event
        const now = Math.floor(Date.now() / 1000)
        const expiration = event.tags.find((tag) => tag[0] === 'expiration')?.[1]
        if (!verifyEvent(event) || event.kind !== 24242 || event.content !== 'Upload Blob' || event.created_at >= now || event.created_at < now - 600 || !expiration || !/^\d+$/.test(expiration) || Number(expiration) <= now || Number(expiration) > now + 600 || JSON.stringify(event.tags) !== JSON.stringify([
          ['t', 'upload'],
          ['expiration', expiration],
          ['x', normalized.get('x-sha-256')],
          ['server', url.hostname.toLowerCase()]
        ])) throw new Error()
      } catch {
        throw new Error('Invalid Blossom upload authorization')
      }
    } else if (Object.keys(headers).length !== 0 || request.body !== undefined) {
      throw new Error('Invalid Blossom download request')
    }
    const maxBytes = method === 'PUT' ? 16 * 1024 : 5 * 1024 * 1024
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 30_000)
    try {
      const response = await fetch(url, { method, headers: headers as Record<string, string>, body: body ? Buffer.from(body) : undefined, signal: controller.signal, redirect: 'manual', credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store' })
      if (response.status >= 300 && response.status < 400 || !response.body) throw new Error('Blossom server returned an invalid response')
      const reader = response.body.getReader()
      const byteLimit = response.status >= 200 && response.status < 300 ? maxBytes : Math.min(maxBytes, 1024)
      const chunks: Uint8Array[] = []
      let total = 0
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        total += value.byteLength
        if (total > byteLimit) { await reader.cancel(); throw new Error('Blossom response exceeded the size limit') }
        chunks.push(value)
      }
      return { status: response.status, body: Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))), headers: {} }
    } finally {
      clearTimeout(timer)
    }
  }

  private async mediaRequest(manifest: ExtensionManifest, input: unknown, sender: ExtensionSender, backup = false): Promise<unknown> {
    if (!input || typeof input !== 'object') throw new Error('Invalid encrypted media request')
    const request = input as Record<string, unknown>
    const method = request.method
    if (method !== 'GET' && method !== 'PUT') throw new Error('Unsupported encrypted media method')
    if (typeof request.url !== 'string' || request.url.length > 2048) throw new Error('Invalid encrypted media URL')
    const url = new URL(request.url)
    if (url.protocol !== 'https:' || !url.hostname || url.username || url.password || url.hash || backup && url.search || url.port && url.port !== '443') {
      throw new Error('Only standard HTTPS Blossom URLs are allowed')
    }
    if (!matchesAny(manifest.host_permissions, `https://${url.host}/`)) throw new Error(`The extension has no permission for ${url.host}`)
    if (method === 'PUT' && url.pathname !== '/upload') throw new Error('Invalid Blossom upload path')
    if (backup && method === 'GET' && !/^\/[a-f0-9]{64}$/.test(url.pathname)) throw new Error('Invalid recovery backup path')

    const inputHeaders = request.headers
    if (!inputHeaders || typeof inputHeaders !== 'object' || Array.isArray(inputHeaders)) throw new Error('Invalid encrypted media headers')
    const headers = new Map(Object.entries(inputHeaders as Record<string, unknown>).map(([key, value]) => [key.toLowerCase(), value]))
    let body: Uint8Array | undefined
    if (method === 'PUT') {
      if (headers.size !== 3 || headers.get('content-type') !== 'application/octet-stream' ||
          typeof headers.get('x-sha-256') !== 'string' || !/^[a-f0-9]{64}$/.test(headers.get('x-sha-256') as string) ||
          typeof headers.get('authorization') !== 'string' || !(request.body instanceof Uint8Array)) {
        throw new Error('Invalid encrypted media upload request')
      }
      body = request.body
      const hash = headers.get('x-sha-256') as string
      if (body.byteLength < 16 || body.byteLength > (backup ? 8 : 26) * 1024 * 1024 || createHash('sha256').update(body).digest('hex') !== hash) {
        throw new Error('Encrypted media upload hash or size is invalid')
      }
      const authorization = headers.get('authorization') as string
      if (authorization.length > 8192 || !/^Nostr [A-Za-z0-9+/]+={0,2}$/.test(authorization)) throw new Error('Invalid Blossom upload authorization')
      try {
        const event = JSON.parse(Buffer.from(authorization.slice(6), 'base64').toString('utf8')) as Event
        const now = Math.floor(Date.now() / 1000)
        const expiration = event.tags.find(tag => tag[0] === 'expiration')?.[1]
        const activePubkey = await this.nostr().getPublicKey(this.caller({ id: sender.extensionId, manifest }, sender))
        if (!verifyEvent(event) || event.kind !== 24242 || event.content !== (backup ? 'Upload White Noise recovery backup' : 'Upload encrypted media') ||
            event.pubkey !== activePubkey || event.created_at > now || event.created_at < now - 600 ||
            !expiration || !/^\d+$/.test(expiration) || Number(expiration) <= now || Number(expiration) > now + 600 ||
            JSON.stringify(event.tags) !== JSON.stringify([
              ['t', 'upload'],
              ['x', hash],
              ['expiration', expiration],
              ['server', url.hostname.toLowerCase()]
            ])) throw new Error()
      } catch {
        throw new Error('Invalid encrypted media upload authorization')
      }
    } else if (headers.size !== 0 || request.body !== undefined) {
      throw new Error('Invalid encrypted media download request')
    }

    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 30_000)
    try {
      const response = await fetch(url, {
        method,
        headers: Object.fromEntries(headers as Map<string, string>),
        body: body ? Buffer.from(body) : undefined,
        signal: controller.signal,
        redirect: 'manual',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        cache: 'no-store'
      })
      if (response.status >= 300 && response.status < 400) throw new Error('Blossom server redirected an encrypted media request')
      const limit = response.status >= 200 && response.status < 300
        ? (method === 'PUT' ? 16 * 1024 : (backup ? 8 : 26) * 1024 * 1024)
        : 1024
      const chunks: Uint8Array[] = []
      let size = 0
      if (response.body) {
        const reader = response.body.getReader()
        try {
          while (true) {
            const { done, value } = await reader.read()
            if (done) break
            size += value.byteLength
            if (size > limit) { await reader.cancel(); throw new Error('Blossom response exceeded the encrypted media size limit') }
            chunks.push(value)
          }
        } finally {
          reader.releaseLock()
        }
      }
      return {
        status: response.status,
        body: Buffer.concat(chunks.map(chunk => Buffer.from(chunk))),
        headers: { 'content-type': response.headers.get('content-type') ?? 'application/octet-stream' }
      }
    } finally {
      clearTimeout(timer)
    }
  }

  private async publicProfile(manifest: ExtensionManifest, pubkeyValue: unknown, relayValue: unknown): Promise<unknown> {
    if (typeof pubkeyValue !== 'string' || !/^[0-9a-f]{64}$/i.test(pubkeyValue)) throw new Error('Invalid profile public key')
    const relays = this.allowedRelays(manifest, relayValue)
    const events = await this.deps.relays.query(relays, { kinds: [0], authors: [pubkeyValue.toLowerCase()], limit: 10 })
    return publicProfileFromEvents(events, pubkeyValue)
  }

  private relayAuthSigner(record: { id: string; manifest: ExtensionManifest }, sender: ExtensionSender) {
    const signer = this.nostr()
    const caller = this.caller(record, sender)
    return async (template: EventTemplate): Promise<Event> => {
      const expectedPubkey = await signer.getPublicKey(caller)
      const signed = await signer.signEvent(caller, template)
      if (!verifyEvent(signed) || signed.pubkey !== expectedPubkey) {
        throw new Error('The active extension signer returned an invalid relay authentication event')
      }
      return signed
    }
  }

  private nostr(): Nip07Service {
    const service = this.deps.nip07()
    if (!service) throw new Error('The signer is not ready')
    return service
  }

  private caller(record: { id: string; manifest: ExtensionManifest }, sender: ExtensionSender) {
    const kind = sender.tab?.kind ?? 'normal'
    return {
      origin: `extension:${record.id}`,
      label: record.manifest.name,
      kind,
      ephemeral: kind !== 'normal',
      torTab: false
    }
  }

  private allowedRelays(manifest: ExtensionManifest, input: unknown): string[] {
    if (!Array.isArray(input) || input.length === 0 || input.length > 12) throw new Error('Choose between one and twelve permitted relays')
    return [...new Set(input.map((value) => {
      if (typeof value !== 'string') throw new Error('Invalid relay URL')
      const url = new URL(value)
      if (url.protocol !== 'wss:' || url.username || url.password || url.hash) throw new Error('Only secure WebSocket relays are allowed')
      const matchUrl = `https://${url.host}/`
      if (!matchesAny(manifest.host_permissions, matchUrl)) throw new Error(`The extension has no permission for relay ${url.host}`)
      return url.toString()
    }))]
  }

  private queryTabs(extensionId: string, query: unknown): unknown[] {
    const record = this.deps.registry.get(extensionId)
    if (!record) return []
    const value = query && typeof query === 'object' ? (query as Record<string, unknown>) : {}
    const patterns = Array.isArray(value.url)
      ? value.url.filter((entry): entry is string => typeof entry === 'string')
      : typeof value.url === 'string'
        ? [value.url]
        : []
    return this.deps.host
      .extensionPages()
      .filter((page) => page.kind !== 'tor')
      .filter((page) => page.kind !== 'private' || record.privateTabs)
      .filter((page) => (value.active === true ? page.active : true))
      .filter((page) => (patterns.length ? matchesAny(patterns, page.url) : true))
      .map(tabInfo)
  }

  private tabById(extensionId: string, tabId: number): ExtensionPage | null {
    const record = this.deps.registry.get(extensionId)
    if (!record) return null
    const page = this.pageForContents(tabId)
    if (!page || page.kind === 'tor') return null
    if (page.kind === 'private' && !record.privateTabs) return null
    if (!this.allowed(extensionId, page.url, page)) return null
    return page
  }

  private async sendRuntimeMessage(
    extensionId: string,
    message: unknown,
    sender: ExtensionSender
  ): Promise<unknown> {
    if (sender.from === 'background') {
      const pages = this.deps.host
        .extensionPages()
        .filter((page) => page.kind !== 'tor')
        .filter((page) => this.allowed(extensionId, page.url, page))
      for (const page of pages) {
        if (!this.hasWorld(extensionId, page)) continue
        const result = await this.sendEventToContents(page, extensionId, 'runtime.message', {
          message,
          sender: { id: extensionId, url: sender.tab?.url ?? '' }
        })
        if (result !== undefined) return result
      }
      return undefined
    }
    return this.sendEventToBackground(extensionId, 'runtime.message', {
      message,
      sender: {
        id: extensionId,
        tab: sender.tab ? tabInfo(sender.tab) : undefined,
        url: sender.tab?.url ?? ''
      }
    })
  }

  private async sendTabMessage(
    extensionId: string,
    tabId: unknown,
    message: unknown,
    sender: ExtensionSender
  ): Promise<unknown> {
    this.require(this.deps.registry.get(extensionId)!.manifest, 'tabs')
    const page = this.tabById(extensionId, Number(tabId))
    if (!page) throw new Error('No such tab')
    if (!this.hasWorld(extensionId, page)) return undefined
    return this.sendEventToContents(page, extensionId, 'runtime.message', {
      message,
      sender: { id: extensionId, url: sender.tab?.url ?? '' }
    })
  }

  private async executeScript(
    extensionId: string,
    injection: unknown,
    sender: ExtensionSender
  ): Promise<unknown> {
    const record = this.deps.registry.get(extensionId)
    if (!record) throw new Error('This extension is not installed')
    this.require(record.manifest, 'scripting')
    const value = injection && typeof injection === 'object' ? (injection as Record<string, unknown>) : {}
    const target = value.target && typeof value.target === 'object' ? (value.target as Record<string, unknown>) : {}
    const tabId = Number(target.tabId)
    const page = this.tabById(extensionId, tabId)
    if (!page) throw new Error('No such tab')
    const files = Array.isArray(value.files)
      ? value.files.filter((entry): entry is string => typeof entry === 'string')
      : []
    if (files.length === 0) throw new Error('Only files-based executeScript is supported')
    let code = ''
    for (const file of files) {
      const script = this.deps.registry.readScript(extensionId, file)
      if (!script) throw new Error(`Script not found: ${file}`)
      code += `${code ? '\n;\n' : ''}${script}`
    }
    const result = await this.runInContents(page, extensionId, code)
    return [{ frameId: 0, result }]
  }

  private createContextMenu(extensionId: string, props: unknown): string | number {
    const value = props && typeof props === 'object' ? (props as Record<string, unknown>) : {}
    const title = typeof value.title === 'string' ? value.title.slice(0, 200) : ''
    if (!title && value.type !== 'separator') throw new Error('contextMenus.create needs a title')
    const id =
      typeof value.id === 'string' || typeof value.id === 'number'
        ? value.id
        : `${extensionId}:${randomUUID()}`
    const contexts = Array.isArray(value.contexts)
      ? value.contexts.filter((entry): entry is string => typeof entry === 'string')
      : ['page']
    const documentUrlPatterns = Array.isArray(value.documentUrlPatterns)
      ? value.documentUrlPatterns.filter(
          (entry): entry is string => typeof entry === 'string'
        )
      : []
    const list = this.contextMenus.get(extensionId) ?? []
    const item: ContextMenuItem = {
      id,
      title,
      contexts,
      documentUrlPatterns,
      extensionId
    }
    const index = list.findIndex((entry) => entry.id === id)
    if (index >= 0) list[index] = item
    else list.push(item)
    this.contextMenus.set(extensionId, list)
    return id
  }

  private removeContextMenu(extensionId: string, id: unknown): void {
    const list = this.contextMenus.get(extensionId)
    if (!list) return
    this.contextMenus.set(
      extensionId,
      list.filter((entry) => entry.id !== id)
    )
  }

  private showNotification(record: { id: string; manifest: ExtensionManifest }, title: unknown, options: unknown): string {
    if (!Notification.isSupported()) return ''
    const value = options && typeof options === 'object' ? (options as Record<string, unknown>) : {}
    const id = typeof title === 'string' && title ? title : randomUUID()
    const notification = new Notification({
      title: typeof value.title === 'string' ? value.title : record.manifest.name,
      body: typeof value.message === 'string' ? value.message : '',
      silent: value.silent === true
    })
    notification.show()
    return id
  }

  private async fireBackground(extensionId: string, kind: string, data: unknown): Promise<void> {
    try {
      await this.sendEventToBackground(extensionId, kind, data)
    } catch {
      // Fire-and-forget events must not surface as unhandled rejections.
    }
  }

  private async sendEventToBackground(
    extensionId: string,
    kind: string,
    data: unknown
  ): Promise<unknown> {
    const host = await this.ensureBackground(extensionId)
    if (!host) return undefined
    const requestId = randomUUID()
    const result = new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(requestId)
        reject(new Error('The extension background did not respond'))
      }, this.requestTimeoutMs)
      timer.unref?.()
      this.pending.set(requestId, {
        resolve,
        reject,
        timer,
        webContentsId: host.window.webContents.id
      })
    })
    host.active += 1
    host.window.webContents.send('ext:event', { requestId, kind, data })
    try {
      return await result
    } finally {
      host.active -= 1
      this.scheduleIdle(extensionId, host)
    }
  }

  private async sendEventToContents(
    page: ExtensionPage,
    extensionId: string,
    kind: string,
    data: unknown
  ): Promise<unknown> {
    const requestId = randomUUID()
    const result = new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(requestId)
        reject(new Error('The page did not respond'))
      }, this.requestTimeoutMs)
      timer.unref?.()
      this.pending.set(requestId, { resolve, reject, timer, webContentsId: page.id })
    })
    const sent = this.deps.host.sendToContent(page.tabId, 'ext:event', {
      requestId,
      extensionId,
      kind,
      data
    })
    if (!sent) {
      const pending = this.pending.get(requestId)
      if (pending) clearTimeout(pending.timer)
      this.pending.delete(requestId)
      throw new Error('The page is no longer available')
    }
    return result
  }

  private async runInContents(
    page: ExtensionPage,
    extensionId: string,
    code: string
  ): Promise<unknown> {
    const requestId = randomUUID()
    const result = new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.runs.delete(requestId)
        reject(new Error('The page did not run the script'))
      }, this.requestTimeoutMs)
      timer.unref?.()
      this.runs.set(requestId, { resolve, reject, timer, webContentsId: page.id })
    })
    const sent = this.deps.host.sendToContent(page.tabId, 'ext:run', {
      requestId,
      extensionId,
      code
    })
    if (!sent) {
      const pending = this.runs.get(requestId)
      if (pending) clearTimeout(pending.timer)
      this.runs.delete(requestId)
      throw new Error('The page is no longer available')
    }
    return result
  }

  private broadcastStorage(
    extensionId: string,
    changes: StorageChanges,
    area: ExtensionStorageArea
  ): void {
    if (Object.keys(changes).length === 0) return
    void this.fireBackground(extensionId, 'storage.changed', { changes, area })
    for (const page of this.deps.host.extensionPages()) {
      if (!this.allowed(extensionId, page.url, page)) continue
      if (!this.hasWorld(extensionId, page)) continue
      this.deps.host.sendToContent(page.tabId, 'ext:event', {
        extensionId,
        kind: 'storage.changed',
        data: { changes, area }
      })
    }
  }

  private hasWorld(extensionId: string, page: ExtensionPage): boolean {
    return this.planFor(page.id, page.url).some((entry) => entry.extensionId === extensionId)
  }

  private async ensureBackground(extensionId: string): Promise<BackgroundHost | null> {
    if (this.disposed) return null
    const existing = this.backgrounds.get(extensionId)
    if (existing && !existing.window.isDestroyed()) {
      if (existing.idleTimer) {
        clearTimeout(existing.idleTimer)
        existing.idleTimer = null
      }
      await existing.ready
      return existing
    }
    const record = this.deps.registry.get(extensionId)
    if (!record || !record.enabled || !record.manifest.background) return null

    const win = new BrowserWindow({
      show: false,
      width: 480,
      height: 320,
      skipTaskbar: true,
      webPreferences: {
        ...this.pagePreferences(),
        backgroundThrottling: false
      }
    })
    const host: BackgroundHost = {
      window: win,
      ready: Promise.resolve(),
      idleTimer: null,
      active: 0
    }
    host.ready = new Promise<void>((resolve, reject) => {
      win.webContents.once('did-finish-load', () => resolve())
      win.webContents.once('did-fail-load', (_event, code, description) =>
        reject(new Error(`Background page failed to load (${code} ${description})`))
      )
    })
    win.webContents.setWindowOpenHandler(({ url }) => {
      if (/^(https?|ncc):\/\//i.test(url)) this.deps.host.newTab(url)
      return { action: 'deny' }
    })
    win.on('closed', () => {
      const current = this.backgrounds.get(extensionId)
      if (current?.window === win) this.backgrounds.delete(extensionId)
    })
    win.webContents.on('render-process-gone', () => {
      win.destroy()
    })
    this.backgrounds.set(extensionId, host)
    void win.loadURL(extensionPageUrl(extensionId, '__ncc_background__.html')).catch(() => undefined)
    try {
      await host.ready
    } catch (error) {
      this.backgrounds.delete(extensionId)
      if (!win.isDestroyed()) win.destroy()
      throw error
    }
    const recordNow = this.deps.registry.get(extensionId)
    if (recordNow && !this.installedSent.has(extensionId) && recordNow.installedAt >= this.startedAt) {
      this.installedSent.add(extensionId)
      await this.fireBackgroundEventRaw(host, 'runtime.installed', {
        reason: 'install',
        previousVersion: null
      })
    } else if (!this.startupSent.has(extensionId)) {
      this.startupSent.add(extensionId)
      await this.fireBackgroundEventRaw(host, 'runtime.startup', {})
    }
    return host
  }

  private async fireBackgroundEventRaw(
    host: BackgroundHost,
    kind: string,
    data: unknown
  ): Promise<void> {
    const requestId = randomUUID()
    const result = new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(requestId)
        resolve(undefined)
      }, this.requestTimeoutMs)
      timer.unref?.()
      this.pending.set(requestId, {
        resolve,
        reject,
        timer,
        webContentsId: host.window.webContents.id
      })
    })
    host.window.webContents.send('ext:event', { requestId, kind, data })
    await result
  }

  private scheduleIdle(extensionId: string, host: BackgroundHost): void {
    if (host.idleTimer) clearTimeout(host.idleTimer)
    host.idleTimer = setTimeout(() => {
      if (host.active > 0) return
      this.closeBackground(extensionId)
    }, this.backgroundIdleMs)
    host.idleTimer.unref?.()
  }

  private closeBackground(extensionId: string): void {
    const host = this.backgrounds.get(extensionId)
    if (!host) return
    this.backgrounds.delete(extensionId)
    if (host.idleTimer) clearTimeout(host.idleTimer)
    if (!host.window.isDestroyed()) host.window.destroy()
  }

  private trackExtensionWindow(extensionId: string, window: BrowserWindow): void {
    const windows = this.extensionWindows.get(extensionId) ?? new Set<BrowserWindow>()
    windows.add(window)
    this.extensionWindows.set(extensionId, windows)
    window.once('closed', () => {
      windows.delete(window)
      if (windows.size === 0) this.extensionWindows.delete(extensionId)
    })
  }

  private closeExtensionWindows(extensionId: string): void {
    const windows = this.extensionWindows.get(extensionId)
    this.extensionWindows.delete(extensionId)
    for (const window of windows ?? []) {
      if (!window.isDestroyed()) window.destroy()
    }
  }

  private reloadTabs(extensionId: string): void {
    const record = this.deps.registry.get(extensionId)
    if (!record?.enabled) return
    for (const page of this.deps.host.extensionPages()) {
      if (!this.allowed(extensionId, page.url, page)) continue
      if (page.url && !page.url.startsWith('about:')) this.deps.host.reloadTab(page.tabId)
    }
  }

  /** Reload every tab this extension could ever touch, including revoked private tabs. */
  private reloadTabsFor(extensionId: string): void {
    for (const tabId of this.tabsFor(extensionId)) this.deps.host.reloadTab(tabId)
  }

  private tabsFor(extensionId: string): string[] {
    const record = this.deps.registry.get(extensionId)
    if (!record) return []
    const tabIds = new Set<string>()
    for (const page of this.deps.host.extensionPages()) {
      if (page.kind === 'tor') continue
      if (!page.url || page.url.startsWith('about:')) continue
      const matches =
        matchesAny(record.manifest.host_permissions, page.url) ||
        record.manifest.content_scripts.some((script) => matchesAny(script.matches, page.url))
      if (matches) tabIds.add(page.tabId)
    }
    return [...tabIds]
  }

  private pagePreferences(): Electron.WebPreferences {
    return {
      preload: this.deps.preloadPath,
      partition: this.deps.partition,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false,
      safeDialogs: true
    }
  }

  private openPopup(
    extensionId: string,
    page: string,
    anchor: { top: number; left: number }
  ): void {
    const width = 380
    const height = 540
    const win = new BrowserWindow({
      width,
      height,
      show: false,
      frame: false,
      resizable: false,
      minimizable: false,
      maximizable: false,
      skipTaskbar: true,
      parent: this.deps.host.window,
      alwaysOnTop: true,
      backgroundColor: '#111318',
      webPreferences: this.pagePreferences()
    })
    win.setAlwaysOnTop(true, 'pop-up-menu')
    const bounds = this.deps.host.window.getContentBounds()
    const work = screen.getDisplayMatching(bounds).workArea
    const x = Math.min(
      Math.max(work.x, bounds.x + anchor.left),
      work.x + work.width - width
    )
    const y = Math.min(
      Math.max(work.y, bounds.y + anchor.top),
      work.y + work.height - height
    )
    win.setPosition(Math.round(x), Math.round(y))
    win.webContents.setWindowOpenHandler(({ url }) => {
      if (/^(https?|ncc):\/\//i.test(url)) this.deps.host.newTab(url)
      return { action: 'deny' }
    })
    this.trackExtensionWindow(extensionId, win)
    win.once('ready-to-show', () => win.show())
    win.on('blur', () => {
      if (!win.isDestroyed()) win.close()
    })
    void win.loadURL(extensionPageUrl(extensionId, page))
  }
}

function storageArea(value: unknown): ExtensionStorageArea {
  if (value === 'local' || value === 'sync' || value === 'session' || value === 'private') {
    return value
  }
  return 'local'
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function earliest(
  a: ExtensionPlanEntry['runAt'],
  b: ExtensionPlanEntry['runAt']
): ExtensionPlanEntry['runAt'] {
  const order = { document_start: 0, document_end: 1, document_idle: 2 }
  return order[a] <= order[b] ? a : b
}

function tabInfo(page: ExtensionPage): Record<string, unknown> {
  return {
    id: page.id,
    index: 0,
    windowId: 1,
    active: page.active,
    incognito: page.incognito,
    url: page.url,
    title: page.title,
    status: 'complete'
  }
}

