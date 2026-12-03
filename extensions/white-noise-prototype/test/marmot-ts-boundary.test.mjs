import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import test from 'node:test'

const rootPath = fileURLToPath(new URL('../', import.meta.url))
const importsMarmotTs = source => /['"]@internet-privacy\/marmot-ts(?:\/[^'"]*)?['"]/.test(source)

test('MarmotTS protocol imports stay isolated in the compatibility entry', () => {
  const violations = readdirSync(rootPath, { withFileTypes: true })
    .filter(entry => entry.isFile() && entry.name.endsWith('.js') && entry.name !== 'marmot-entry.js')
    .flatMap(entry => {
      const source = readFileSync(join(rootPath, entry.name), 'utf8')
      return importsMarmotTs(source) ? [entry.name] : []
    })

  assert.deepEqual(violations, [], 'shared sidebar and UI code must use the session operation facade')
})

test('MarmotTS boundary guard detects named, dynamic, and side-effect imports', () => {
  assert.equal(importsMarmotTs("import { MarmotClient } from '@internet-privacy/marmot-ts'"), true)
  assert.equal(importsMarmotTs("const client = import('@internet-privacy/marmot-ts/client')"), true)
  assert.equal(importsMarmotTs("import '@internet-privacy/marmot-ts/core'"), true)
  assert.equal(importsMarmotTs("import { unrelated } from './local-module.js'"), false)
})
