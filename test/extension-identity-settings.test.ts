import { describe, expect, it, vi } from 'vitest'
import { ExtensionService } from '../src/main/extensions/runtime'

function createService(sendToChrome: (...args: unknown[]) => void): ExtensionService {
  const record = {
    id: 'white-noise',
    enabled: true,
    manifest: { ncc: { side_panel: 'panel.html' } }
  }
  return new ExtensionService({
    registry: { get: (id: string) => id === record.id ? record : null },
    storage: {},
    host: { sendToChrome }
  } as never)
}

describe('extension identity settings bridge', () => {
  it('opens browser identity settings from the extension side panel', async () => {
    const messages: unknown[][] = []
    const service = createService((...args) => messages.push(args))

    await service.invoke('white-noise', 'ncc.identity.open-settings', [], {
      extensionId: 'white-noise',
      from: 'page',
      tab: null,
      incognito: false,
      extensionPagePath: '/panel.html'
    })

    expect(messages).toEqual([['ncc:open-settings', { section: 'identity' }]])
  })

  it.each([
    { from: 'content' as const, incognito: false, extensionPagePath: '/panel.html' },
    { from: 'page' as const, incognito: true, extensionPagePath: '/panel.html' },
    { from: 'page' as const, incognito: false, extensionPagePath: '/options.html' }
  ])('rejects callers outside the normal browser side panel: %o', async (caller) => {
    const sendToChrome = vi.fn()
    const service = createService(sendToChrome)

    await expect(service.invoke('white-noise', 'ncc.identity.open-settings', [], {
      extensionId: 'white-noise',
      tab: null,
      ...caller
    })).rejects.toThrow()
    expect(sendToChrome).not.toHaveBeenCalled()
  })
})
