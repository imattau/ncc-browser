import { describe, expect, it, vi } from 'vitest'
import { ExtensionService } from '../src/main/extensions/runtime'

const extensionId = 'white-noise-companion'
const sender = {
  extensionId,
  from: 'page' as const,
  tab: null,
  incognito: false,
  extensionPagePath: '/panel.html'
}

function installedRecord() {
  return {
    id: extensionId,
    enabled: true,
    manifest: {
      host_permissions: ['https://example.com/*'],
      content_scripts: [],
      ncc: { side_panel: 'panel.html' }
    }
  }
}

describe('extension update lifecycle', () => {
  it('swaps an update before reloading tabs and restores the prior panel visibility', () => {
    const events: string[] = []
    const record = installedRecord()
    const registry = {
      get: vi.fn(() => record),
      state: () => ({ developerMode: false, extensions: [], actions: [] }),
      replacementFor: () => extensionId,
      commit: () => {
        events.push('commit')
        return { ok: true, extension: { id: extensionId } }
      }
    }
    const host = {
      extensionPages: () => [{
        id: 1,
        tabId: 'tab-1',
        kind: 'normal',
        url: 'https://example.com/chat',
        title: 'Chat',
        active: true,
        incognito: false
      }],
      extensionPanelPage: () => 'panel.html',
      extensionPanelIsVisible: () => false,
      closeExtensionPanel: () => events.push('close-panel'),
      reloadTab: () => events.push('reload-tab'),
      toggleExtensionPanel: (_id: string, _page: string, visible: boolean) => {
        events.push(`restore-panel:${visible}`)
      },
      sendToChrome: vi.fn()
    }
    const service = new ExtensionService({ registry, host } as never)

    const result = service.confirmInstall('review-token', { privateTabs: false })

    expect(result.ok).toBe(true)
    expect(events).toEqual(['close-panel', 'commit', 'reload-tab', 'restore-panel:false'])
  })

  it('retains an unread badge value in extension state while the panel is hidden', async () => {
    const record = installedRecord()
    const service = new ExtensionService({
      registry: {
        get: () => record,
        state: () => ({
          developerMode: false,
          extensions: [],
          actions: [{ extensionId, title: 'White Noise', iconDataUrl: null, hasPopup: false, badgeText: '' }]
        })
      },
      host: { sendToChrome: vi.fn() }
    } as never)

    await service.invoke(extensionId, 'action.setBadgeText', [{ text: '3' }], sender)

    expect(service.state().actions[0]?.badgeText).toBe('3')
  })

  it('hides the companion panel without destroying its runtime', async () => {
    const hideExtensionPanel = vi.fn()
    const service = new ExtensionService({
      registry: { get: () => installedRecord() },
      host: { hideExtensionPanel, closeExtensionPanel: vi.fn() }
    } as never)

    await service.invoke(extensionId, 'ncc.panel.close', [], sender)
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(hideExtensionPanel).toHaveBeenCalledWith(extensionId)
  })
})
