/**
 * Relay pool with NCC-05 TLS pinning and per-host Tor routing.
 *
 * Clearnet relays connect directly; an `.onion` relay goes through the active SOCKS
 * proxy when Tor is ready. Both paths share one pool so a mixed relay list works.
 */

import { SimplePool, type Event, type EventTemplate, type Filter } from 'nostr-tools'
import { normalizeURL } from 'nostr-tools/utils'
import { SocksProxyAgent } from 'socks-proxy-agent'
import type { Agent } from 'node:http'
import WebSocket from 'ws'

import { isOnionRelayUrl } from '@shared/relays'
import type { QueryFn } from '../ncc/resolver'
import { createRelayWebSocket, RelayPinStore, type RelaySocketFailure } from './socket'

export interface RelayReport {
  events: Event[]
  answered: number
  /** Relays actually asked, after removing repeats. */
  asked: number
  unanswered: string[]
  failures: Array<{ url: string; reason: RelayQueryFailureReason }>
}

export type RelayQueryFailureReason =
  | 'timeout'
  | 'pin_mismatch'
  | 'expired_certificate'
  | 'unreadable_certificate'
  | 'connection_refused'
  | 'connection_reset'
  | 'connection_timeout'
  | 'network_unreachable'
  | 'dns_lookup_failed'
  | 'tls_handshake_failed'
  | 'relay_rejected'
  | 'connection_failed'
  | 'closed'

interface RelayReadResult {
  answered: boolean
  failure?: RelayQueryFailureReason
}

/** The same for every way of writing one relay. Anything unreadable is left as typed. */
function uniqueKey(url: string): string {
  try {
    return normalizeURL(url)
  } catch {
    return url
  }
}

function uniqueRelays(relays: string[]): string[] {
  const unique = new Map<string, string>()
  for (const url of relays) {
    const key = uniqueKey(url)
    if (!unique.has(key)) unique.set(key, url)
  }
  return [...unique.values()]
}

export interface RelayPoolOptions {
  pins: RelayPinStore
  /** Current SOCKS proxy, or null when Tor is unavailable. */
  proxy: () => string | null
}

export class RelayPool {
  private pool: SimplePool | null = null
  private agent: SocksProxyAgent | null = null
  private proxy: string | null = null
  private initialized = false
  private readonly known = new Set<string>()
  private readonly publishing = new Map<string, Promise<string>>()

  constructor(private readonly options: RelayPoolOptions) {}

  /** Rebuild the pool if the SOCKS proxy changed. */
  refresh(): void {
    const proxy = this.options.proxy()
    if (this.initialized && proxy === this.proxy) return
    this.closeAll()
    this.initialized = true
    this.proxy = proxy
    this.agent = proxy ? new SocksProxyAgent(proxy) : null
  }

  instance(): SimplePool {
    this.refresh()
    if (!this.pool) {
      const agent = this.agent
      const PinnedWebSocket = createRelayWebSocket({
        pins: this.options.pins,
        agentFor: (url) =>
          agent && isOnionRelayUrl(url) ? (agent as unknown as Agent) : undefined
      })
      this.pool = new SimplePool({
        websocketImplementation: PinnedWebSocket as unknown as typeof WebSocket
      } as never)
    }
    return this.pool
  }

  readonly query: QueryFn = async (relays: string[], filter: Filter): Promise<Event[]> => {
    this.track(relays)
    return this.instance().querySync(relays, filter)
  }

  /**
   * Query with an optional NIP-42 AUTH signer. `querySync` does not expose the
   * callback, so use the EOSE subscription directly when auth may be needed.
   */
  async queryAuth(
    relays: string[],
    filter: Filter,
    onauth?: (event: EventTemplate) => Promise<Event>
  ): Promise<Event[]> {
    this.track(relays)
    if (!onauth) return this.query(relays, filter)
    return (await this.queryAuthReport(relays, filter, onauth)).events
  }

  /**
   * Like `queryAuth`, but also says which relays actually answered (reached the end
   * of their stored events). Zero means none was reachable, which is different from
   * "reachable and holding nothing": a caller that treats the two alike reports a dead
   * relay as an up-to-date copy.
   *
   * Each relay is read on its own, so one that is slow cannot hide the answers of the
   * others. One relay written two ways is asked, and counted, once.
   */
  async queryAuthReport(
    relays: string[],
    filter: Filter,
    onauth?: (event: EventTemplate) => Promise<Event>
  ): Promise<RelayReport> {
    this.track(relays)
    const asked = uniqueRelays(relays)
    const events = new Map<string, Event>()
    const results = await Promise.all(
      asked.map((url) => this.readRelay(url, filter, (event) => events.set(event.id, event), onauth))
    )
    const unanswered = asked.filter((_url, index) => !results[index].answered)
    return {
      events: [...events.values()],
      answered: asked.length - unanswered.length,
      asked: asked.length,
      unanswered,
      failures: results.flatMap((result, index) =>
        result.failure ? [{ url: asked[index], reason: result.failure }] : []
      )
    }
  }

  /** True once one relay has sent everything it holds for the filter. */
  private readRelay(
    url: string,
    filter: Filter,
    onevent: (event: Event) => void,
    onauth?: (event: EventTemplate) => Promise<Event>
  ): Promise<RelayReadResult> {
    return new Promise((resolve) => {
      let finished = false
      const finish = (result: RelayReadResult): void => {
        if (finished) return
        finished = true
        clearTimeout(timeout)
        resolve(result)
      }
      const timeout = setTimeout(() => {
        finish({ answered: false, failure: 'timeout' })
        void subscription.close('timed out')
      }, 6_000)
      timeout.unref?.()
      const subscription = this.instance().subscribeEose([url], filter, {
        onevent,
        onclose: (reasons) => {
          if (countAnswered(reasons) > 0) {
            finish({ answered: true })
            return
          }
          const socketFailure = this.options.pins.consumeFailure(url)
          finish({
            answered: false,
            failure: socketFailure ? relaySocketFailureReason(socketFailure) : classifyRelayClose(reasons)
          })
        },
        ...(onauth ? { onauth: onauth as never } : {})
      })
    })
  }

  /** Publish to one relay, signing NIP-42 AUTH challenges when needed. */
  publishWithAuth(
    url: string,
    event: Event,
    onauth?: (event: EventTemplate) => Promise<Event>
  ): Promise<string> {
    this.track([url])
    return this.once(url, event, () =>
      this.instance().publish([url], event, onauth ? { onauth: onauth as never } : undefined)[0])
  }

  /** Publish to one relay, returning the relay's own acceptance message. */
  publish(url: string, event: Event): Promise<string> {
    this.track([url])
    return this.once(url, event, () => this.instance().publish([url], event)[0])
  }

  /**
   * nostr-tools keeps one waiter for each event on a connection, so sending an event
   * again while it is in flight (one relay written two ways) leaves the first send
   * unfinished for ever. The second caller shares the first's result instead.
   */
  private once(url: string, event: Event, send: () => Promise<string>): Promise<string> {
    const key = `${uniqueKey(url)} ${event.id}`
    let pending = this.publishing.get(key)
    if (!pending) {
      pending = send().finally(() => this.publishing.delete(key))
      this.publishing.set(key, pending)
    }
    return pending
  }

  /** Publish to every relay; fails only when all of them reject. */
  async publishMany(urls: string[], event: Event): Promise<void> {
    this.track(urls)
    const results = await Promise.allSettled(this.instance().publish(urls, event))
    if (results.length > 0 && results.every((result) => result.status === 'rejected')) {
      throw results[0].status === 'rejected' ? results[0].reason : new Error('No relay accepted')
    }
  }

  /** Subscribe on every relay. Used by the NIP-46 transport. */
  subscribeMany(
    urls: string[],
    filters: Filter[],
    params: Parameters<SimplePool['subscribeMany']>[2]
  ): ReturnType<SimplePool['subscribeMany']> {
    this.track(urls)
    return this.instance().subscribeMany(
      urls,
      filters as unknown as Filter,
      params
    )
  }

  waitForNwcResponse(relays: string[], walletPubkey: string, clientPubkey: string, eventId: string, timeoutMs: number): Promise<Event> {
    this.track(relays)
    return new Promise((resolve, reject) => {
      let finished = false
      const finish = (error?: Error, event?: Event): void => {
        if (finished) return
        finished = true
        clearTimeout(timeout)
        subscription.close()
        if (error) reject(error)
        else if (event) resolve(event)
      }
      const timeout = setTimeout(() => finish(new Error('NWC wallet did not respond in time')), timeoutMs)
      const subscription = this.instance().subscribeMany(relays, {
        kinds: [23195], authors: [walletPubkey], '#p': [clientPubkey], '#e': [eventId], limit: 1
      }, { onevent: (event) => finish(undefined, event), onclose: () => {
        if (!finished) finish(new Error('NWC relay closed before the wallet responded'))
      } })
    })
  }

  /** Drop live connections for these URLs without touching the rest of the pool. */
  closeUrls(urls: string[]): void {
    if (urls.length === 0 || !this.pool) return
    for (const url of urls) this.known.delete(url)
    this.pool.close(urls)
  }

  closeAll(): void {
    if (this.pool) {
      this.pool.close([...this.known])
      this.pool.close([])
    }
    this.known.clear()
    this.pool = null
    this.agent = null
    this.initialized = false
  }

  private track(urls: string[]): void {
    for (const url of urls) this.known.add(url)
  }
}

function relaySocketFailureReason(reason: RelaySocketFailure): RelayQueryFailureReason {
  switch (reason) {
    case 'pin-mismatch': return 'pin_mismatch'
    case 'expired-cert': return 'expired_certificate'
    case 'unreadable-cert': return 'unreadable_certificate'
    case 'connection-refused': return 'connection_refused'
    case 'connection-reset': return 'connection_reset'
    case 'connection-timeout': return 'connection_timeout'
    case 'network-unreachable': return 'network_unreachable'
    case 'dns-lookup-failed': return 'dns_lookup_failed'
    case 'tls-handshake-failed': return 'tls_handshake_failed'
    default: return 'connection_failed'
  }
}

function classifyRelayClose(reasons: unknown): RelayQueryFailureReason {
  if (!Array.isArray(reasons)) return 'closed'
  const reason = reasons
    .map((entry) => typeof entry === 'string' ? entry : (entry as { reason?: unknown } | null)?.reason)
    .find((value): value is string => typeof value === 'string' && value !== EOSE_REASON)
    ?.toLowerCase() ?? ''
  if (reason.includes('timed out') || reason.includes('timeout')) return 'timeout'
  if (reason.includes('bad req') || reason.includes('not allowed') || reason.includes('auth-required')) return 'relay_rejected'
  if (reason.includes('connection failed') || reason.includes('error')) return 'connection_failed'
  return 'closed'
}

/** The close reason nostr-tools reports for a relay that finished sending its events. */
const EOSE_REASON = 'closed automatically on eose'

/** How many relays reached EOSE. Anything else is a connection failure or a refusal. */
export function countAnswered(reasons: unknown): number {
  if (!Array.isArray(reasons)) return 0
  return reasons.filter(
    (entry) =>
      (typeof entry === 'string' ? entry : (entry as { reason?: unknown } | null)?.reason) ===
      EOSE_REASON
  ).length
}
