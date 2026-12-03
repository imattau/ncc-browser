import { describe, expect, it } from 'vitest'
import { runInNewContext } from 'node:vm'
import { EXTENSION_SHIM } from '../src/preload/extension-shim'

describe('preload Marmot bridge', () => {
  it('exposes browser identity settings to the extension side panel', async () => {
    const calls: unknown[][] = []
    const context = {
      window: {
        __nccExtensionBridge: {
          id: 'white-noise',
          manifest: {},
          getURL: (path: string) => `chrome-extension://white-noise/${path}`,
          invoke: async (...args: unknown[]) => {
            calls.push(args)
          }
        }
      }
    }
    runInNewContext(EXTENSION_SHIM, context)

    await (context as any).ncc.runtime.openIdentitySettings()

    expect(calls).toEqual([['ncc.identity.open-settings', []]])
  })

  it('forwards account-wide invitation delivery reads through the permission bridge', async () => {
    const calls: unknown[][] = []
    const context = {
      window: {
        __nccExtensionBridge: {
          id: 'white-noise',
          manifest: {},
          getURL: (path: string) => `chrome-extension://white-noise/${path}`,
          invoke: async (...args: unknown[]) => {
            calls.push(args)
            return []
          }
        }
      }
    }
    runInNewContext(EXTENSION_SHIM, context)

    await (context as any).ncc.marmot.allInviteDeliveries('account-ref')

    expect(calls).toEqual([[
      'marmot.all_invite_deliveries',
      [{ account_ref: 'account-ref' }]
    ]])
  })
})
