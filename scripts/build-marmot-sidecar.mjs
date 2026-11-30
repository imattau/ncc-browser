import { spawn } from 'node:child_process'
import { mkdir, copyFile, chmod } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const platform = process.platform
const arch = process.arch
const executable = platform === 'win32' ? 'ncc-marmot.exe' : 'ncc-marmot'
const target = process.env.NCC_MARMOT_RUST_TARGET
const cargoArgs = ['build', '--release', '-p', 'ncc-marmot']
if (target) cargoArgs.push('--target', target)

const env = { ...process.env }
if (!env.ODIN) {
  const knownOdin = '/tmp/odin-dev-2026-10/odin'
  if (existsSync(knownOdin)) env.ODIN = knownOdin
}
const cargo = spawn('cargo', cargoArgs, { cwd: root, env, stdio: 'inherit' })
const code = await new Promise((resolve, reject) => {
  cargo.once('error', reject)
  cargo.once('exit', (value) => resolve(value ?? 1))
})
if (code !== 0) process.exit(code)

const targetDir = target ? join(root, 'target', target) : join(root, 'target')
const built = join(targetDir, 'release', executable)
const stagedDir = join(root, 'resources', 'ncc-marmot', `${platform}-${arch}`)
await mkdir(stagedDir, { recursive: true })
const staged = join(stagedDir, executable)
await copyFile(built, staged)
if (platform !== 'win32') await chmod(staged, 0o755)
console.log(`Staged MarmotApp sidecar for ${platform}-${arch}`)
