import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import test from 'node:test'

const rootPath = fileURLToPath(new URL('../', import.meta.url))

test('MarmotTS protocol imports stay isolated in the compatibility entry', () => {
  const violations = readdirSync(rootPath, { withFileTypes: true })
    .filter(entry => entry.isFile() && entry.name.endsWith('.js') && entry.name !== 'marmot-entry.js')
    .flatMap(entry => {
      const source = readFileSync(join(rootPath, entry.name), 'utf8')
      return /(?:from\s*|import\s*\()\s*['"]@internet-privacy\/marmot-ts(?:\/[^'"]*)?['"]/.test(source)
        ? [entry.name]
        : []
    })

  assert.deepEqual(violations, [], 'shared sidebar and UI code must use the session operation facade')
})
