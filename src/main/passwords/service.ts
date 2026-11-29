import { randomBytes, randomUUID } from 'node:crypto'
import { type Event, type EventTemplate, type Filter } from 'nostr-tools'
import {
  activeEntries,
  canUsePasswordOrigin,
  entriesForOrigin,
  findEntry,
  findEntryFor,
  isPlaintextNcc,
  mergeVaults,
  pageOriginFromUrl,
  scanVaultHealth,
  summarizeVault,
  toTombstone,
  type PasswordVault
} from '@shared/passwords'
import { VAULT_INCOMPLETE } from '@shared/password-parts'
import type { AppConfig, IdentityStatus } from '@shared/types'
import type {
  PasswordConfig,
  PasswordContext,
  PasswordCopyResult,
  PasswordDraft,
  PasswordEntry,
  PasswordExportResult,
  PasswordFillResult,
  PasswordGeneratorOptions,
  PasswordHealthReport,
  PasswordImportPreview,
  PasswordPage,
  PasswordSaveRequest,
  PasswordSaveResult,
  PasswordSuggestions,
  PasswordSummary,
  PasswordToast,
  PasswordTotpCode,
  PasswordVaultStatus
} from '@shared/passwords'
import type { PasswordCache } from './cache'
import { generatePassword } from './generator'
import { normalizeTotpInput, totpFor } from './totp'
import type { PasskeyCreationOptions, PasskeyRequestOptions } from './passkeys'
import { PasswordFill } from './fill'
import { PasswordTransfer } from './transfer'
import { messageOf } from './errors'
import { PasswordSync } from './sync'
import { VAULT_ERROR, applyEntry, emptyVault, safeTotp, summary } from './vault-ops'
import {
  canHandleWebauthn,
  hasWebauthnCandidates,
  hasWebauthnCredentials,
  hasWebauthnCredentialsForPage,
  isWebauthnAuthenticatorAvailable,
  webauthnCreate,
  webauthnGet,
  type WebauthnContext
} from './webauthn'

export interface ProviderLike {
  getPublicKey(): Promise<string>
  signEvent(template: EventTemplate): Promise<Event>
  nip44Encrypt(peer: string, plaintext: string): Promise<string>
  nip44Decrypt(peer: string, ciphertext: string): Promise<string>
}

export interface PasswordIdentityLike {
  status(): IdentityStatus
  provider(): ProviderLike | null
}

export interface PasswordConfigStoreLike {
  get(): AppConfig
  getRelays(): string[]
  setPasswordConfig(input: unknown): AppConfig
  addNeverSave(origin: string): AppConfig
  removeNeverSave(origin: string): AppConfig
}

export interface PasswordRelayPoolLike {
  query(relays: string[], filter: Filter): Promise<Event[]>
  queryAuth(
    relays: string[],
    filter: Filter,
    onauth?: (event: EventTemplate) => Promise<Event>
  ): Promise<Event[]>
  /** Optional: also reports how many relays answered, so a dead relay is not "up to date". */
  queryAuthReport?(
    relays: string[],
    filter: Filter,
    onauth?: (event: EventTemplate) => Promise<Event>
  ): Promise<{ events: Event[]; answered: number; asked?: number; unanswered?: string[] }>
  publishWithAuth(
    url: string,
    event: Event,
    onauth?: (event: EventTemplate) => Promise<Event>
  ): Promise<string>
}

export interface PasswordHost {
  activePage(): PasswordPage | null
  pageForTab(tabId: string): PasswordPage | null
  tabIdForContents(webContentsId: number): string | null
  sendToChrome(channel: string, payload?: unknown): boolean
  sendToContent(tabId: string, channel: string, payload: unknown): boolean
}

export interface PasswordClipboard {
  writeText(value: string): void
  readText(): Promise<string>
  clear(): void
}

export interface PasswordFileDialogs {
  open(): Promise<{ path: string; text: string } | null>
  save(defaultName: string, data: string): Promise<string | null>
}

export interface PasswordServiceDeps {
  config: PasswordConfigStoreLike
  identity: PasswordIdentityLike
  migrationSources?: () => Array<{ pubkey: string; provider: ProviderLike }>
  localIdentitySecrets?: () => Array<{ npub: string; nsec: string }>
  /** Recreates a local agent record from its synced `agent:` vault entry, if missing. */
  automationAgents?: {
    has(id: string): boolean
    restore(id: string, name: string, npub: string, nsec: string): void
  }
  relays: PasswordRelayPoolLike
  cache: PasswordCache
  host: PasswordHost
  clipboard: PasswordClipboard
  dialogs: PasswordFileDialogs
  onLock?: () => void
  now?: () => number
}

interface PendingSave {
  request: PasswordSaveRequest
  password: string
  tabId: string
  expires: number
  /** Being saved now, so a second answer must not start another write. */
  saving?: boolean
}

const SAVE_TTL = 120_000
/** How long an account name from a username-only step waits for its password. */
const USERNAME_TTL = 600_000
const FILL_FIRST_STEP = 'Username filled. Continue, then fill the password.'

const LOCKED = 'Unlock the password manager first'

export class PasswordService {
  private readonly now: () => number
  private unlocked = false
  private pubkey: string | null = null
  private vault: PasswordVault | null = null
  private error: string | null = null
  private lockTimer: NodeJS.Timeout | null = null
  private readonly pendingSaves = new Map<string, PendingSave>()
  private readonly saveTimers = new Map<string, NodeJS.Timeout>()
  /** Account names from username-only steps, by origin. */
  private readonly usernameHints = new Map<string, { username: string; expires: number }>()
  private readonly migratingVaults = new Set<string>()
  private readonly backfillingSecrets = new Set<string>()
  private readonly syncEngine: PasswordSync
  private readonly transfer: PasswordTransfer
  private readonly fillController: PasswordFill
  private readonly webauthnContext: WebauthnContext

  constructor(private readonly deps: PasswordServiceDeps) {
    this.now = deps.now ?? (() => Date.now())
    this.syncEngine = new PasswordSync({
      isUnlocked: () => this.unlocked,
      vault: () => this.vault,
      setVault: (vault) => {
        this.vault = vault
      },
      pubkey: () => this.pubkey,
      setError: (error) => {
        this.error = error
      },
      now: () => this.now(),
      config: deps.config,
      relays: deps.relays,
      cache: deps.cache,
      status: () => this.status(),
      sendStatus: () => this.sendStatus(),
      sendContext: () => this.sendContext()
    })
    this.fillController = new PasswordFill({
      unlocked: () => this.unlocked,
      vault: () => this.vault,
      host: deps.host,
      touch: () => this.touch(),
      sendContext: () => this.sendContext()
    })
    this.transfer = new PasswordTransfer({
      unlocked: () => this.unlocked,
      vault: () => this.vault,
      pubkey: () => this.pubkey,
      now: () => this.now(),
      dialogs: deps.dialogs,
      requireProvider: () => this.requireProvider(),
      decryptEvent: (provider, event) => this.syncEngine.decryptEvent(provider, event),
      ensureLatest: (provider, pubkey) => this.syncEngine.ensureLatest(provider, pubkey),
      commit: (provider, pubkey, next) => this.syncEngine.commit(provider, pubkey, next),
      savedEvents: () => this.syncEngine.savedEvents(),
      incomplete: () => this.syncEngine.incomplete(),
      status: () => this.status(),
      sendToast: (toast) => this.sendToast(toast)
    })
    this.webauthnContext = {
      unlocked: () => this.unlocked,
      vault: () => this.vault,
      pubkey: () => this.pubkey,
      now: () => this.now(),
      touch: () => this.touch(),
      requireProvider: () => this.requireProvider(),
      ensureLatest: (provider, pubkey) => this.syncEngine.ensureLatest(provider, pubkey),
      commit: (provider, pubkey, next) => this.syncEngine.commit(provider, pubkey, next)
    }
  }

  status(): PasswordVaultStatus {
    const identity = this.deps.identity.status()
    const provider = this.deps.identity.provider()
    const config = this.deps.config.get().passwords
    const relays = this.syncEngine.relayInfo(config)
    const sync = this.syncEngine.state()
    return {
      configured: identity.configured && provider != null,
      available: provider != null,
      unlocked: this.unlocked,
      entryCount: this.vault ? activeEntries(this.vault).filter((entry) => !entry.origin.endsWith('/white-noise-recovery')).length : 0,
      pending: sync.pending,
      syncing: sync.syncing,
      lastSyncedAt: sync.lastSyncedAt,
      relays: relays.urls,
      relaySource: relays.source,
      mode: identity.mode,
      error: this.error ?? (this.unlocked && this.syncEngine.incomplete() ? VAULT_INCOMPLETE : null),
      autoLockMinutes: config.autoLockMinutes,
      offerSave: config.offerSave,
      useNip65: config.useNip65,
      vaultRelay: config.vaultRelay,
      neverSave: config.neverSave,
      rotationDays: config.rotationDays
    }
  }

  /** Local-only scan of the unlocked vault for weak, reused, and stale passwords. */
  health(): PasswordHealthReport {
    if (!this.unlocked || !this.vault) {
      return { scannedAt: this.now(), weakCount: 0, reusedCount: 0, oldCount: 0, entries: [] }
    }
    this.touch()
    const rotationDays = this.deps.config.get().passwords.rotationDays
    return scanVaultHealth(this.vault, this.now(), rotationDays)
  }

  async setFavorite(id: string, favorite: boolean): Promise<PasswordSaveResult> {
    if (!this.unlocked || !this.vault || !this.pubkey) return { ok: false, error: LOCKED }
    try {
      const provider = this.requireProvider()
      await this.syncEngine.ensureLatest(provider, this.pubkey)
      const current = this.vault ?? emptyVault()
      const entry = findEntry(current, id)
      if (!entry || entry.deleted) return { ok: false, error: 'That login no longer exists' }
      const next = applyEntry(current, { ...entry, favorite, favoriteUpdatedAt: Math.max(this.now(), (entry.favoriteUpdatedAt ?? 0) + 1) })
      return await this.syncEngine.commit(provider, this.pubkey, next)
    } catch (error) {
      this.error = messageOf(error)
      this.sendStatus()
      return { ok: false, error: this.error, status: this.status() }
    }
  }

  context(): PasswordContext {
    const page = this.deps.host.activePage()
    const usable = page != null && page.mode !== 'blank' && page.mode !== 'error'
    const info = usable ? pageOriginFromUrl(page.url) : null
    const status = this.status()
    const originEntries = this.unlocked && this.vault && info && page?.kind !== 'private'
      ? entriesForOrigin(this.vault, info.origin)
      : []
    const matches = originEntries.filter((entry) => !entry.passkey).map(summary)
    const passkeys = originEntries.filter((entry) => entry.passkey).map(summary)
    const form = page ? this.fillController.formFor(page.tabId) : undefined
    const locked = !this.unlocked
    const plaintext = isPlaintextNcc(page)

    let warning: string | null = null
    if (page?.kind === 'private') {
      warning = 'Passwords are unavailable in private tabs.'
    } else if (info?.scheme === 'http') {
      warning = 'Passwords are disabled on insecure pages.'
    } else if (plaintext) {
      warning =
        'This NCC page is served over HTTP. The npub authenticates the locator, not the page content.'
    } else if (page?.kind === 'tor') {
      warning = 'Filling works in Tor tabs, but saving new logins is disabled.'
    }

    return {
      origin: info?.origin ?? null,
      title: page?.title ?? '',
      secure: info ? info.secure && !plaintext : false,
      scheme: info?.scheme ?? null,
      tabKind: page?.kind ?? 'normal',
      locked,
      configured: status.configured,
      status,
      matches,
      passkeys,
      formDetected: form?.hasLoginForm ?? false,
      pendingSave: this.pendingForOrigin(info?.origin ?? null),
      canFill:
        status.configured &&
        !locked &&
        usable &&
        page?.kind !== 'private' &&
        !!info &&
        canUsePasswordOrigin(info) &&
        matches.length > 0,
      canSave:
        status.configured &&
        usable &&
        page?.kind === 'normal' &&
        !!info &&
        canUsePasswordOrigin(info) &&
        info.scheme !== 'http',
      warning
    }
  }

  async unlock(): Promise<PasswordVaultStatus> {
    const provider = this.deps.identity.provider()
    if (!provider) {
      this.error = 'Set up a Nostr identity to use the password manager.'
      this.sendStatus()
      return this.status()
    }

    let pubkey: string
    try {
      pubkey = await provider.getPublicKey()
    } catch (error) {
      this.error = messageOf(error)
      this.sendStatus()
      return this.status()
    }

    if (this.unlocked && this.pubkey === pubkey) {
      this.touch()
      return this.status()
    }

    // Unlocking is how a waiting save offer gets answered, so it must survive this.
    this.lockInternal(false, true)
    this.pubkey = pubkey
    this.syncEngine.load(pubkey)
    this.error = null

    const cached = await this.syncEngine.openCached(provider)
    this.vault = cached?.vault ?? emptyVault()
    if (cached?.failed) {
      this.error = 'The local vault could not be decrypted. Fetching the relay copy.'
    }

    this.unlocked = true
    this.scheduleLock()
    this.sendStatus()

    try {
      await this.syncEngine.sync(provider, true)
      this.error = null
    } catch (error) {
      this.error = messageOf(error)
    }
    this.touch()
    this.sendStatus()
    this.sendContext()
    void this.migrateLegacyVaults(provider, pubkey).catch((error) => {
      console.warn('[passwords] legacy vault migration failed:', messageOf(error))
    })
    void this.backfillIdentitySecrets().catch((error) => {
      console.warn('[passwords] identity secret backfill failed:', messageOf(error))
    })
    try {
      this.backfillAgentRecords()
    } catch (error) {
      console.warn('[passwords] agent record backfill failed:', messageOf(error))
    }
    return this.status()
  }

  /** Narrow vault slot used only for the White Noise encrypted chat recovery pointer. */
  async getWhiteNoiseRecovery(pubkey: string): Promise<{ key: string; manifest: string } | null> {
    const status = this.unlocked && this.pubkey === pubkey ? this.status() : await this.unlock()
    if (!status.unlocked || this.pubkey !== pubkey) throw new Error(status.error || 'Unlock the NCC vault for this account to restore chats.')
    const entry = this.vault?.entries.find((item) => item.origin === `ncc://${pubkey}/white-noise-recovery`)
    if (!entry) return null
    return { key: entry.password, manifest: entry.notes }
  }

  async setWhiteNoiseRecovery(pubkey: string, input: { key: string; manifest: string }): Promise<void> {
    const status = this.unlocked && this.pubkey === pubkey ? this.status() : await this.unlock()
    if (!status.unlocked || this.pubkey !== pubkey) throw new Error(status.error || 'Unlock the NCC vault for this account to back up chats.')
    if (typeof input.key !== 'string' || !/^[A-Za-z0-9+/]{43}=$/.test(input.key) || typeof input.manifest !== 'string' || input.manifest.length > 4096) throw new Error('The White Noise recovery record is invalid or too large.')
    let manifest: unknown
    try { manifest = JSON.parse(input.manifest) } catch { throw new Error('The White Noise recovery manifest is invalid.') }
    const recovery = manifest as { format?: unknown; version?: unknown; pubkey?: unknown; chunks?: unknown }
    if (recovery?.format !== 'ncc-white-noise-recovery' || recovery.version !== 1 || recovery.pubkey !== pubkey || !Array.isArray(recovery.chunks) || recovery.chunks.length < 1 || recovery.chunks.length > 12 || recovery.chunks.some((item) => {
      if (!item || typeof item !== 'object') return true
      const chunk = item as { url?: unknown; hash?: unknown; size?: unknown; iv?: unknown }
      if (typeof chunk.hash !== 'string' || !/^[a-f0-9]{64}$/.test(chunk.hash) || typeof chunk.url !== 'string') return true
      let url: URL
      try { url = new URL(chunk.url) } catch { return true }
      if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || url.pathname !== `/${chunk.hash}` || chunk.url !== url.origin + url.pathname) return true
      return typeof chunk.size !== 'number' || !Number.isSafeInteger(chunk.size) || chunk.size < 16 || chunk.size > 5 * 1024 * 1024 + 16 || typeof chunk.iv !== 'string' || !/^[A-Za-z0-9+/]{16}$/.test(chunk.iv)
    })) throw new Error('The White Noise recovery manifest is invalid.')
    const provider = this.requireProvider()
    const origin = `ncc://${pubkey}/white-noise-recovery`
    const existing = this.vault?.entries.find((item) => item.origin === origin)
    const entry: PasswordEntry = {
      id: existing?.id ?? `white-noise-${pubkey.slice(0, 32)}`,
      origin,
      title: 'White Noise chat recovery',
      username: pubkey,
      password: input.key,
      notes: input.manifest,
      totp: '',
      createdAt: existing?.createdAt ?? this.now(),
      updatedAt: this.now()
    }
    await this.syncEngine.ensureLatest(provider, pubkey)
    const result = await this.syncEngine.commit(provider, pubkey, applyEntry(this.vault ?? emptyVault(), entry))
    if (!result.ok) throw new Error(result.error || 'Could not save the White Noise recovery record to your vault.')
    this.touch()
  }

  /**
   * Recreates any agent whose `agent:` vault entry synced in from another device but
   * has no local record here — e.g. a fresh install, or recovery after reinstalling.
   * Entries already known locally (by id) are left alone.
   */
  private backfillAgentRecords(): void {
    const agents = this.deps.automationAgents
    if (!agents || !this.unlocked || !this.vault) return
    for (const entry of this.vault.entries) {
      if (entry.deleted || !entry.origin.startsWith('agent:')) continue
      const id = entry.origin.slice('agent:'.length)
      if (agents.has(id)) continue
      const name = entry.title.startsWith('Agent: ') ? entry.title.slice('Agent: '.length) : entry.title
      agents.restore(id, name, entry.username, entry.password)
    }
  }

  lock(): PasswordVaultStatus {
    this.lockInternal(true)
    return this.status()
  }

  onIdentityChanged(): void {
    this.lockInternal(true)
    this.error = null
    this.syncEngine.resetRelays()
    this.sendStatus()
    this.sendContext()
  }

  dispose(): void {
    this.lockInternal(false)
    for (const timer of this.saveTimers.values()) clearTimeout(timer)
    this.saveTimers.clear()
    this.fillController.dispose()
  }

  list(): PasswordSummary[] {
    if (!this.unlocked || !this.vault) return []
    this.touch()
    return summarizeVault(this.vault).filter((entry) => !entry.origin.endsWith('/white-noise-recovery'))
  }

  hasWebauthnCredentials(): boolean {
    return hasWebauthnCredentials(this.webauthnContext)
  }

  hasWebauthnCredentialsForPage(page: PasswordPage | null, origin: string): boolean {
    return hasWebauthnCredentialsForPage(this.webauthnContext, page, origin)
  }

  isWebauthnAuthenticatorAvailable(): boolean {
    return isWebauthnAuthenticatorAvailable(this.webauthnContext)
  }

  hasWebauthnCandidates(
    page: PasswordPage | null,
    origin: string,
    options: PasskeyRequestOptions
  ): boolean {
    return hasWebauthnCandidates(this.webauthnContext, page, origin, options)
  }

  entry(id: string): PasswordEntry | null {
    if (!this.unlocked || !this.vault) throw new Error(LOCKED)
    this.touch()
    return findEntry(this.vault, id)
  }

  canHandleWebauthn(
    page: PasswordPage | null,
    origin: string,
    operation: 'create' | 'get',
    input: PasskeyCreationOptions | PasskeyRequestOptions
  ): boolean {
    return canHandleWebauthn(this.webauthnContext, page, origin, operation, input)
  }

  webauthnCreate(
    page: PasswordPage | null,
    origin: string,
    options: PasskeyCreationOptions,
    approve: (site: string, accounts: string[], action: string) => Promise<number | null>
  ): Promise<{ handled: boolean; response?: Record<string, string>; error?: string }> {
    return webauthnCreate(this.webauthnContext, page, origin, options, approve)
  }

  webauthnGet(
    page: PasswordPage | null,
    origin: string,
    options: PasskeyRequestOptions,
    approve: (site: string, accounts: string[], action: string) => Promise<number | null>,
    selectedCredentialId?: string
  ): Promise<{ handled: boolean; response?: Record<string, string>; error?: string }> {
    return webauthnGet(
      this.webauthnContext,
      page,
      origin,
      options,
      approve,
      selectedCredentialId
    )
  }

  reveal(id: string): string {
    if (!this.unlocked || !this.vault) throw new Error(LOCKED)
    const entry = findEntry(this.vault, id)
    if (!entry || entry.deleted) throw new Error('That login no longer exists')
    this.touch()
    return entry.password
  }

  totp(id: string): PasswordTotpCode {
    if (!this.unlocked || !this.vault) throw new Error(LOCKED)
    const entry = findEntry(this.vault, id)
    if (!entry || entry.deleted) throw new Error('That login no longer exists')
    if (!entry.totp) throw new Error('This login has no 2FA secret')
    this.touch()
    return totpFor(entry.totp, this.now())
  }

  copy(id: string, field: 'username' | 'password' | 'totp'): PasswordCopyResult {
    if (!this.unlocked || !this.vault) throw new Error(LOCKED)
    const entry = findEntry(this.vault, id)
    if (!entry || entry.deleted) throw new Error('That login no longer exists')
    if (field === 'totp' && !entry.totp) throw new Error('This login has no 2FA secret')
    const value =
      field === 'username'
        ? entry.username
        : field === 'totp'
          ? totpFor(entry.totp, this.now()).code
          : entry.password
    if (!value) throw new Error(`This login has no ${field}`)
    this.deps.clipboard.writeText(value)
    this.touch()
    let clearsAt: number | undefined
    if (field !== 'username') {
      clearsAt = this.now() + 30_000
      const timer = setTimeout(() => {
        void this.deps.clipboard
          .readText()
          .then((current) => {
            if (current === value) this.deps.clipboard.clear()
          })
          .catch(() => undefined)
      }, 30_000)
      timer.unref?.()
    }
    return { ok: true, ...(clearsAt ? { clearsAt } : {}) }
  }

  generate(options: PasswordGeneratorOptions): string {
    this.touch()
    return generatePassword(options)
  }

  async saveEntry(input: PasswordDraft): Promise<PasswordSaveResult> {
    if (!this.unlocked || !this.vault || !this.pubkey) return { ok: false, error: LOCKED }
    try {
      const provider = this.requireProvider()
      const entry = this.normalizeDraft(input)
      await this.syncEngine.ensureLatest(provider, this.pubkey)
      const current = this.vault ?? emptyVault()
      const next = applyEntry(current, entry)
      const result = await this.syncEngine.commit(provider, this.pubkey, next)
      this.touch()
      return result
    } catch (error) {
      this.error = messageOf(error)
      this.sendStatus()
      return { ok: false, error: this.error, status: this.status() }
    }
  }

  /**
   * Stores an agent's Nostr identity in the vault, under a synthetic `agent:` origin that
   * never matches a real page (so it is invisible to autofill/form-save). Used by Agent
   * control to give the user one durable, revealable copy of each agent's nsec. The vault
   * entry's id is the agent's own id, so calling this again for the same agent (after
   * regenerating its identity) replaces the entry in place.
   */
  async saveAgentSecret(id: string, name: string, identityKey: string, credential: string): Promise<PasswordSaveResult> {
    if (!this.unlocked || !this.vault || !this.pubkey) return { ok: false, error: LOCKED }
    try {
      const provider = this.requireProvider()
      const now = this.now()
      const entry: PasswordEntry = {
        id,
        origin: `agent:${id}`,
        title: `Agent: ${name}`,
        notes: 'Nostr Navigator agent credential',
        totp: '',
        createdAt: findEntry(this.vault, id)?.createdAt ?? now,
        updatedAt: now,
        username: identityKey,
        password: credential
      }
      await this.syncEngine.ensureLatest(provider, this.pubkey)
      const current = this.vault ?? emptyVault()
      const next = applyEntry(current, entry)
      return await this.syncEngine.commit(provider, this.pubkey, next)
    } catch (error) {
      this.error = messageOf(error)
      this.sendStatus()
      return { ok: false, error: this.error, status: this.status() }
    }
  }

  /** Save a newly generated local Nostr key as a vault item. */
  async saveIdentitySecret(nsec: string, npub: string): Promise<PasswordSaveResult> {
    if (!this.unlocked) {
      const status = await this.unlock()
      if (!status.unlocked) return { ok: false, error: status.error ?? LOCKED, status }
    }
    return this.saveEntry({
      origin: `ncc://${npub}/identity`,
      title: 'Nostr identity',
      username: npub,
      password: nsec,
      notes: 'Generated in Nostr Navigator. Keep this secret private.',
      totp: ''
    })
  }

  /**
   * Give every locally-held identity a "Nostr identity" vault entry, even one whose
   * nsec was never saved this way: saveIdentitySecret only ever runs once, right when
   * a key is generated or imported (see ipc-chrome.ts), so an identity that predates
   * that code — or was imported before import also started calling it — otherwise has
   * no recovery copy at all.
   */
  private async backfillIdentitySecrets(): Promise<void> {
    const pubkey = this.pubkey
    if (!pubkey || !this.unlocked || !this.vault || this.backfillingSecrets.has(pubkey)) return
    const secrets = this.deps.localIdentitySecrets?.() ?? []
    if (!secrets.length) return

    this.backfillingSecrets.add(pubkey)
    try {
      // Includes tombstoned entries deliberately: a "Nostr identity" entry the person
      // chose to delete should not keep reappearing on every unlock.
      const existing = new Set(
        this.vault.entries
          .filter((entry) => entry.origin.startsWith('ncc://') && entry.origin.endsWith('/identity'))
          .map((entry) => entry.username)
      )
      for (const { npub, nsec } of secrets) {
        if (!this.unlocked || this.pubkey !== pubkey) return
        if (existing.has(npub)) continue
        const saved = await this.saveIdentitySecret(nsec, npub)
        if (saved.ok) existing.add(npub)
        else console.warn(`[passwords] could not backfill identity entry for ${npub}:`, saved.error)
      }
    } finally {
      this.backfillingSecrets.delete(pubkey)
    }
  }

  async removeEntry(id: string): Promise<PasswordSaveResult> {
    if (!this.unlocked || !this.vault || !this.pubkey) return { ok: false, error: LOCKED }
    try {
      const entry = findEntry(this.vault, id)
      if (!entry || entry.deleted) return { ok: false, error: 'That login no longer exists' }
      const provider = this.requireProvider()
      await this.syncEngine.ensureLatest(provider, this.pubkey)
      const current = this.vault ?? emptyVault()
      const next = applyEntry(
        current,
        toTombstone({ ...entry, updatedAt: Math.max(this.now(), entry.updatedAt + 1) })
      )
      return await this.syncEngine.commit(provider, this.pubkey, next)
    } catch (error) {
      this.error = messageOf(error)
      this.sendStatus()
      return { ok: false, error: this.error, status: this.status() }
    }
  }

  /** Background sync when the window regains focus, throttled to once per 30s. */
  async onWindowFocus(): Promise<void> {
    const sync = this.syncEngine.state()
    if (!this.unlocked || sync.syncing) return
    if (sync.lastSyncedAt && this.now() - sync.lastSyncedAt < 30_000) return
    await this.syncNow()
  }

  async syncNow(): Promise<PasswordVaultStatus> {
    if (!this.unlocked) return this.status()
    try {
      await this.syncEngine.sync(this.requireProvider(), true)
      this.error = null
      this.touch()
    } catch (error) {
      this.error = messageOf(error)
    }
    this.sendStatus()
    this.sendContext()
    return this.status()
  }

  async fill(id: string): Promise<PasswordFillResult> {
    return this.fillController.fill(id)
  }

  handleFillResult(payload: unknown): void {
    this.fillController.handleResult(payload)
  }

  handleFormState(webContentsId: number, payload: unknown): void {
    this.fillController.handleFormState(webContentsId, payload)
  }

  /** The account typed on a sign-in step that has no password yet. */
  handleUsername(webContentsId: number, payload: unknown): void {
    const tabId = this.deps.host.tabIdForContents(webContentsId)
    const page = tabId ? this.deps.host.pageForTab(tabId) : null
    if (!page || page.kind !== 'normal') return
    const info = pageOriginFromUrl(page.url)
    if (!info || !canUsePasswordOrigin(info)) return
    const raw = payload && typeof payload === 'object' ? (payload as { username?: unknown }).username : null
    const username = typeof raw === 'string' ? raw.trim().slice(0, 320) : ''
    if (username) this.usernameHints.set(info.origin, { username, expires: this.now() + USERNAME_TTL })
  }

  /** Show saved logins beside the field the person is in. */
  handleFieldFocus(webContentsId: number): void {
    const target = this.suggestionTarget(webContentsId)
    if (!target || !this.status().configured) return
    const items =
      this.unlocked && this.vault
        ? entriesForOrigin(this.vault, target.origin)
            .filter((entry) => !entry.passkey && entry.password)
            .slice(0, 6)
            .map((entry) => ({ id: entry.id, label: entry.username || entry.title, detail: entry.title }))
        : []
    if (this.unlocked && items.length === 0) return
    const suggestions: PasswordSuggestions = { locked: !this.unlocked, items }
    this.deps.host.sendToContent(target.tabId, 'passwords:suggestions', suggestions)
  }

  async unlockFromSuggestion(webContentsId: number): Promise<void> {
    if (!this.suggestionTarget(webContentsId)) return
    const status = await this.unlock()
    if (status.unlocked) this.handleFieldFocus(webContentsId)
  }

  async fillFromSuggestion(webContentsId: number, id: string): Promise<void> {
    if (!this.suggestionTarget(webContentsId)) return
    const result = await this.fill(id)
    if (!result.ok) this.sendToast({ tone: 'error', message: result.error ?? 'Could not fill' })
    else if (result.usernameOnly) this.sendToast({ tone: 'ok', message: FILL_FIRST_STEP })
  }

  /** Only the tab in front may ask, and only where filling is allowed. */
  private suggestionTarget(webContentsId: number): { tabId: string; origin: string } | null {
    const tabId = this.deps.host.tabIdForContents(webContentsId)
    const page = this.deps.host.activePage()
    if (!tabId || !page || page.tabId !== tabId || page.kind === 'private') return null
    const info = pageOriginFromUrl(page.url)
    return info && canUsePasswordOrigin(info) ? { tabId, origin: info.origin } : null
  }

  handleCapture(webContentsId: number, payload: unknown): void {
    const tabId = this.deps.host.tabIdForContents(webContentsId)
    if (!tabId) return
    const page = this.deps.host.pageForTab(tabId)
    if (!page || page.mode === 'blank' || page.mode === 'error') return
    if (page.kind !== 'normal') return

    const info = pageOriginFromUrl(page.url)
    if (!info || !canUsePasswordOrigin(info) || info.scheme === 'http') return
    const config = this.deps.config.get().passwords
    if (!config.offerSave || config.neverSave.includes(info.origin)) return
    if (!this.deps.identity.provider()) return

    const value = payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : {}
    const typed = typeof value.username === 'string' ? value.username.trim().slice(0, 320) : ''
    const username = typed || this.accountFor(info.origin)
    const password = typeof value.password === 'string' ? value.password.slice(0, 4096) : ''
    if (!password) return
    const title =
      (typeof value.title === 'string' ? value.title.trim().slice(0, 200) : '') || info.origin

    const duplicate = [...this.pendingSaves.values()].some(
      (pending) =>
        pending.request.origin === info.origin &&
        pending.request.username === username &&
        pending.password === password &&
        pending.expires > this.now()
    )
    if (duplicate) return

    const existing =
      this.unlocked && this.vault ? findEntryFor(this.vault, info.origin, username) : null
    if (existing && existing.password === password) return

    const id = randomUUID()
    const request: PasswordSaveRequest = {
      id,
      origin: info.origin,
      title,
      username,
      mode: existing ? 'update' : 'create',
      ...(existing ? { existingId: existing.id } : {}),
      secure: info.secure && !isPlaintextNcc(page),
      tabKind: page.kind,
      locked: !this.unlocked
    }
    this.pendingSaves.set(id, {
      request,
      password,
      tabId,
      expires: this.now() + SAVE_TTL
    })
    this.expireSave(id)
    this.deps.host.sendToChrome('ncc:password-save-request', request)
    this.sendContext()
  }

  async respondToSave(
    id: string,
    action: 'save' | 'never' | 'dismiss'
  ): Promise<PasswordSaveResult> {
    const pending = this.pendingSaves.get(id)
    if (!pending) return { ok: false, error: 'That save request expired' }
    if (pending.saving) return { ok: false, error: 'This login is already being saved' }

    if (action === 'dismiss') {
      this.clearSave(id)
      this.sendContext()
      return { ok: true, status: this.status() }
    }
    if (action === 'never') {
      this.deps.config.addNeverSave(pending.request.origin)
      this.clearSave(id)
      this.sendStatus()
      this.sendContext()
      return { ok: true, status: this.status() }
    }

    // Kept until it succeeds, so a failed save can be tried again.
    pending.saving = true
    const timer = this.saveTimers.get(id)
    if (timer) clearTimeout(timer)
    let saved = false
    try {
      const result = await this.saveOffer(pending)
      saved = result.ok
      return result
    } finally {
      pending.saving = false
      if (saved) this.clearSave(id)
      else if (this.pendingSaves.has(id)) {
        pending.expires = this.now() + SAVE_TTL
        this.expireSave(id)
      }
      this.sendContext()
    }
  }

  private async saveOffer(pending: PendingSave): Promise<PasswordSaveResult> {
    if (!this.unlocked) {
      const status = await this.unlock()
      if (!status.unlocked) return { ok: false, error: status.error ?? 'Could not unlock the vault' }
    }
    if (!this.vault) return { ok: false, error: VAULT_ERROR }

    const existing = findEntryFor(this.vault, pending.request.origin, pending.request.username)
    // A prompt raised while locked cannot know the login is already saved.
    if (existing && existing.password === pending.password) return { ok: true, status: this.status() }
    const result = await this.saveEntry({
      ...(existing ? { id: existing.id } : {}),
      origin: pending.request.origin,
      title: existing?.title || pending.request.title,
      username: pending.request.username,
      password: pending.password,
      notes: existing?.notes ?? '',
      totp: existing?.totp ?? ''
    })
    if (result.ok) {
      this.sendToast({
        tone: result.pending ? 'warn' : 'ok',
        message: result.pending
          ? 'Login saved locally; relay sync will retry.'
          : existing
            ? 'Password updated.'
            : 'Login saved.'
      })
    }
    return result
  }

  /** The account for a password sent without one: a first step, or a password change. */
  private accountFor(origin: string): string {
    const hint = this.usernameHints.get(origin)
    if (hint && hint.expires > this.now()) return hint.username
    if (!this.unlocked || !this.vault) return ''
    const saved = entriesForOrigin(this.vault, origin).filter((entry) => !entry.passkey)
    return saved.length === 1 ? saved[0].username : ''
  }

  private expireSave(id: string): void {
    const timer = setTimeout(() => this.clearSave(id), SAVE_TTL)
    timer.unref?.()
    this.saveTimers.set(id, timer)
  }

  async setConfig(input: Partial<PasswordConfig>): Promise<PasswordVaultStatus> {
    if (typeof input.vaultRelay === 'string' && input.vaultRelay.trim()) {
      if (!/^wss?:\/\//i.test(input.vaultRelay.trim())) {
        this.error = 'The vault relay must start with ws:// or wss://'
        this.sendStatus()
        return this.status()
      }
    }
    this.deps.config.setPasswordConfig(input)
    this.error = null
    if (this.unlocked) this.scheduleLock()
    if (input.vaultRelay !== undefined || input.useNip65 !== undefined) {
      this.syncEngine.resetRelays()
    }
    this.sendStatus()
    this.sendContext()
    return this.status()
  }

  /** Called by the identity settings when the user removes a never-save origin. */
  removeNeverSave(origin: string): void {
    this.deps.config.removeNeverSave(origin)
    this.sendStatus()
    this.sendContext()
  }

  importOpen(): Promise<PasswordImportPreview> {
    return this.transfer.importOpen()
  }

  importCommit(id: string, mode: 'merge' | 'skip' | 'add'): Promise<PasswordSaveResult> {
    return this.transfer.importCommit(id, mode)
  }

  export(format: 'encrypted' | 'csv'): Promise<PasswordExportResult> {
    return this.transfer.export(format)
  }

  /** Clear any pending chrome save request when the chrome renderer reloads. */
  clearOverlays(): void {
    for (const id of [...this.pendingSaves.keys()]) this.clearSave(id)
    this.sendContext()
  }

  private requireProvider(): ProviderLike {
    const provider = this.deps.identity.provider()
    if (!provider) throw new Error('Set up a Nostr identity to use the password manager.')
    return provider
  }

  private async migrateLegacyVaults(provider: ProviderLike, defaultPubkey: string): Promise<void> {
    const sources = this.deps.migrationSources?.() ?? []
    if (!sources.length || !this.unlocked || !this.vault || this.migratingVaults.has(defaultPubkey)) return

    this.migratingVaults.add(defaultPubkey)
    try {
      const migrated = new Set(this.deps.cache.migratedSources(defaultPubkey))
      let incomplete = false
      for (const source of sources) {
        if (source.pubkey === defaultPubkey || migrated.has(source.pubkey)) continue
        const reader = new PasswordSync({
          isUnlocked: () => true,
          vault: () => null,
          setVault: () => undefined,
          pubkey: () => source.pubkey,
          setError: () => undefined,
          now: () => this.now(),
          config: this.deps.config,
          relays: this.deps.relays,
          cache: this.deps.cache,
          status: () => this.status(),
          sendStatus: () => undefined,
          sendContext: () => undefined
        })

        try {
          const result = await reader.readVault(source.provider, source.pubkey)
          if (!this.unlocked || this.pubkey !== defaultPubkey) return
          if (result.vault?.entries.length) {
            const merged = mergeVaults(this.vault, result.vault)
            if (merged.changed) {
              const committed = await this.syncEngine.commit(provider, defaultPubkey, merged.vault)
              if (!committed.ok) throw new Error(committed.error ?? 'Could not save the migrated vault')
            }
          }
          if (result.complete) {
            this.deps.cache.markSourceMigrated(defaultPubkey, source.pubkey)
            migrated.add(source.pubkey)
          } else {
            incomplete = true
          }
        } catch (error) {
          incomplete = true
          console.warn(`[passwords] legacy vault migration deferred for ${source.pubkey}:`, messageOf(error))
        }
      }

      if (incomplete && this.unlocked && this.pubkey === defaultPubkey) {
        this.error = 'Some older identity vaults could not be checked yet. They will be retried on a later unlock.'
        this.sendStatus()
      }
    } finally {
      this.migratingVaults.delete(defaultPubkey)
    }
  }

  relaysFor(pubkey: string): Promise<string[]> {
    return this.syncEngine.relaysFor(pubkey)
  }

  private normalizeDraft(input: PasswordDraft): PasswordEntry {
    const now = this.now()
    const parsed = pageOriginFromUrl(
      input.origin.includes('://') ? input.origin : `https://${input.origin}`
    )
    if (!parsed || !canUsePasswordOrigin(parsed) || parsed.scheme === 'http') {
      throw new Error('Enter an https:// or ncc:// address')
    }
    const existing = input.id && this.vault ? findEntry(this.vault, input.id) : null
    const id = existing?.id ?? randomBytes(8).toString('hex')
    const password = typeof input.password === 'string' ? input.password.slice(0, 4096) : ''
    return {
      id,
      origin: parsed.origin,
      title: (input.title || parsed.origin).trim().slice(0, 200),
      username: (input.username ?? '').trim().slice(0, 320),
      password,
      notes: (input.notes ?? '').trim().slice(0, 4096),
      totp: normalizeTotpInput(input.totp),
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      ...(existing?.favorite ? { favorite: true } : {}),
      ...(existing?.favoriteUpdatedAt ? { favoriteUpdatedAt: existing.favoriteUpdatedAt } : {})
    }
  }

  private pendingForOrigin(origin: string | null): boolean {
    if (!origin) return false
    return [...this.pendingSaves.values()].some(
      (pending) => pending.request.origin === origin && pending.expires > this.now()
    )
  }

  private clearSave(id: string): void {
    this.pendingSaves.delete(id)
    const timer = this.saveTimers.get(id)
    if (timer) clearTimeout(timer)
    this.saveTimers.delete(id)
  }

  private lockInternal(notify: boolean, keepOffers = false): void {
    this.unlocked = false
    this.pubkey = null
    this.vault = null
    if (!keepOffers) {
      this.pendingSaves.clear()
      this.usernameHints.clear()
      for (const timer of this.saveTimers.values()) clearTimeout(timer)
      this.saveTimers.clear()
    }
    this.fillController.clear()
    if (this.lockTimer) clearTimeout(this.lockTimer)
    this.lockTimer = null
    this.deps.onLock?.()
    if (notify) {
      this.sendStatus()
      this.sendContext()
    }
  }

  private scheduleLock(): void {
    if (this.lockTimer) clearTimeout(this.lockTimer)
    this.lockTimer = null
    const minutes = this.deps.config.get().passwords.autoLockMinutes
    if (!this.unlocked || minutes <= 0) return
    this.lockTimer = setTimeout(() => this.lock(), minutes * 60_000)
    this.lockTimer.unref?.()
  }

  private touch(): void {
    if (this.unlocked) this.scheduleLock()
  }

  private sendStatus(): void {
    this.deps.host.sendToChrome('ncc:password-status', this.status())
  }

  private sendContext(): void {
    this.deps.host.sendToChrome('ncc:password-context', this.context())
  }

  private sendToast(toast: PasswordToast): void {
    this.deps.host.sendToChrome('ncc:password-toast', toast)
  }
}
