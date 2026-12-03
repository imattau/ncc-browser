import { app } from 'electron'
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { createInterface } from 'node:readline'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import type { EventTemplate } from 'nostr-tools'
import type { Nip07Service } from '../signer/service'
import type { ExtensionManifest, ExtensionSender } from '@shared/extensions'
import { normalizeMarmotRelays } from './relay-config'
import { withMarmotRequestTimeout } from './rpc-timeout'

type RpcResponse = { type: 'response'; id: string; result?: unknown; error?: string }
type PendingRequest = { resolve(value: unknown): void; reject(error: Error): void }
type SignerRequest = {
  type: 'signer_request'
  id: number
  account_id: string
  operation:
    | { operation: 'sign_event'; unsigned_event: string }
    | { operation: 'nip04_encrypt'; peer: string; plaintext: string }
    | { operation: 'nip04_decrypt'; peer: string; ciphertext: string }
    | { operation: 'nip44_encrypt'; peer: string; plaintext: string }
    | { operation: 'nip44_decrypt'; peer: string; ciphertext: string }
}
type Incoming = RpcResponse | SignerRequest | { type: 'ready' }

/** Owns the MarmotApp sidecar and routes its external-signer callbacks to NCC. */
export class MarmotNativeService {
  private static readonly REQUEST_TIMEOUT_MS = 120_000
  private child: ChildProcessWithoutNullStreams | null = null
  private ready: Promise<void> | null = null
  private extensionId = ''
  private extensionName = 'White Noise Companion'
  private relayOverride: string[] | null = null
  private readonly pending = new Map<string, PendingRequest>()

  constructor(
    private readonly root: string,
    private readonly relays: () => string[],
    private readonly nip07: () => Nip07Service | null
  ) {}

  async invoke(method: string, params: Record<string, unknown>, sender: ExtensionSender, manifest: ExtensionManifest): Promise<unknown> {
    const sidePanel = manifest.ncc.side_panel
    if (sender.from !== 'page' || sender.incognito || !sidePanel || sender.extensionPagePath !== `/${sidePanel.replace(/^\/+/, '')}`) {
      throw new Error('Marmot runtime is only available in the normal companion sidebar')
    }
    if (!manifest.permissions.includes('marmot:runtime')) {
      throw new Error('The extension does not have the "marmot:runtime" permission')
    }
    this.extensionId = sender.extensionId
    this.extensionName = manifest.name
    if (method === 'marmot.configure_relays') return this.configureRelays(params.relays)
    await this.ensureStarted()
    return this.request(method.replace(/^marmot\./, ''), params)
  }

  private async configureRelays(value: unknown): Promise<{ applied: true; relays: string[] }> {
    const relays = normalizeMarmotRelays(value)
    const previous = this.relayOverride
    const current = previous ?? this.relays()
    if (current.length === relays.length && current.every((relay, index) => relay === relays[index])) {
      this.relayOverride = relays
      return { applied: true, relays }
    }
    await this.close()
    this.relayOverride = relays
    try {
      await this.ensureStarted()
      return { applied: true, relays }
    } catch (error) {
      this.relayOverride = previous
      try { await this.ensureStarted() } catch {}
      throw error
    }
  }

  async close(): Promise<void> {
    const child = this.child
    this.child = null
    this.ready = null
    if (!child) return
    try { child.stdin.write(`${JSON.stringify({ type: 'request', id: randomUUID(), method: 'shutdown', params: {} })}\n`) } catch {}
    const timer = setTimeout(() => child.kill(), 2_000)
    await new Promise<void>((resolve) => child.once('exit', () => resolve()))
    clearTimeout(timer)
  }

  private async ensureStarted(): Promise<void> {
    if (this.ready) return this.ready
    const binary = app.isPackaged
      ? join(process.resourcesPath, 'ncc-marmot', `${process.platform}-${process.arch}`, process.platform === 'win32' ? 'ncc-marmot.exe' : 'ncc-marmot')
      : join(app.getAppPath(), 'target', 'release', process.platform === 'win32' ? 'ncc-marmot.exe' : 'ncc-marmot')
    const child = spawn(binary, [this.root, JSON.stringify(this.relayOverride ?? this.relays())], { stdio: ['pipe', 'pipe', 'pipe'] })
    this.child = child
    child.stderr.on('data', (data: Buffer) => console.warn('[marmot-app]', data.toString().slice(0, 2000)))
    const lines = createInterface({ input: child.stdout })
    this.ready = new Promise<void>((resolve, reject) => {
      const startupTimer = setTimeout(() => {
        reject(new Error('Marmot runtime startup timed out'))
        const forceKillTimer = setTimeout(() => child.kill('SIGKILL'), 2_000)
        child.once('exit', () => clearTimeout(forceKillTimer))
        child.kill()
      }, 30_000)
      child.once('error', (error) => { clearTimeout(startupTimer); reject(error) })
      child.once('exit', (code) => {
        const error = new Error(`Marmot runtime exited (${code ?? 'signal'})`)
        clearTimeout(startupTimer)
        reject(error)
        for (const waiter of this.pending.values()) waiter.reject(error)
        this.pending.clear()
        this.child = null
        this.ready = null
      })
      lines.on('line', (line) => {
        let message: Incoming
        try { message = JSON.parse(line) as Incoming } catch { return }
        if (message.type === 'ready') {
          clearTimeout(startupTimer)
          resolve()
        } else if (message.type === 'response') {
          const waiter = this.pending.get(message.id)
          if (!waiter) return
          this.pending.delete(message.id)
          if (message.error) waiter.reject(new Error(message.error))
          else waiter.resolve(message.result)
        } else if (message.type === 'signer_request') {
          void this.handleSignerRequest(message)
        }
      })
    })
    return this.ready
  }

  private request(method: string, params: Record<string, unknown>): Promise<unknown> {
    const child = this.child
    if (!child || child.killed) return Promise.reject(new Error('Marmot runtime is unavailable'))
    const id = randomUUID()
    const response = new Promise<unknown>((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      child.stdin.write(`${JSON.stringify({ type: 'request', id, method, params })}\n`, (error) => {
        if (!error) return
        this.pending.delete(id)
        reject(error)
      })
    })
    return withMarmotRequestTimeout(response, MarmotNativeService.REQUEST_TIMEOUT_MS, method, () => {
      this.pending.delete(id)
      // A sidecar that stopped responding cannot safely accept a retry while it
      // may still be mutating the account. Shut it down before reconnect retries.
      void this.close()
    })
  }

  private async handleSignerRequest(request: SignerRequest): Promise<void> {
    const send = (result?: string, error?: string): void => {
      try {
        this.child?.stdin.write(`${JSON.stringify({ type: 'signer_response', id: request.id, result, error })}\n`)
      } catch {}
    }
    try {
      const signer = this.nip07()
      if (!signer) throw new Error('NCC signer is not ready')
      const caller = {
        origin: `extension:${this.extensionId}`,
        label: this.extensionName,
        kind: 'normal' as const,
        ephemeral: false,
        torTab: false
      }
      const active = (await signer.getPublicKey(caller)).toLowerCase()
      if (active !== request.account_id.toLowerCase()) throw new Error('The active NCC account changed during Marmot operation')
      const operation = request.operation
      let result: string
      if (operation.operation === 'sign_event') {
        const template = JSON.parse(operation.unsigned_event) as EventTemplate
        result = JSON.stringify(await signer.signEvent(caller, template))
      } else if (operation.operation === 'nip04_encrypt') {
        result = await signer.nip04Encrypt(caller, operation.peer, operation.plaintext)
      } else if (operation.operation === 'nip04_decrypt') {
        result = await signer.nip04Decrypt(caller, operation.peer, operation.ciphertext)
      } else if (operation.operation === 'nip44_encrypt') {
        result = await signer.nip44Encrypt(caller, operation.peer, operation.plaintext)
      } else {
        result = await signer.nip44Decrypt(caller, operation.peer, operation.ciphertext)
      }
      const after = (await signer.getPublicKey(caller)).toLowerCase()
      if (after !== request.account_id.toLowerCase()) throw new Error('The active NCC account changed during Marmot signature')
      send(result)
    } catch (error) {
      send(undefined, error instanceof Error ? error.message : String(error))
    }
  }
}
