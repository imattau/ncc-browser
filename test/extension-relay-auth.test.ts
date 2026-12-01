import { describe, expect, it, vi } from 'vitest'
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools'
import { ExtensionService } from '../src/main/extensions/runtime'

const extensionId = 'white-noise-test'
const relay = 'wss://relay.example/'
const secret = generateSecretKey()
const pubkey = getPublicKey(secret)
const record = {
  id: extensionId,
  enabled: true,
  manifest: {
    manifest_version: 3,
    name: 'White Noise test',
    version: '1.0.0',
    description: '',
    permissions: ['nostr:pubkey'],
    host_permissions: ['https://relay.example/*'],
    background: null,
    content_scripts: [],
    action: null,
    options_page: null,
    icons: {},
    web_accessible_resources: [],
    ncc: {}
  }
}

function service(relays: Record<string, unknown>) {
  const signer = {
    getPublicKey: async () => pubkey,
    signEvent: async (_caller: unknown, template: { kind: number; created_at?: number; tags?: string[][]; content?: string }) => finalizeEvent({
      kind: template.kind,
      created_at: template.created_at ?? 1_700_000_000,
      tags: template.tags ?? [],
      content: template.content ?? ''
    }, secret)
  }
  return new ExtensionService({
    registry: { get: (id: string) => id === extensionId ? record : null },
    storage: {},
    host: { extensionPages: () => [] },
    nip07: () => signer,
    relays
  } as never)
}

const sender = { extensionId, from: 'page', tab: null, incognito: false } as const

describe('extension relay queries', () => {
  it('uses the extension signer for NIP-42 when querying through the host relay pool', async () => {
    const authEvents: unknown[] = []
    const queryAuth = vi.fn(async (_relays: string[], _filter: unknown, onauth: (template: { kind: number; tags: string[][]; content: string }) => Promise<unknown>) => {
      authEvents.push(await onauth({ kind: 22242, tags: [['relay', relay], ['challenge', 'challenge']], content: '' }))
      return [{ id: 'result-event' }]
    })
    const api = service({ queryAuth })
    const results = await api.invoke(extensionId, 'nostr.requestEvents', [[relay], [{ kinds: [30443] }]], sender)
    const signed = authEvents[0] as { kind: number; pubkey: string; tags: string[][] }

    expect(queryAuth).toHaveBeenCalledWith([relay], { kinds: [30443] }, expect.any(Function))
    expect(signed.kind).toBe(22242)
    expect(signed.pubkey).toBe(pubkey)
    expect(signed.tags).toContainEqual(['challenge', 'challenge'])
    expect(results).toEqual([{ id: 'result-event' }])
  })

  it('passes the same authenticated signer to relay diagnostics', async () => {
    let signedPubkey: string | null = null
    const queryAuthReport = vi.fn(async (_relays: string[], _filter: unknown, onauth: (template: { kind: number; tags: string[][]; content: string }) => Promise<unknown>) => {
      signedPubkey = (await onauth({ kind: 22242, tags: [['relay', relay], ['challenge', 'health']], content: '' }) as { pubkey: string }).pubkey
      return { events: [], answered: 1, asked: 1, unanswered: [], failures: [] }
    })
    const api = service({ queryAuthReport })
    const report = await api.invoke(extensionId, 'nostr.requestEventsReport', [[relay], { kinds: [1059] }], sender)

    expect(queryAuthReport).toHaveBeenCalledWith([relay], { kinds: [1059] }, expect.any(Function))
    expect(signedPubkey).toBe(pubkey)
    expect(report).toMatchObject({ answered: 1, asked: 1 })
  })
})
