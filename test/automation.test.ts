import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { McpHandler } from '../src/main/automation/mcp'
import { AutomationServer, type ServerAgent } from '../src/main/automation/server'
import { ApprovalGate, ApprovalPendingError } from '../src/main/automation/gate'
import { siteOf } from '../src/main/automation/site'
import { TOOLS } from '../src/main/automation/tools'
import type {
  AutomationContents,
  AutomationGate,
  AutomationHost,
  PendingDialogInfo
} from '../src/main/automation/types'
import type { SignerDecision } from '../src/shared/types'

const allowAll: AutomationGate = { authorize: async () => true }

function fakeHost() {
  const calls: string[] = []
  let dialogState: PendingDialogInfo | null = null
  const contents: AutomationContents = {
    evaluate: async (code) => {
      calls.push('eval')
      return code.includes('getBoundingClientRect') || code.includes('__nccTopRect')
        ? { x: 10, y: 20 }
        : { ok: true }
    },
    screenshot: async () => Buffer.from('png'),
    click: async (x, y) => void calls.push(`click ${x},${y}`),
    setInputFiles: async (paths, inputId) => void calls.push(`files ${inputId ?? ''} ${paths.join(',')}`),
    hover: async () => undefined,
    insertText: async (t) => void calls.push(`type ${t}`),
    pressKey: async (k) => void calls.push(`key ${k}`),
    diagnostics: () => [],
    armDialogs: () => void calls.push('arm'),
    pendingDialog: () => dialogState,
    resolveDialog: (accept, promptText) => {
      if (!dialogState) return false
      dialogState = null
      calls.push(`dialog ${accept} ${promptText ?? ''}`.trim())
      return true
    }
  }
  const host: AutomationHost = {
    listTabs: () => [{ tabId: 't1', url: 'https://example.com/', title: 'Example', active: true }],
    newTab: () => 't2',
    closeTab: () => undefined,
    selectTab: (id) => void calls.push(`select ${id}`),
    navigate: async () => undefined,
    history: async () => undefined,
    contents: (id) => (id === 't1' ? contents : null),
    tagAgentTab: (tabId, agentId) => void calls.push(`tag ${tabId} ${agentId}`)
  }
  return { host, calls, contents, setDialog: (dialog: PendingDialogInfo | null) => (dialogState = dialog) }
}

const rpc = (method: string, params?: unknown, id = 1) => ({ jsonrpc: '2.0', id, method, params })

describe('McpHandler', () => {
  const info = { name: 'test', version: '0' }

  it('initialises and lists tools', async () => {
    const handler = new McpHandler(fakeHost().host, allowAll, info)
    const init = await handler.handle(rpc('initialize', { protocolVersion: '2025-03-26' }))
    expect((init?.result as { protocolVersion: string }).protocolVersion).toBe('2025-03-26')
    const list = await handler.handle(rpc('tools/list'))
    const names = (list?.result as { tools: Array<{ name: string }> }).tools.map((t) => t.name)
    expect(names).toEqual(expect.arrayContaining(['tabs_list', 'screenshot', 'click', 'type']))
    expect(names).toContain('whoami')
    expect(names).toContain('batch')
  })

  it('reports the identity belonging to this authenticated agent connection', async () => {
    const agentGate = {
      ...allowAll,
      agentId: 'agent-one',
      identity: () => ({
        agentId: 'agent-one',
        pubkey: 'a'.repeat(64),
        npub: 'npub1agentone'
      })
    }
    const handler = new McpHandler(fakeHost().host, allowAll, info)
    const reply = await handler.handle(
      rpc('tools/call', { name: 'whoami', arguments: {} }),
      agentGate
    )
    const result = reply?.result as { content: Array<{ text: string }> }
    expect(JSON.parse(result.content[0]!.text)).toEqual({
      agentId: 'agent-one',
      pubkey: 'a'.repeat(64),
      npub: 'npub1agentone'
    })
    expect(result.content[0]!.text).not.toMatch(/nsec|secret/i)
  })

  it('reads the active extension panel under browser-development access', async () => {
    const { host, calls, contents } = fakeHost()
    host.chromeContents = () => contents
    host.extensionPanelContents = () => ({
      ...contents,
      evaluate: async (code) => {
        calls.push('panel eval')
        return code === 'location.href'
          ? 'ncc-ext://white-noise/panel.html'
          : { url: 'ncc-ext://white-noise/panel.html', elements: [] }
      }
    })
    const sites: string[] = []
    const gate: AutomationGate = { authorize: async (site) => { sites.push(site); return true } }
    const handler = new McpHandler(host, allowAll, info)
    const reply = await handler.handle(
      rpc('tools/call', { name: 'extension_panel_read_page', arguments: {} }),
      gate
    )
    const result = reply?.result as { content: Array<{ text: string }> }
    expect(sites).toEqual(['browser://development'])
    expect(JSON.parse(result.content[0]!.text)).toMatchObject({
      url: 'ncc-ext://white-noise/panel.html',
      elements: []
    })
    expect(calls).toContain('panel eval')
  })

  it('inspects extension message layout without returning message text', async () => {
    const { host, contents } = fakeHost()
    host.chromeContents = () => contents
    const layout = {
      viewport: { width: 380, height: 552 },
      transcript: { display: 'flex', flexDirection: 'column', rect: { x: 0, y: 90, width: 380, height: 400 } },
      messages: [
        { className: ['received-message'], alignSelf: 'flex-start', backgroundColor: 'rgb(32, 32, 32)', rect: { x: 16, y: 110, width: 220, height: 60 } },
        { className: ['own-message'], alignSelf: 'flex-end', backgroundColor: 'rgb(38, 38, 38)', rect: { x: 144, y: 180, width: 220, height: 60 } }
      ]
    }
    let inspectedScript = ''
    host.extensionPanelContents = () => ({
      ...contents,
      evaluate: async code => {
        inspectedScript = code
        return code === 'location.href' ? 'ncc-ext://white-noise/panel.html' : layout
      }
    })
    const sites: string[] = []
    const gate: AutomationGate = { authorize: async (site) => { sites.push(site); return true } }
    const handler = new McpHandler(host, allowAll, { name: 'test', version: '0' })
    const reply = await handler.handle(
      rpc('tools/call', { name: 'extension_panel_inspect_layout', arguments: {} }), gate
    )
    const result = reply?.result as { content: Array<{ text: string }> }
    expect(sites).toEqual(['browser://development'])
    expect(inspectedScript).toContain("querySelectorAll('#messageList .message-bubble')")
    expect(inspectedScript).not.toContain('textContent')
    expect(JSON.parse(result.content[0]!.text)).toEqual(layout)
  })

  it('reads extension-panel text and diagnostics only under browser-development access', async () => {
    const { host, contents } = fakeHost()
    host.chromeContents = () => contents
    host.extensionPanelContents = () => ({
      ...contents,
      evaluate: async (code) => code === 'location.href'
        ? 'ncc-ext://white-noise/panel.html'
        : { url: 'ncc-ext://white-noise/panel.html', title: 'White Noise', text: 'Test message' },
      diagnostics: () => [{ kind: 'console', level: 'info', message: 'panel ready', time: 'now', url: 'ncc-ext://white-noise/panel.html' }]
    })
    const sites: string[] = []
    const gate: AutomationGate = { authorize: async (site) => { sites.push(site); return true } }
    const handler = new McpHandler(host, allowAll, info)
    const page = await handler.handle(
      rpc('tools/call', { name: 'extension_panel_get_page_text', arguments: {} }), gate
    )
    const logs = await handler.handle(
      rpc('tools/call', { name: 'extension_panel_get_console_logs', arguments: {} }), gate
    )
    expect(sites).toEqual(['browser://development', 'browser://development'])
    expect(JSON.parse((page?.result as { content: Array<{ text: string }> }).content[0]!.text).text).toBe('Test message')
    expect(JSON.parse((logs?.result as { content: Array<{ text: string }> }).content[0]!.text)[0].message).toBe('panel ready')
  })

  it('captures the active extension panel only after verifying its scheme', async () => {
    const { host, contents } = fakeHost()
    host.chromeContents = () => contents
    host.extensionPanelContents = () => ({
      ...contents,
      evaluate: async (code) => code === 'location.href' ? 'ncc-ext://white-noise/panel.html' : { ok: true }
    })
    const handler = new McpHandler(host, allowAll, info)
    const reply = await handler.handle(
      rpc('tools/call', { name: 'extension_panel_screenshot', arguments: {} })
    )
    const result = reply?.result as { content: Array<{ type: string; data?: string }> }
    expect(result.content[0]).toMatchObject({ type: 'image', data: Buffer.from('png').toString('base64') })
  })

  it('refuses to inspect or capture a non-extension side panel', async () => {
    const { host, contents, calls } = fakeHost()
    host.chromeContents = () => contents
    host.extensionPanelContents = () => ({
      ...contents,
      evaluate: async () => 'https://example.com/',
      screenshot: async () => { calls.push('panel screenshot'); return Buffer.from('png') }
    })
    const handler = new McpHandler(host, allowAll, info)
    const reply = await handler.handle(
      rpc('tools/call', { name: 'extension_panel_screenshot', arguments: {} })
    )
    const result = reply?.result as { content: Array<{ text: string }>; isError?: boolean }
    expect(result.isError).toBe(true)
    expect(result.content[0]!.text).toContain('not an extension page')
    expect(calls).not.toContain('panel screenshot')
  })

  it('clicks only within the active extension panel after browser-development access', async () => {
    const { host, calls, contents } = fakeHost()
    host.chromeContents = () => contents
    host.extensionPanelContents = () => ({
      ...contents,
      evaluate: async (code) => code === 'location.href' ? 'ncc-ext://white-noise/panel.html' : { ok: true }
    })
    const sites: string[] = []
    const gate: AutomationGate = { authorize: async (site) => { sites.push(site); return true } }
    const handler = new McpHandler(host, allowAll, info)
    await handler.handle(
      rpc('tools/call', {
        name: 'extension_panel_click',
        arguments: { x: 24, y: 90 }
      }),
      gate
    )
    expect(sites).toEqual(['browser://development'])
    expect(calls).toContain('click 24,90')
  })

  it('activates extension panel refs through their DOM target instead of stale screen coordinates', async () => {
    const { host, calls } = fakeHost()
    host.chromeContents = () => fakeHost().contents
    host.extensionPanelContents = () => ({
      ...fakeHost().contents,
      evaluate: async (code) => {
        calls.push(`panel eval ${code}`)
        return code === 'location.href' ? 'ncc-ext://white-noise/panel.html' : true
      }
    })
    const handler = new McpHandler(host, allowAll, info)
    const reply = await handler.handle(
      rpc('tools/call', {
        name: 'extension_panel_click',
        arguments: { ref: 'e4' }
      })
    )
    const result = reply?.result as { isError?: boolean; content: Array<{ text: string }> }
    expect(result.isError).not.toBe(true)
    expect(calls.some((call) => call.includes("refs.get(\"e4\")") && call.includes('el.click()'))).toBe(true)
    expect(calls.some((call) => call.startsWith('click '))).toBe(false)
  })

  it('reports and resolves extension panel dialogs without evaluating the blocked page', async () => {
    const { host, calls, contents } = fakeHost()
    let panelDialog: PendingDialogInfo | null = {
      type: 'confirm',
      message: 'Continue with a single-device setup?',
      defaultValue: null
    }
    host.chromeContents = () => contents
    host.extensionPanelContents = () => ({
      ...contents,
      evaluate: async () => { calls.push('blocked page eval'); throw new Error('dialog blocks page eval') },
      armDialogs: () => { calls.push('panel arm') },
      pendingDialog: () => panelDialog,
      resolveDialog: (accept) => {
        if (!panelDialog) return false
        panelDialog = null
        calls.push(`panel dialog ${accept}`)
        return true
      }
    })
    const handler = new McpHandler(host, allowAll, info)
    const status = await handler.handle(rpc('tools/call', { name: 'extension_panel_dialog_status', arguments: {} }))
    expect(JSON.parse((status?.result as { content: Array<{ text: string }> }).content[0]!.text)).toEqual({ dialog: {
      type: 'confirm', message: 'Continue with a single-device setup?', defaultValue: null
    } })
    const answered = await handler.handle(rpc('tools/call', {
      name: 'extension_panel_handle_dialog', arguments: { accept: true }
    }))
    expect((answered?.result as { content: Array<{ text: string }> }).content[0]!.text).toBe('answered')
    expect(calls).not.toContain('blocked page eval')
    expect(calls).toContain('panel dialog true')
  })

  it('types into a fresh extension-panel ref and can clear its previous value', async () => {
    const { host, calls, contents } = fakeHost()
    host.chromeContents = () => contents
    host.extensionPanelContents = () => ({
      ...contents,
      evaluate: async (code) => {
        calls.push(`panel eval ${code}`)
        return code === 'location.href' ? 'ncc-ext://white-noise/panel.html' : true
      }
    })
    const handler = new McpHandler(host, allowAll, info)
    const reply = await handler.handle(
      rpc('tools/call', {
        name: 'extension_panel_type',
        arguments: { ref: 'e13', text: 'npub1test', clear: true }
      })
    )
    const result = reply?.result as { content: Array<{ text: string }> }
    expect(result.content[0]!.text).toBe('typed 9 characters')
    expect(calls.some((call) => call.startsWith('panel eval') && call.includes('__nccAuto.refs.get("e13")') && call.includes('select()'))).toBe(true)
    expect(calls).toContain('type npub1test')
  })

  it('uploads explicit absolute local paths only through the active extension panel', async () => {
    const { host, calls, contents } = fakeHost()
    host.chromeContents = () => contents
    host.extensionPanelContents = () => ({
      ...contents,
      evaluate: async (code) => code === 'location.href' ? 'ncc-ext://white-noise/panel.html' : { ok: true }
    })
    const sites: string[] = []
    const gate: AutomationGate = { authorize: async (site) => { sites.push(site); return true } }
    const handler = new McpHandler(host, allowAll, info)
    await handler.handle(
      rpc('tools/call', {
        name: 'extension_panel_upload_files',
        arguments: { paths: ['/tmp/white-noise-qa.png'], inputId: 'attachmentInput' }
      }),
      gate
    )
    expect(sites).toEqual(['browser://development'])
    expect(calls).toContain('files attachmentInput /tmp/white-noise-qa.png')
  })

  it('fails closed when the connection has no configured identity', async () => {
    const handler = new McpHandler(fakeHost().host, allowAll, info)
    const reply = await handler.handle(
      rpc('tools/call', { name: 'whoami', arguments: {} })
    )
    expect((reply?.result as { isError?: boolean }).isError).toBe(true)
  })

  it('runs batch calls in order and stops on the first error', async () => {
    const { host, calls } = fakeHost()
    const handler = new McpHandler(host, allowAll, info)
    const reply = await handler.handle(
      rpc('tools/call', {
        name: 'batch',
        arguments: {
          calls: [
            { name: 'click', arguments: { x: 5, y: 6 } },
            { name: 'click', arguments: {} },
            { name: 'type', arguments: { text: 'should not run' } }
          ]
        }
      })
    )
    const result = reply?.result as { isError?: boolean; content: Array<{ text: string }> }
    expect(result.isError).toBe(true)
    const entries = JSON.parse(result.content[0]!.text) as Array<{ name: string; result: { isError?: boolean } }>
    expect(entries.map((entry) => entry.name)).toEqual(['click', 'click'])
    expect(entries[1]?.result.isError).toBe(true)
    expect(calls).toContain('click 5,6')
    expect(calls).not.toContain('type should not run')
  })

  it('treats notifications as one-way', async () => {
    const handler = new McpHandler(fakeHost().host, allowAll, info)
    expect(await handler.handle({ jsonrpc: '2.0', method: 'notifications/initialized' })).toBeNull()
  })

  it('runs click by coordinates and by ref', async () => {
    const { host, calls } = fakeHost()
    const handler = new McpHandler(host, allowAll, info)
    await handler.handle(rpc('tools/call', { name: 'click', arguments: { x: 5, y: 6 } }))
    await handler.handle(rpc('tools/call', { name: 'click', arguments: { ref: 'e1' } }))
    expect(calls).toContain('click 5,6')
    expect(calls).toContain('click 10,20')
  })

  it('surfaces a read_page truncation flag unchanged', async () => {
    const base = fakeHost()
    const host: AutomationHost = {
      ...base.host,
      contents: (id) =>
        id === 't1'
          ? {
              ...base.host.contents('t1')!,
              evaluate: async () => ({
                url: 'https://example.com/',
                title: 'Example',
                viewport: { width: 100, height: 100 },
                elements: new Array(250).fill({ ref: 'e1', tag: 'button', name: '' }),
                truncated: true,
                total: 300
              })
            }
          : null
    }
    const handler = new McpHandler(host, allowAll, info)
    const reply = await handler.handle(rpc('tools/call', { name: 'read_page', arguments: {} }))
    const payload = JSON.parse(
      (reply?.result as { content: Array<{ text: string }> }).content[0]!.text
    ) as { truncated: boolean; total: number; elements: unknown[] }
    expect(payload.truncated).toBe(true)
    expect(payload.total).toBe(300)
    expect(payload.elements).toHaveLength(250)
  })

  it('sets a select element by value or visible text', async () => {
    const base = fakeHost()
    const host: AutomationHost = {
      ...base.host,
      contents: (id) =>
        id === 't1'
          ? {
              ...base.host.contents('t1')!,
              evaluate: async () => ({ ok: true, value: 'b', label: 'Beta' })
            }
          : null
    }
    const handler = new McpHandler(host, allowAll, info)
    const reply = await handler.handle(
      rpc('tools/call', { name: 'select_option', arguments: { ref: 'e1', value: 'Beta' } })
    )
    const result = reply?.result as { content: Array<{ text: string }>; isError?: boolean }
    expect(result.isError).toBeUndefined()
    expect(JSON.parse(result.content[0]!.text)).toEqual({ ok: true, value: 'b', label: 'Beta' })
  })

  it('fails select_option when no option matches', async () => {
    const base = fakeHost()
    const host: AutomationHost = {
      ...base.host,
      contents: (id) =>
        id === 't1'
          ? { ...base.host.contents('t1')!, evaluate: async () => ({ ok: false, reason: 'no-such-option' }) }
          : null
    }
    const handler = new McpHandler(host, allowAll, info)
    const reply = await handler.handle(
      rpc('tools/call', { name: 'select_option', arguments: { ref: 'e1', value: 'nope' } })
    )
    const result = reply?.result as { isError?: boolean; content: Array<{ text: string }> }
    expect(result.isError).toBe(true)
    expect(result.content[0]?.text).toContain('No option matches')
  })

  it('waits for a condition to become true before timing out', async () => {
    const base = fakeHost()
    let attempts = 0
    const host: AutomationHost = {
      ...base.host,
      contents: (id) =>
        id === 't1'
          ? {
              ...base.host.contents('t1')!,
              evaluate: async () => {
                attempts++
                return attempts >= 3
              }
            }
          : null
    }
    const handler = new McpHandler(host, allowAll, info)
    const reply = await handler.handle(
      rpc('tools/call', { name: 'wait_for', arguments: { selector: '.ready', timeoutMs: 5000 } })
    )
    const result = reply?.result as { content: Array<{ text: string }> }
    expect(JSON.parse(result.content[0]!.text)).toEqual({ met: true })
  })

  it('reports wait_for timing out instead of failing the call', async () => {
    const base = fakeHost()
    const host: AutomationHost = {
      ...base.host,
      contents: (id) => (id === 't1' ? { ...base.host.contents('t1')!, evaluate: async () => false } : null)
    }
    const handler = new McpHandler(host, allowAll, info)
    const reply = await handler.handle(
      rpc('tools/call', { name: 'wait_for', arguments: { text: 'done', timeoutMs: 300 } })
    )
    const result = reply?.result as { isError?: boolean; content: Array<{ text: string }> }
    expect(result.isError).toBeUndefined()
    expect(JSON.parse(result.content[0]!.text)).toEqual({ met: false })
  })

  it('rejects wait_for with more than one predicate', async () => {
    const handler = new McpHandler(fakeHost().host, allowAll, info)
    const reply = await handler.handle(
      rpc('tools/call', { name: 'wait_for', arguments: { selector: 'a', text: 'b' } })
    )
    const result = reply?.result as { isError?: boolean; content: Array<{ text: string }> }
    expect(result.isError).toBe(true)
  })

  it('reports and answers a pending dialog', async () => {
    const { host, calls, setDialog } = fakeHost()
    const handler = new McpHandler(host, allowAll, info)
    setDialog({ type: 'confirm', message: 'Sure?', defaultValue: null })
    const status = await handler.handle(rpc('tools/call', { name: 'dialog_status', arguments: {} }))
    const statusResult = status?.result as { content: Array<{ text: string }> }
    expect(JSON.parse(statusResult.content[0]!.text)).toEqual({
      dialog: { type: 'confirm', message: 'Sure?', defaultValue: null }
    })

    const answer = await handler.handle(
      rpc('tools/call', { name: 'handle_dialog', arguments: { accept: true } })
    )
    expect((answer?.result as { isError?: boolean }).isError).toBeUndefined()
    expect(calls).toContain('dialog true')

    const again = await handler.handle(
      rpc('tools/call', { name: 'handle_dialog', arguments: { accept: false } })
    )
    expect((again?.result as { isError?: boolean }).isError).toBe(true)
  })

  it('returns screenshots as image content', async () => {
    const handler = new McpHandler(fakeHost().host, allowAll, info)
    const reply = await handler.handle(rpc('tools/call', { name: 'screenshot', arguments: {} }))
    const content = (reply?.result as { content: Array<{ type: string; data: string }> }).content
    expect(content[0]?.type).toBe('image')
    expect(Buffer.from(content[0]!.data, 'base64').toString()).toBe('png')
  })

  it('returns console diagnostics for the granted site only', async () => {
    const base = fakeHost()
    const contents = base.host.contents('t1')!
    const host: AutomationHost = {
      ...base.host,
      contents: (id) =>
        id === 't1'
          ? {
              ...contents,
              diagnostics: () => [
                { time: 't', kind: 'console', level: 'error', message: 'own', url: '', line: 1 },
                {
                  time: 't',
                  kind: 'console',
                  level: 'error',
                  message: 'same',
                  url: 'https://example.com/app.js',
                  line: 2
                },
                {
                  time: 't',
                  kind: 'console',
                  level: 'error',
                  message: 'other',
                  url: 'https://other.example/x.js',
                  line: 3
                }
              ]
            }
          : null
    }
    const handler = new McpHandler(host, allowAll, info)
    const reply = await handler.handle(
      rpc('tools/call', { name: 'get_console_logs', arguments: { limit: 10 } })
    )
    const text = (reply?.result as { content: Array<{ text: string }> }).content[0]!.text
    expect(text).toContain('own')
    expect(text).toContain('same')
    expect(text).not.toContain('other')
  })

  it('refuses unknown tabs and unknown tools', async () => {
    const handler = new McpHandler(fakeHost().host, allowAll, info)
    const bad = await handler.handle(
      rpc('tools/call', { name: 'get_page_text', arguments: { tabId: 'private-1' } })
    )
    expect((bad?.result as { isError?: boolean }).isError).toBe(true)
    const unknown = await handler.handle(rpc('tools/call', { name: 'nope' }))
    expect(unknown?.error?.code).toBe(-32602)
  })
})

describe('AutomationServer', () => {
  let server: AutomationServer | null = null
  afterEach(() => server?.stop())

  async function boot(agentCount = 1) {
    const infoFile = join(mkdtempSync(join(tmpdir(), 'ncc-auto-')), 'automation.json')
    const agents: ServerAgent[] = Array.from({ length: agentCount }, (_, index) => ({
      id: `a${index}`,
      nsec: `nsec${index}`,
      gate: allowAll
    }))
    server = new AutomationServer({ host: fakeHost().host, version: '0', infoFile, agents: () => agents })
    const url = await server.start()
    return { url, agents }
  }

  const post = (url: string, headers: Record<string, string>) =>
    fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(rpc('tools/list'))
    })

  it('requires a matching bearer token, looked up across agents', async () => {
    const { url, agents } = await boot(2)
    expect((await post(url, {})).status).toBe(401)
    expect((await post(url, { authorization: 'Bearer wrong' })).status).toBe(401)
    const first = await post(url, { authorization: `Bearer ${agents[0]!.nsec}` })
    expect(first.status).toBe(200)
    const second = await post(url, { authorization: `Bearer ${agents[1]!.nsec}` })
    expect(second.status).toBe(200)
  })

  it('rejects browser-originated requests', async () => {
    const { url, agents } = await boot()
    const res = await post(url, {
      authorization: `Bearer ${agents[0]!.nsec}`,
      origin: 'https://evil.example'
    })
    expect(res.status).toBe(403)
  })

  it('scopes tool calls to the authenticated agent\'s own gate', async () => {
    const seen: string[] = []
    const gateFor = (label: string): AutomationGate => ({
      authorize: async (site) => {
        seen.push(`${label}:${site}`)
        return true
      }
    })
    const infoFile = join(mkdtempSync(join(tmpdir(), 'ncc-auto-')), 'automation.json')
    server = new AutomationServer({
      host: fakeHost().host,
      version: '0',
      infoFile,
      agents: () => [
        { id: 'a', nsec: 'nsec-a', gate: gateFor('a') },
        { id: 'b', nsec: 'nsec-b', gate: gateFor('b') }
      ]
    })
    const url = await server.start()
    await post(url, { authorization: 'Bearer nsec-a' })
    // tools/list does not call the gate; use a tool that does.
    await fetch(url, {
      method: 'POST',
      headers: { authorization: 'Bearer nsec-b', 'content-type': 'application/json' },
      body: JSON.stringify(rpc('tools/call', { name: 'click', arguments: { x: 1, y: 1 } }))
    })
    expect(seen).toEqual(['b:https://example.com'])
  })
})

const NPUB = 'npub1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqhs2n3v'

describe('siteOf', () => {
  it('reduces addresses to the unit a user grants', () => {
    expect(siteOf('https://example.com/a/b?q=1')).toBe('https://example.com')
    expect(siteOf('example.com/x')).toBe('https://example.com')
    expect(siteOf(`ncc://${NPUB}/web/docs`)).toBe(`ncc://${NPUB}/web`)
    expect(siteOf(`nsite://${NPUB}/`)).toBe(`nsite://${NPUB}`)
  })

  it('reduces the host form the content view loads to the same service', () => {
    expect(siteOf(`ncc://${NPUB}.web/assets/app.js`)).toBe(`ncc://${NPUB}/web`)
    expect(siteOf(`ncc://${NPUB}.web/`)).toBe(`ncc://${NPUB}/web`)
    expect(siteOf(`ncc://${NPUB}.other/docs`)).toBe(`ncc://${NPUB}/other`)
    expect(siteOf(`nsite://${NPUB}.blog/assets/app.js`)).toBe(`nsite://${NPUB}/blog`)
    expect(siteOf(`nsite://${NPUB}.blog/`)).toBe(`nsite://${NPUB}/blog`)
  })

  it('keeps one service on either form comparable', () => {
    expect(siteOf(`ncc://${NPUB}.web/assets/x.js`)).toBe(siteOf(`ncc://${NPUB}/web/`))
    expect(siteOf(`nsite://${NPUB}.blog/index.html`)).toBe(siteOf(`nsite://${NPUB}/blog/`))
  })
})

describe('ApprovalGate', () => {
  function gate(decide: (n: number) => SignerDecision) {
    let asked = 0
    const requests: Array<{ kind?: string; service: string }> = []
    const instance = new ApprovalGate({
      request: async (request) => {
        requests.push(request)
        return decide(++asked)
      }
    })
    return { instance, requests, count: () => asked }
  }

  it('asks once per site when remembered for the session', async () => {
    const { instance, requests, count } = gate(() => ({ allow: true, remember: true }))
    expect(await instance.authorize('https://a.test', 'click')).toBe(true)
    expect(await instance.authorize('https://a.test', 'type')).toBe(true)
    expect(count()).toBe(1)
    expect(requests[0]?.kind).toBe('automation')
    await instance.authorize('https://b.test', 'click')
    expect(count()).toBe(2)
  })

  it('does not remember a plain allow or a denial', async () => {
    const once = gate(() => ({ allow: true, remember: false }))
    await once.instance.authorize('https://a.test', 'click')
    await once.instance.authorize('https://a.test', 'click')
    expect(once.count()).toBe(2)

    const denied = gate(() => ({ allow: false, remember: true }))
    expect(await denied.instance.authorize('https://a.test', 'click')).toBe(false)
    expect(await denied.instance.authorize('https://a.test', 'click')).toBe(false)
    expect(denied.count()).toBe(2)
  })

  it('shares one prompt between concurrent calls', async () => {
    const { instance, count } = gate(() => ({ allow: true, remember: false }))
    await Promise.all([
      instance.authorize('https://a.test', 'click'),
      instance.authorize('https://a.test', 'type')
    ])
    expect(count()).toBe(1)
  })

  it('reports a still-open prompt instead of blocking, and lists it', async () => {
    let answer: (decision: SignerDecision) => void = () => undefined
    const instance = new ApprovalGate(
      { request: () => new Promise<SignerDecision>((resolve) => (answer = resolve)) },
      { waitMs: 10, now: () => 1000 }
    )
    await expect(instance.authorize('https://a.test', 'navigate')).rejects.toBeInstanceOf(
      ApprovalPendingError
    )
    expect(instance.pending()).toEqual([{ site: 'https://a.test', action: 'navigate', since: 1000 }])

    // The same prompt is reused on a repeat call, and the user's answer is honoured.
    const repeat = instance.authorize('https://a.test', 'navigate')
    answer({ allow: true, remember: true })
    expect(await repeat).toBe(true)
    expect(instance.pending()).toEqual([])
    expect(instance.grants()).toEqual(['https://a.test'])
  })

  it('exposes status and revoke tools that cannot grant access', async () => {
    const real = new ApprovalGate(
      { request: async () => ({ allow: true, remember: true }) },
      { waitMs: 0 }
    )
    await real.authorize('https://a.test', 'click')
    const handler = new McpHandler(fakeHost().host, real, { name: 't', version: '0' })
    const call = async (name: string, args: Record<string, unknown> = {}) =>
      (await handler.handle(rpc('tools/call', { name, arguments: args })))?.result as {
        isError?: boolean
        content: Array<{ text: string }>
      }

    const status = await call('approvals_status')
    expect(JSON.parse(status.content[0]!.text).allowedForSession).toEqual(['https://a.test'])
    expect((await call('approvals_revoke', { site: 'https://never.test' })).isError).toBe(true)
    expect((await call('approvals_revoke', { site: 'https://a.test' })).isError).toBeUndefined()
    expect(real.grants()).toEqual([])

    const names = TOOLS.map((tool) => tool.name)
    expect(names.some((name) => /approve|allow|grant/i.test(name))).toBe(false)
  })

  it('blocks tool calls when the gate denies', async () => {
    const handler = new McpHandler(fakeHost().host, { authorize: async () => false }, {
      name: 't',
      version: '0'
    })
    const reply = await handler.handle(rpc('tools/call', { name: 'click', arguments: { x: 1, y: 1 } }))
    const result = reply?.result as { isError?: boolean; content: Array<{ text: string }> }
    expect(result.isError).toBe(true)
    expect(result.content[0]?.text).toContain('did not allow')
  })

  it('tracks sign-in grants independently of browsing grants', async () => {
    const requests: Array<{ kind?: string; identity: string | null }> = []
    const instance = new ApprovalGate(
      {
        request: async (request) => {
          requests.push({ kind: request.kind, identity: request.identity })
          return { allow: true, remember: true }
        }
      },
      { agentId: 'a1', npub: 'npub1agent' }
    )
    expect(instance.agentId).toBe('a1')

    expect(await instance.authorizeSign('https://a.test', 'getPublicKey')).toBe(true)
    expect(instance.signGrants()).toEqual(['https://a.test'])
    // Signing in to a site grants nothing about browsing it, and vice versa.
    expect(instance.grants()).toEqual([])
    await instance.authorize('https://a.test', 'click')
    expect(instance.grants()).toEqual(['https://a.test'])

    expect(requests[0]?.kind).toBe('automation-signer')
    expect(requests[0]?.identity).toBe('npub1agent')
    expect(requests[1]?.kind).toBe('automation')
    expect(requests[1]?.identity).toBeNull()

    instance.revokeSign('https://a.test')
    expect(instance.signGrants()).toEqual([])
    expect(instance.grants()).toEqual(['https://a.test'])
  })
})

describe('tab_new', () => {
  it("tags the new tab with the calling agent's id, when it has one", async () => {
    const { host, calls } = fakeHost()
    const agentGate: AutomationGate = { agentId: 'a1', authorize: async () => true }
    const handler = new McpHandler(host, agentGate, { name: 't', version: '0' })
    await handler.handle(rpc('tools/call', { name: 'tab_new', arguments: {} }))
    expect(calls).toContain('tag t2 a1')
  })

  it('tags nothing for a gate with no owning agent', async () => {
    const { host, calls } = fakeHost()
    const handler = new McpHandler(host, allowAll, { name: 't', version: '0' })
    await handler.handle(rpc('tools/call', { name: 'tab_new', arguments: {} }))
    expect(calls.some((entry) => entry.startsWith('tag '))).toBe(false)
  })
})

describe('createAgentSigner', () => {
  it('signs and encrypts as the decoded identity', async () => {
    const { createAgentSigner } = await import('../src/main/automation/agent-signer')
    const { generateSecretKey, getPublicKey, nip19, verifyEvent } = await import('nostr-tools')
    const secret = generateSecretKey()
    const signer = createAgentSigner(nip19.nsecEncode(secret))

    expect(signer.getPublicKey()).toBe(getPublicKey(secret))

    const event = signer.signEvent({ kind: 1, created_at: 1700000000, tags: [], content: 'hi' })
    expect(verifyEvent(event)).toBe(true)
    expect(event.pubkey).toBe(getPublicKey(secret))

    const peer = getPublicKey(generateSecretKey())
    const ciphertext = signer.nip44Encrypt(peer, 'secret message')
    expect(ciphertext).not.toContain('secret message')
  })
})

describe('agent-tabs', () => {
  it('tags a tab and looks the tag back up by the same object', async () => {
    const { tagTab, agentIdForContents } = await import('../src/main/automation/agent-tabs')
    const fakeContents = {} as import('electron').WebContents
    const otherContents = {} as import('electron').WebContents
    expect(agentIdForContents(fakeContents)).toBeNull()
    tagTab(fakeContents, 'a1')
    expect(agentIdForContents(fakeContents)).toBe('a1')
    expect(agentIdForContents(otherContents)).toBeNull()
  })
})

describe('keyEvents', () => {
  it('sends a char event for Enter so forms submit', async () => {
    const { keyEvents } = await import('../src/main/automation/key-events')
    expect(keyEvents('Enter', [])).toEqual([
      { type: 'keyDown', keyCode: 'Enter' },
      { type: 'char', keyCode: '\r' },
      { type: 'keyUp', keyCode: 'Enter' }
    ])
    expect(keyEvents('a', []).map((e) => e.type)).toEqual(['keyDown', 'char', 'keyUp'])
    expect(keyEvents('Escape', []).map((e) => e.type)).toEqual(['keyDown', 'keyUp'])
    expect(keyEvents('a', ['control']).map((e) => e.type)).toEqual(['keyDown', 'keyUp'])
  })
})
