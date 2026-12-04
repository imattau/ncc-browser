/**
 * Types for the NCC extension surface. This is a deliberate subset of the Chrome
 * extension APIs plus the NCC-native `ncc.*` object.
 */

export interface NccManifest {
  manifest_version: 3
  name: string
  version: string
  description?: string
  author?: string
  permissions?: Array<
    | 'storage'
    | 'notifications'
    | 'contextMenus'
    | 'tabs'
    | 'scripting'
    | 'clipboardWrite'
    | 'nostr:pubkey'
    | 'nostr:profile'
    | 'nostr:sign'
    | 'nostr:nip04'
    | 'nostr:nip44'
    | 'blossom:group-image'
    | 'blossom:media'
    | 'blossom:backup'
    | 'vault:white-noise-recovery'
    | 'contacts:read'
    | 'marmot:runtime'
    | (string & {})
  >
  host_permissions?: string[]
  content_security_policy?: {
    extension_pages?: string
    sandbox?: string
  }
  background?: { service_worker: string; type?: 'module' | 'classic' }
  content_scripts?: Array<{
    matches: string[]
    js?: string[]
    css?: string[]
    run_at?: 'document_start' | 'document_end' | 'document_idle'
    all_frames?: boolean
  }>
  action?: {
    default_title?: string
    default_popup?: string
    default_icon?: string | Record<string, string>
  }
  options_ui?: { page: string; open_in_tab?: boolean }
  options_page?: string
  icons?: Record<string, string>
  web_accessible_resources?: Array<string | { resources: string[]; matches: string[] }>
  ncc?: { min_version?: string; side_panel?: string }
}

export function defineManifest<T extends NccManifest>(manifest: T): T

export interface StorageArea {
  get(keys?: string | string[] | Record<string, unknown> | null): Promise<Record<string, unknown>>
  get(
    keys: string | string[] | Record<string, unknown> | null,
    callback: (items: Record<string, unknown>) => void
  ): void
  set(items: Record<string, unknown>): Promise<void>
  set(items: Record<string, unknown>, callback: () => void): void
  remove(keys: string | string[]): Promise<void>
  remove(keys: string | string[], callback: () => void): void
  clear(): Promise<void>
  clear(callback: () => void): void
}

export interface StorageChange {
  oldValue?: unknown
  newValue?: unknown
}

export interface RuntimeMessageSender {
  id: string
  url: string
  tab?: Tab
}

export interface Tab {
  id: number
  index: number
  windowId: number
  active: boolean
  incognito: boolean
  url: string
  title: string
  status: 'complete'
}

export interface ChromeApi {
  runtime: {
    id: string
    lastError: { message: string } | null
    getURL(path: string): string
    getManifest(): NccManifest
    getPlatformInfo(): Promise<{ os: string; arch: string; nacl_arch: string }>
    sendMessage(message: unknown): Promise<unknown>
    sendMessage(message: unknown, callback: (response: unknown) => void): void
    onMessage: {
      addListener(
        listener: (
          message: unknown,
          sender: RuntimeMessageSender,
          sendResponse: (response?: unknown) => void
        ) => boolean | void | Promise<unknown>
      ): void
      removeListener(listener: (...args: never[]) => unknown): void
    }
    onInstalled: { addListener(listener: (details: { reason: string }) => void): void }
    onStartup: { addListener(listener: () => void): void }
  }
  storage: {
    local: StorageArea
    sync: StorageArea
    session: StorageArea
    onChanged: {
      addListener(
        listener: (changes: Record<string, StorageChange>, areaName: string) => void
      ): void
    }
  }
  tabs: {
    query(query: {
      active?: boolean
      url?: string | string[]
      currentWindow?: boolean
    }): Promise<Tab[]>
    query(
      query: { active?: boolean; url?: string | string[]; currentWindow?: boolean },
      callback: (tabs: Tab[]) => void
    ): void
    get(tabId: number): Promise<Tab | null>
    create(props: { url?: string; active?: boolean }): Promise<Tab | null>
    update(tabId: number, props: { url?: string; active?: boolean }): Promise<Tab>
    remove(tabId: number): Promise<void>
    sendMessage(tabId: number, message: unknown): Promise<unknown>
    sendMessage(tabId: number, message: unknown, callback: (response: unknown) => void): void
    reload(tabId: number): Promise<void>
  }
  scripting: {
    executeScript(injection: {
      target: { tabId: number }
      files: string[]
    }): Promise<Array<{ frameId: number; result: unknown }>>
  }
  action: {
    setBadgeText(details: { text: string }): Promise<void>
    onClicked: { addListener(listener: (tab: Tab) => void): void }
  }
  contextMenus: {
    create(props: {
      id?: string | number
      title?: string
      contexts?: string[]
      documentUrlPatterns?: string[]
      type?: 'normal' | 'separator'
    }): Promise<string | number>
    remove(id: string | number): Promise<void>
    removeAll(): Promise<void>
    onClicked: {
      addListener(listener: (info: { menuItemId: string | number; pageUrl: string }) => void): void
    }
  }
  notifications: {
    create(id: string, options: { title: string; message: string; silent?: boolean }): Promise<string>
    create(options: { title: string; message: string; silent?: boolean }): Promise<string>
  }
  i18n: {
    getMessage(key: string, substitutions?: string | string[]): string
  }
  extension: {
    getURL(path: string): string
    getBackgroundPage(): null
  }
}

export interface NostrEvent {
  id: string
  pubkey: string
  created_at: number
  kind: number
  tags: string[][]
  content: string
  sig: string
}

export interface NostrRelayReport {
  events: NostrEvent[]
  answered: number
  asked: number
  unanswered: string[]
  failures?: Array<{
    url: string
    reason: 'timeout' | 'pin_mismatch' | 'expired_certificate' | 'unreadable_certificate' | 'connection_refused' | 'connection_reset' | 'connection_timeout' | 'network_unreachable' | 'dns_lookup_failed' | 'tls_handshake_failed' | 'relay_rejected' | 'connection_failed' | 'closed'
  }>
}

export interface EventTemplate {
  kind: number
  created_at?: number
  tags?: string[][]
  content?: string
}

export interface NccContactProfile {
  pubkey: string
  name?: string
  displayName?: string
  picture?: string
  nip05?: string
}

export interface NccContactsState {
  owner: string | null
  list: { owner: string; contacts: NccContactProfile[]; contactsFetchedAt: number; profilesFetchedAt: number; stale: boolean; eventCreatedAt?: number } | null
  refreshing: boolean
  error?: string
}

export interface NccApi {
  version: number
  nostr: {
    getPublicKey(): Promise<string>
    signEvent(event: EventTemplate): Promise<NostrEvent>
    getRelays(): Promise<Record<string, { read: boolean; write: boolean }>>
    requestEvents(relays: string[], filters: Array<Record<string, unknown>>): Promise<NostrEvent[]>
    requestEventsReport(relays: string[], filter: Record<string, unknown>): Promise<NostrRelayReport>
    publishEvent(relays: string[], event: NostrEvent): Promise<Record<string, { from: string; ok: boolean; message?: string }>>
    nip04: {
      encrypt(peer: string, plaintext: string): Promise<string>
      decrypt(peer: string, ciphertext: string): Promise<string>
    }
    nip44: {
      encrypt(peer: string, plaintext: string): Promise<string>
      decrypt(peer: string, ciphertext: string): Promise<string>
    }
  }
  contacts: {
    state(): Promise<NccContactsState>
    refresh(): Promise<NccContactsState>
  }
  marmot: {
    listAccounts(): Promise<Array<Record<string, unknown>>>
    configureRelays(relays: string[]): Promise<{ applied: true; relays: string[] }>
    attachExternalSigner(publicKey: string): Promise<string>
    linkedDevices(accountRef: string): Promise<{ available: boolean; devices: Array<{ slot_id_hex: string; is_this_device: boolean; label: string; client: string; platform: string; linked_at: number; linked_by_slot_id_hex: string | null; status: string; add_to_all_chats: boolean; bring_history: boolean; keep_while_inactive: boolean; last_active_at: number | null; inactive: boolean; removal_pending: boolean }>; error?: string }>
    deviceLinkSnapshot(accountRef: string): Promise<{ new_device: { state: string; reason?: string; code?: Array<{ emoji: string; description: string }> } | null; prompts: Array<{ prompt_id: string; slot_id_hex: string | null; requested_at: number; status: { state: string; reason?: string; code?: Array<{ emoji: string; description: string }>; missing?: string[]; retry_at?: number } }>; moves: Array<Record<string, unknown>>; device_group_stalled: boolean; chat_progress: Array<{ slot_id_hex: string; on_new_device: boolean; total: number; remaining: number; closed: number }> }>
    startDeviceLink(accountRef: string): Promise<unknown>
    confirmDeviceLinkMatch(accountRef: string): Promise<unknown>
    cancelDeviceLink(accountRef: string): Promise<unknown>
    linkDevice(accountRef: string, promptId: string, label: string, addToAllChats?: boolean, bringHistory?: boolean): Promise<unknown>
    declineDeviceLink(accountRef: string, promptId: string): Promise<unknown>
    renameLinkedDevice(accountRef: string, slotIdHex: string, label: string): Promise<{ ok: true }>
    updateLinkedDeviceSettings(accountRef: string, slotIdHex: string, settings: { addToAllChats?: boolean; bringHistory?: boolean; keepWhileInactive?: boolean }): Promise<{ ok: true }>
    removeLinkedDevice(accountRef: string, slotIdHex: string): Promise<{ ok: true }>
    uploadMedia(accountRef: string, groupIdHex: string, attachments: Array<{ file_name: string; media_type: string; plaintext_base64: string; dim?: string; thumbhash?: string }>, caption?: string | null, tags?: string[][]): Promise<{ attachments: Array<{ reference: Record<string, unknown>; encrypted_size_bytes: number }>; sent: { published: number; message_ids: string[]; accept_disposition: string; maintenance_disposition: string } | null }>
    downloadMedia(accountRef: string, groupIdHex: string, tag: string[], sourceEpoch: number): Promise<{ plaintext_base64: string; file_name: string; media_type: string; size_bytes: number }>
    createGroup(accountRef: string, name: string, description?: string, disappearingMessageSecs?: number): Promise<{ group_id_hex: string | null; member_outcomes: unknown[] }>
    startDirectConversation(accountRef: string, peerAccountId: string): Promise<{ group_id_hex: string }>
    publishKeyPackage(accountRef: string): Promise<{ key_package_bytes: number }>
    createPoll(accountRef: string, groupIdHex: string, question: string, options: string[], pollType: 'singlechoice' | 'multiplechoice'): Promise<{ published: number; message_ids: string[]; accept_disposition: string; maintenance_disposition: string }>
    castPollVote(accountRef: string, groupIdHex: string, pollEventId: string, optionIds: string[]): Promise<{ published: number; message_ids: string[]; accept_disposition: string; maintenance_disposition: string }>
    deleteMessage(accountRef: string, groupIdHex: string, targetMessageId: string): Promise<{ published: number; message_ids: string[]; accept_disposition: string; maintenance_disposition: string }>
    discardFailedSend(accountRef: string, groupIdHex: string, messageIdHex: string): Promise<{ outcome: 'discarded' | 'still_sending' | 'not_failed_send'; media_ciphertext_sha256: string[]; erasure_pending: boolean }>
    reactToMessage(accountRef: string, groupIdHex: string, targetMessageId: string, emoji: string): Promise<{ published: number; message_ids: string[]; accept_disposition: string; maintenance_disposition: string }>
    unreactFromMessage(accountRef: string, groupIdHex: string, targetMessageId: string, emoji: string): Promise<{ published: number; message_ids: string[]; accept_disposition: string; maintenance_disposition: string }>
    pollVotes(accountRef: string, groupIdHex: string, pollEventId: string, after?: { voted_at: number; voter: string } | null, limit?: number): Promise<{ votes: Array<{ voter: string; option_ids: string[]; voted_at: number }>; has_more_after: boolean }>
    updateGroupImage(accountRef: string, groupIdHex: string, plaintextBase64: string, mediaType: string): Promise<{ published: number; message_ids: string[]; accept_disposition: string; maintenance_disposition: string }>
    downloadGroupImage(accountRef: string, groupIdHex: string): Promise<{ plaintext_base64: string }>
    accountOverview(accountRef: string): Promise<{ available: boolean; chat_count: number; group_ids: string[]; devices: Array<{ slot_id_hex: string; is_this_device: boolean; label: string; client: string; platform: string; linked_at: number; linked_by_slot_id_hex: string | null; status: string; add_to_all_chats: boolean; bring_history: boolean; keep_while_inactive: boolean; last_active_at: number | null; inactive: boolean; removal_pending: boolean }> }>
    waitForUpdate(): Promise<{ updated: boolean }>
    timelineMessages(accountRef: string, groupIdHex: string, page?: { limit?: number; before?: number; before_message_id?: string }): Promise<{ messages: Array<{ message_id_hex: string; sender: string; plaintext: string; kind: number; tags: string[][]; timeline_at: number; source_epoch: number | null; retention_expires_at: number | null; deleted: boolean; invalidation_status: string | null }>; has_more_before: boolean; has_more_after: boolean }>
    groupDetails(accountRef: string, groupIdHex: string): Promise<{ group_id_hex: string; name: string; description: string; image_present: boolean; image_hash_hex: string; image_media_type: string | null; relays: string[]; retention_seconds: number; media_enabled: boolean; media_locator_kinds: string[]; self_is_admin: boolean; epoch: number; member_count: number; members: Array<{ member_id_hex: string; local: boolean; device_count: number; is_admin: boolean; is_self: boolean; display_name: string | null }> }>
    quarantinedGroups(accountRef: string): Promise<Array<{ group_id_hex: string; reason: 'openmls_load_failed' | 'openmls_group_missing' | 'member_validation_failed' | 'group_record_load_failed' | 'pending_commit_recovery_failed' | 'rewind_restore_failed' }>>
    retryGroupHydration(accountRef: string, groupIdHex: string): Promise<boolean>
    updateGroupRelays(accountRef: string, groupIdHex: string, relays: string[]): Promise<{ published: number; message_ids: string[]; accept_disposition: string; maintenance_disposition: string }>
    enableGroupMedia(accountRef: string, groupIdHex: string, servers: string[]): Promise<{ published: number; message_ids: string[]; accept_disposition: string; maintenance_disposition: string }>
    updateGroupProfile(accountRef: string, groupIdHex: string, name: string, description: string): Promise<{ published: number; message_ids: string[]; accept_disposition: string; maintenance_disposition: string }>
    updateMessageRetention(accountRef: string, groupIdHex: string, disappearingMessageSecs: number): Promise<{ published: number; message_ids: string[]; accept_disposition: string; maintenance_disposition: string }>
    removeGroupMember(accountRef: string, groupIdHex: string, memberIdHex: string): Promise<{ published: number; message_ids: string[]; accept_disposition: string; maintenance_disposition: string }>
    setGroupMemberAdmin(accountRef: string, groupIdHex: string, memberIdHex: string, isAdmin: boolean): Promise<{ published: number; message_ids: string[]; accept_disposition: string; maintenance_disposition: string }>
    inviteGroupMembers(accountRef: string, groupIdHex: string, memberIdsHex: string[]): Promise<{ operation: { published: number; message_ids: string[]; accept_disposition: string; maintenance_disposition: string } | null; member_outcomes: Array<{ account_id_hex: string; status: string; selected_device_count: number }> }>
    sendText(accountRef: string, groupIdHex: string, content: string, tags?: string[][], replyToMessageId?: string): Promise<{ published: number; message_ids: string[]; accept_disposition: string; maintenance_disposition: string }>
    chatAction(accountRef: string, groupIdHex: string, action: 'mark_read' | 'mark_unread' | 'pin' | 'mute' | 'archive' | 'accept_invite' | 'decline_invite' | 'leave' | 'delete_local', enabled?: boolean, messageIdHex?: string): Promise<unknown>
    beginExternalSignerOnboarding(publicKey: string, options: Record<string, unknown>): Promise<Record<string, unknown>>
    onboardingSnapshot(accountRef: string): Promise<Record<string, unknown> | null>
    runOnboarding(accountRef: string): Promise<Record<string, unknown>>
    cancelOnboarding(accountRef: string): Promise<void>
  }
  runtime: {
    getURL(path: string): string
    closePanel(): Promise<void>
    setPanelWidth(width: number): Promise<void>
    openIdentitySettings(): Promise<void>
  }
  storage: { private: StorageArea }
}

declare global {
  const chrome: ChromeApi
  const browser: ChromeApi
  const ncc: NccApi
}
