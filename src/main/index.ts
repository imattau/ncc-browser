import { app } from 'electron'
import { isAbsolute, join, resolve } from 'node:path'
import { createBrowserStack } from './bootstrap/browser'
import { createFoundation } from './bootstrap/foundation'
import {
  installSecondInstance,
  installShutdown,
  installUrlOpener,
  installWindowLifecycle
} from './bootstrap/lifecycle'
import { createRuntime } from './bootstrap/runtime'
import { createServices } from './bootstrap/services'
import { createShellStack } from './bootstrap/shell'
import { createPerfLog } from './perf'
import { registerPrivilegedSchemes } from './schemes'
import { installDefaultUserAgent } from './user-agents'

// Custom schemes must be registered before the app is ready, in a single call.
registerPrivilegedSchemes()


// Electron's Chromium build exposes the FedCM JS surface
// (navigator.credentials.get({ identity })) but never wires up the embedder-side
// delegate that actually serves it, so any site attempting it (e.g. Google Identity
// Services) gets a bare NetworkError instead of a working or absent API. Disabling the
// feature makes those sites fall back to their classic popup/redirect sign-in flow,
// which does work here.
app.commandLine.appendSwitch('disable-features', 'FedCm,FedCmIdPRegistration')

app.setName('Nostr Navigator')
installDefaultUserAgent()
// Keep the profile created by earlier NCC Browser builds across the rename.
// Development/e2e runs can opt into an isolated profile without touching the
// user's normal NCC Browser data directory.
const devUserDataDir = !app.isPackaged ? process.env.NCC_DEV_USER_DATA_DIR?.trim() : undefined
app.setPath(
  'userData',
  devUserDataDir
    ? isAbsolute(devUserDataDir)
      ? devUserDataDir
      : resolve(devUserDataDir)
    : join(app.getPath('appData'), 'NCC Browser')
)

// A separate dev profile can run beside an already-open production browser. This is
// opt-in because two processes must never share a profile directory.
const allowParallelDev = Boolean(
  !app.isPackaged && devUserDataDir && process.env.NCC_DEV_ALLOW_PARALLEL === '1'
)
const gotLock = allowParallelDev || app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
}

const runtime = createRuntime()

// Lifecycle handlers subscribe before `whenReady` so a macOS URL delivered during
// startup is not lost, and so shutdown order matches the service registration order.
installUrlOpener(runtime)
installWindowLifecycle(runtime)
installShutdown(runtime)
installSecondInstance(runtime)

const perf = createPerfLog(process.env.NCC_PERF === '1')
perf.watchStalls()

app.whenReady().then(async () => {
  perf.mark('app ready')
  // Register web schemes and NCC/Nsite links, plus saved-app desktop routes.
  // The user still chooses whether Navigator handles web links.
  for (const scheme of ['http', 'https', 'ncc', 'nsite']) app.setAsDefaultProtocolClient(scheme)
  app.setAsDefaultProtocolClient('nostrnavigator')

  const foundation = await createFoundation(runtime)
  perf.mark('identity and stores ready')
  const browser = await createBrowserStack(runtime, foundation)
  perf.mark('sessions ready')
  const shellStack = createShellStack(runtime, foundation, browser)

  shellStack.shell.window.once('ready-to-show', () => perf.mark('window first paint'))
  createServices(runtime, foundation, browser, shellStack)
  perf.mark('services ready')
})
