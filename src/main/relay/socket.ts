/**
 * TLS pinning for Nostr relay connections.
 *
 * Relay sockets are opened by `ws` in the main process, so Chromium's
 * `setCertificateVerifyProc` (used for `ncc://` pages) never sees them. NCC-05 lets
 * a locator publish an SPKI fingerprint (`k`); this module enforces it the same way
 * the content session does: DANE-style, accepting a self-signed certificate only
 * when its fingerprint matches, and rejecting expired or mismatched certificates.
 *
 * Pins are keyed by `host:port`, not hostname, because one host can serve several
 * pinned relays on different ports.
 */

import { X509Certificate } from 'node:crypto'
import type { Agent } from 'node:http'
import type { TLSSocket } from 'node:tls'
import WebSocket, { type ClientOptions } from 'ws'

import type { RelayEntry } from '@shared/types'
import { constantTimeEqual, isUsableFingerprint } from '../pins'

export type RelayPinFailure = 'pin-mismatch' | 'expired-cert' | 'unreadable-cert'
export type RelaySocketFailure = RelayPinFailure | 'connection-refused' | 'connection-reset' | 'connection-timeout' | 'network-unreachable' | 'dns-lookup-failed' | 'tls-handshake-failed' | 'connection-failed'

/** `host:port` for a `wss:` URL; null for anything else (there is no TLS to pin). */
export function relayPinKey(url: string): string | null {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return null
  }
  if (parsed.protocol !== 'wss:') return null
  return `${parsed.hostname.toLowerCase()}:${parsed.port || '443'}`
}

/** base64url(sha256(SPKI DER)) for a DER-encoded certificate. */
export function spkiFingerprintFromDer(der: Buffer | Uint8Array): string | null {
  try {
    const certificate = new X509Certificate(Buffer.from(der))
    const spki = certificate.publicKey.export({ type: 'spki', format: 'der' })
    return Buffer.from(spki).toString('base64url')
  } catch {
    return null
  }
}

export interface RelayPinFailureRecord {
  reason: RelaySocketFailure
  at: number
}

export class RelayPinStore {
  private readonly pins = new Map<string, string>()
  private readonly failures = new Map<string, RelayPinFailureRecord>()

  /** Register the pin for an entry, replacing any previous pin for its endpoint. */
  setForEntry(entry: RelayEntry): void {
    const key = relayPinKey(entry.url)
    if (!key) return
    const k = entry.locator?.k
    if (k && isUsableFingerprint(k)) this.pins.set(key, k)
    else this.pins.delete(key)
  }

  setFromEntries(entries: readonly RelayEntry[]): void {
    this.pins.clear()
    for (const entry of entries) this.setForEntry(entry)
  }

  get(url: string): string | undefined {
    const key = relayPinKey(url)
    return key ? this.pins.get(key) : undefined
  }

  clearUrl(url: string): void {
    const key = relayPinKey(url)
    if (!key) return
    this.pins.delete(key)
    this.failures.delete(key)
  }

  clear(): void {
    this.pins.clear()
    this.failures.clear()
  }

  size(): number {
    return this.pins.size
  }

  recordFailure(url: string, reason: RelaySocketFailure, at = Date.now()): void {
    const key = relayPinKey(url)
    if (!key) return
    const previous = this.failures.get(key)?.reason
    const previousIsPinFailure = previous === 'pin-mismatch' || previous === 'expired-cert' || previous === 'unreadable-cert'
    const nextIsPinFailure = reason === 'pin-mismatch' || reason === 'expired-cert' || reason === 'unreadable-cert'
    if (previousIsPinFailure && !nextIsPinFailure) return
    this.failures.set(key, { reason, at })
  }

  /** Read and clear the last failure, so a stale reason is never shown twice. */
  consumeFailure(url: string, maxAgeMs = 30_000): RelaySocketFailure | undefined {
    const key = relayPinKey(url)
    if (!key) return undefined
    const failure = this.failures.get(key)
    this.failures.delete(key)
    if (!failure || Date.now() - failure.at > maxAgeMs) return undefined
    return failure.reason
  }
}

export interface RelaySocketFactoryOptions {
  pins: RelayPinStore
  /** SOCKS agent for `.onion` hosts; undefined for a direct connection. */
  agentFor?: (url: string) => Agent | undefined
}

export type RelayClientOptions = ClientOptions & {
  /** Node http request option consumed by the relay's underlying TCP socket. */
  autoSelectFamily?: boolean
}

/**
 * Build ws request options with the system's address ordering. Electron Node 24's
 * default family race can time out a reachable IPv4 relay while an IPv6 attempt
 * fails with ENETUNREACH. Disabling the race lets getaddrinfo choose a usable
 * address first; hosts with only IPv6 answers still connect over IPv6.
 */
export function relaySocketClientOptions(
  extra: RelayClientOptions = {},
  agent?: Agent,
  pinned = false
): RelayClientOptions {
  const merged: RelayClientOptions = { autoSelectFamily: false, ...extra }
  if (agent) merged.agent = agent
  if (pinned) merged.rejectUnauthorized = false
  return merged
}

/**
 * Build a `ws` implementation that honours the pin store. `SimplePool` and other
 * pools take a `websocketImplementation`, so this is the only integration point.
 */
export function createRelayWebSocket(
  options: RelaySocketFactoryOptions
): typeof WebSocket {
  class RelayWebSocket extends WebSocket {
    constructor(address: string, protocols?: string | string[], extra?: ClientOptions) {
      const pin = options.pins.get(address)
      const agent = options.agentFor?.(address)
      // A pinned host may legitimately present a self-signed certificate. The
      // fingerprint, not the CA chain, is the trust anchor in that case.
      const merged = relaySocketClientOptions(extra, agent, Boolean(pin))

      super(address, protocols ?? [], merged)

      // Closing a socket that is still connecting makes `ws` emit an async 'error'
      // ("closed before the connection was established"). With no listener left,
      // that surfaces as an uncaught main-process exception, so keep one attached.
      this.on('error', (error) => {
        const reason = classifySocketError(error)
        options.pins.recordFailure(address, reason)
        if (process.env.NCC_AUTOMATION === '1') {
          const code = (error as NodeJS.ErrnoException).code
          const safeCode = typeof code === 'string' && /^[A-Z0-9_]{1,48}$/.test(code) ? code : 'other'
          const attempts = (error as AggregateError).errors
          const attemptSummary = Array.isArray(attempts)
            ? attempts.slice(0, 4).map((attempt) => {
                const detail = attempt as NodeJS.ErrnoException & { family?: unknown }
                const attemptCode = typeof detail.code === 'string' && /^[A-Z0-9_]{1,48}$/.test(detail.code) ? detail.code : 'other'
                const syscall = typeof detail.syscall === 'string' && /^[a-z0-9_]{1,24}$/i.test(detail.syscall) ? detail.syscall : 'operation'
                const family = detail.family === 4 || detail.family === 6 ? `ipv${detail.family}` : 'ip?'
                return `${attemptCode}/${syscall}/${family}`
              }).join(',')
            : ''
          let host = 'unknown-relay'
          try { host = new URL(address).hostname } catch { /* keep the generic host label */ }
          console.info(`[relay] socket ${host} ${error.name}:${safeCode}${attemptSummary ? ` [${attemptSummary}]` : ''} => ${reason}`)
        }
      })

      if (!pin) return

      this.once('upgrade', (response) => {
        const socket = response.socket as TLSSocket
        const failure = verifyPin(socket, pin)
        if (!failure) return
        options.pins.recordFailure(address, failure)
        socket.destroy()
        this.terminate()
      })
    }
  }

  return RelayWebSocket as unknown as typeof WebSocket
}

export function classifySocketError(error: Error): RelaySocketFailure {
  const pending: unknown[] = [error]
  const seen = new Set<unknown>()
  const categories: RelaySocketFailure[] = []
  const messages: string[] = []
  while (pending.length) {
    const cause = pending.shift()
    if (!cause || typeof cause !== 'object' || seen.has(cause)) continue
    seen.add(cause)
    const code = (cause as NodeJS.ErrnoException).code
    if (code === 'ECONNREFUSED') categories.push('connection-refused')
    else if (code === 'ECONNRESET') categories.push('connection-reset')
    else if (code === 'ETIMEDOUT') categories.push('connection-timeout')
    else if (code === 'EHOSTUNREACH' || code === 'ENETUNREACH') categories.push('network-unreachable')
    else if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') categories.push('dns-lookup-failed')
    if (typeof code === 'string' && (code.includes('CERT') || code.includes('TLS') || code.startsWith('UNABLE_TO_'))) {
      categories.push('tls-handshake-failed')
    }
    const message = (cause as Error).message?.toLowerCase() ?? ''
    if (message) messages.push(message)
    const nested = cause as Error & { errors?: unknown[] }
    if (nested.cause) pending.push(nested.cause)
    if (Array.isArray(nested.errors)) pending.push(...nested.errors)
  }
  const priority: RelaySocketFailure[] = [
    'tls-handshake-failed',
    'connection-refused',
    'connection-reset',
    'connection-timeout',
    'dns-lookup-failed',
    'network-unreachable'
  ]
  for (const reason of priority) if (categories.includes(reason)) return reason
  if (messages.some((message) => message.includes('certificate') || message.includes('tls') || message.includes('handshake'))) return 'tls-handshake-failed'
  if (messages.some((message) => message.includes('getaddrinfo') || message.includes('dns'))) return 'dns-lookup-failed'
  if (messages.some((message) => message.includes('econnrefused'))) return 'connection-refused'
  if (messages.some((message) => message.includes('econnreset'))) return 'connection-reset'
  if (messages.some((message) => message.includes('network is unreachable') || message.includes('host is unreachable'))) return 'network-unreachable'
  return 'connection-failed'
}

function verifyPin(socket: TLSSocket, pin: string): RelayPinFailure | null {
  let certificate: ReturnType<TLSSocket['getPeerCertificate']>
  try {
    certificate = socket.getPeerCertificate()
  } catch {
    return 'unreadable-cert'
  }
  if (!certificate || !certificate.raw) return 'unreadable-cert'

  if (certificate.valid_to && Date.parse(certificate.valid_to) < Date.now()) {
    return 'expired-cert'
  }

  const actual = spkiFingerprintFromDer(certificate.raw)
  if (!actual) return 'unreadable-cert'
  return constantTimeEqual(actual, pin) ? null : 'pin-mismatch'
}
