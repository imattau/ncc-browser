import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import { wireTab } from '../src/main/shell/wiring'
import type { ShellInternals } from '../src/main/shell/internals'
import type { Tab } from '../src/main/shell/types'
import { fetchFavicon } from '../src/main/favicon'

vi.mock('../src/main/favicon', () => ({ fetchFavicon: vi.fn() }))

function fakeContents() {
  const emitter = new EventEmitter()
  return Object.assign(emitter, {
    id: 1,
    session: {},
    isCurrentlyAudible: () => false,
    isAudioMuted: () => false,
    isDestroyed: () => false,
    getURL: () => '',
    getTitle: () => '',
    setWindowOpenHandler: vi.fn(),
    navigationHistory: {}
  })
}

function fakeTab(contents: ReturnType<typeof fakeContents>): Tab {
  return {
    owner: { window: null } as unknown as Tab['owner'],
    id: 't1',
    kind: 'normal',
    view: { webContents: contents } as unknown as Tab['view'],
    mode: 'web',
    displayUrl: 'https://accounts.google.com/',
    pubkey: null,
    service: null,
    security: null,
    failure: null,
    tor: { onionAvailable: false, active: false },
    pendingHttp: null,
    programmatic: false,
    loading: false,
    favicon: null,
    navEpoch: 0,
    audible: false,
    muted: false
  }
}

function fakeInternals(tabs: Tab[]): ShellInternals {
  return {
    deps: { httpPolicies: {}, torGuard: { set: vi.fn() } } as unknown as ShellInternals['deps'],
    syncState: vi.fn(),
    scheduleSessionSave: vi.fn(),
    activateTab: vi.fn(),
    showOnly: vi.fn(),
    applyUrlToTab: vi.fn(),
    openInNewTab: vi.fn(),
    handleInput: vi.fn(),
    hasTab: (tab) => tabs.includes(tab),
    showInsecurePrompt: vi.fn(),
    closeTab: vi.fn((id: string) => {
      const index = tabs.findIndex((tab) => tab.id === id)
      if (index !== -1) tabs.splice(index, 1)
    })
  }
}

describe('wireTab', () => {
  it('closes the tab when its webContents self-destroys (e.g. an SSO popup closing itself)', () => {
    const contents = fakeContents()
    const tab = fakeTab(contents)
    const tabs = [tab]
    const internals = fakeInternals(tabs)

    wireTab(internals, tab)
    contents.emit('destroyed')

    expect(internals.closeTab).toHaveBeenCalledWith('t1')
    expect(tabs).toHaveLength(0)
  })

  it('does not try to close a tab that was already removed', () => {
    const contents = fakeContents()
    const tab = fakeTab(contents)
    const tabs: Tab[] = []
    const internals = fakeInternals(tabs)

    wireTab(internals, tab)
    contents.emit('destroyed')

    expect(internals.closeTab).not.toHaveBeenCalled()
  })

  it('clears the favicon when a new main-frame navigation starts', () => {
    const contents = fakeContents()
    const tab = fakeTab(contents)
    tab.favicon = 'data:image/png;base64,old'
    const internals = fakeInternals([tab])

    wireTab(internals, tab)
    contents.emit('did-start-navigation', {}, 'https://example.com/', false, true)

    expect(tab.favicon).toBeNull()
  })

  it('does not let a favicon fetch from the previous page overwrite a later navigation', async () => {
    const contents = fakeContents()
    const tab = fakeTab(contents)
    const internals = fakeInternals([tab])
    let resolveFetch: (value: string) => void = () => {}
    vi.mocked(fetchFavicon).mockReturnValue(
      new Promise((resolve) => {
        resolveFetch = resolve
      })
    )

    wireTab(internals, tab)
    contents.emit('page-favicon-updated', {}, ['https://example.com/old-favicon.ico'])
    // The user navigates away before the old page's favicon fetch resolves.
    contents.emit('did-start-navigation', {}, 'https://other.example/', false, true)
    resolveFetch('data:image/png;base64,stale')
    await Promise.resolve()
    await Promise.resolve()

    expect(tab.favicon).toBeNull()
  })
})
