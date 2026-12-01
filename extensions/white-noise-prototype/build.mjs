import { copyFileSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { resolve, relative, dirname } from 'node:path'

const root = import.meta.dirname
const output = resolve(root, '.bundle-build')
const assets = []
function copyTree(folder) {
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    const source = resolve(folder, entry.name)
    if (entry.isDirectory()) copyTree(source)
    else {
      const path = relative(output, source)
      const destination = resolve(root, path)
      mkdirSync(dirname(destination), { recursive: true })
      copyFileSync(source, destination)
      assets.push(path)
    }
  }
}
rmSync(resolve(root, 'chunks'), { recursive: true, force: true })
rmSync(resolve(root, 'assets'), { recursive: true, force: true })
rmSync(resolve(root, 'marmot.bundle.js'), { force: true })
copyTree(output)
writeFileSync(resolve(root, 'bundle-assets.json'), `${JSON.stringify(assets, null, 2)}\n`)
rmSync(output, { recursive: true, force: true })
