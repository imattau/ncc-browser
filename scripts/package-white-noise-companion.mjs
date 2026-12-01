import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'
import { execFileSync } from 'node:child_process'
import { runNpm } from './npm-runner.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const source = join(root, 'extensions/white-noise-prototype')
const version = JSON.parse(readFileSync(join(source, 'manifest.json'), 'utf8')).version
const output = resolve(process.argv[2] ?? join(root, `extensions/white-noise-companion-${version}.nccx`))
const stage = mkdtempSync(join(tmpdir(), 'ncc-white-noise-companion-'))
const runtimeFiles = ['manifest.json', 'icon.svg', 'panel.css', 'mobile-ui.css', 'panel.html', 'panel.js', 'account-discovery-relays.js', 'clipboard-files.js', 'timeline-presentation.js', 'profile-cache.js', 'marmot-app-session.js', 'invite-input.js', 'invite-outcome.js', 'profile-search.js']
const wasmRuntimeFiles = ['marmot_wasm.js', 'marmot_wasm_bg.wasm']
const cli = join(root, 'packages/extension-sdk/bin/ncc-ext.mjs')

try {
  runNpm(source, ['run', 'build'])
  runNpm(source, ['run', 'build:wasm'])
  runNpm(source, ['run', 'test:wasm-codecs'])
  const bundleAssets = JSON.parse(readFileSync(join(source, 'bundle-assets.json'), 'utf8'))
  for (const file of [...runtimeFiles, ...bundleAssets]) {
    const destination = join(stage, file)
    mkdirSync(dirname(destination), { recursive: true })
    cpSync(join(source, file), destination)
  }
  const wasmStage = join(stage, 'marmot-wasm')
  mkdirSync(wasmStage, { recursive: true })
  for (const file of wasmRuntimeFiles) {
    cpSync(join(source, 'marmot-wasm/pkg', file), join(wasmStage, file))
  }
  mkdirSync(dirname(output), { recursive: true })
  execFileSync(process.execPath, [cli, 'validate', stage], { cwd: root, stdio: 'inherit' })
  execFileSync(process.execPath, [cli, 'pack', stage, output], { cwd: root, stdio: 'inherit' })
} finally {
  rmSync(stage, { recursive: true, force: true })
}

console.log(`Prepared ${basename(output)}`)
