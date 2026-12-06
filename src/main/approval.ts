/**
 * In-app approval broker. A NIP-07 request is forwarded to the chrome renderer, which
 * shows a modal over the whole window. The content view is hidden while the request is
 * pending, so the popup is real UI rather than a native dialog.
 */

import { randomUUID } from 'node:crypto'
import type { SignerDecision, SignerRequest } from '@shared/types'

export type ApprovalChannel = 'ncc:signer-request' | 'ncc:signer-resolved'

export interface ApprovalBrokerDeps {
  send(channel: ApprovalChannel, payload: unknown, windowId?: number): boolean
  setOverlay(visible: boolean, windowId?: number): void
  defaultWindowId?: number
  timeoutMs?: number
}

interface Pending {
  request: SignerRequest
  windowId?: number
  resolve(decision: SignerDecision): void
  timer: ReturnType<typeof setTimeout>
}

const DEFAULT_TIMEOUT_MS = 120_000

export class ApprovalBroker {
  private readonly pending = new Map<string, Pending>()
  private readonly pendingByWindow = new Map<number | undefined, number>()
  private readonly timeoutMs: number

  constructor(private readonly deps: ApprovalBrokerDeps) {
    this.timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS
  }

  get pendingCount(): number {
    return this.pending.size
  }

  request(request: Omit<SignerRequest, 'id'>, windowId?: number): Promise<SignerDecision> {
    const targetWindowId = windowId ?? this.deps.defaultWindowId
    const id = randomUUID()
    const full: SignerRequest = { ...request, id }

    return new Promise<SignerDecision>((resolve) => {
      const timer = setTimeout(() => {
        this.finish(id, { allow: false, remember: false }, 'timeout')
      }, this.timeoutMs)

      this.pending.set(id, { request: full, ...(targetWindowId === undefined ? {} : { windowId: targetWindowId }), resolve, timer })
      const windowCount = this.pendingByWindow.get(targetWindowId) ?? 0
      this.pendingByWindow.set(targetWindowId, windowCount + 1)
      if (windowCount === 0) this.deps.setOverlay(true, targetWindowId)

      const sent = this.deps.send('ncc:signer-request', full, targetWindowId)
      if (!sent) this.finish(id, { allow: false, remember: false }, 'unavailable')
    })
  }

  /**
   * Requests still waiting for an answer, oldest first. The chrome renderer replays
   * these on mount: a request can be raised while content finishes loading, before
   * the renderer has subscribed, and `send()` cannot tell us that.
   */
  list(windowId?: number): SignerRequest[] {
    return [...this.pending.values()]
      .filter((entry) => entry.windowId === windowId)
      .map((entry) => entry.request)
  }

  respond(id: string, decision: SignerDecision): void {
    this.finish(id, decision, 'answered')
  }

  /** Deny anything still queued, e.g. when the window closes. */
  cancelAll(): void {
    for (const id of [...this.pending.keys()]) {
      this.finish(id, { allow: false, remember: false }, 'cancelled')
    }
  }

  private finish(id: string, decision: SignerDecision, reason: string): void {
    const entry = this.pending.get(id)
    if (!entry) return

    clearTimeout(entry.timer)
    this.pending.delete(id)

    this.deps.send('ncc:signer-resolved', { id, reason }, entry.windowId)
    const windowCount = (this.pendingByWindow.get(entry.windowId) ?? 1) - 1
    if (windowCount <= 0) {
      this.pendingByWindow.delete(entry.windowId)
      this.deps.setOverlay(false, entry.windowId)
    } else {
      this.pendingByWindow.set(entry.windowId, windowCount)
    }

    entry.resolve(decision)
  }
}
