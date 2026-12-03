import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'

const root = dirname(fileURLToPath(import.meta.url))
const crate = resolve(root, 'marmot-wasm')

execFileSync('wasm-pack', [
  'build',
  '--target', 'web',
  '--release',
  ...(process.env.WASM_PACK_WASM_OPT === '0' ? ['--no-opt'] : []),
  '--out-dir', 'pkg',
  '--out-name', 'marmot_wasm'
], {
  cwd: crate,
  stdio: 'inherit',
  env: {
    ...process.env,
    CC_wasm32_unknown_unknown: process.env.CC_wasm32_unknown_unknown || 'clang'
  }
})
