import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'
import { execFileSync } from 'node:child_process'
import ts from 'typescript'
import { runNpm } from './npm-runner.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const source = join(root, 'extensions/white-noise-prototype')
const version = JSON.parse(readFileSync(join(source, 'manifest.json'), 'utf8')).version
const output = resolve(process.argv[2] ?? join(root, `extensions/white-noise-companion-${version}.nccx`))
const stage = mkdtempSync(join(tmpdir(), 'ncc-white-noise-companion-'))
const runtimeFiles = ['manifest.json', 'icon.svg', 'panel.css', 'mobile-ui.css', 'panel.html']
const wasmRuntimeFiles = ['marmot_wasm.js', 'marmot_wasm_bg.wasm']
const cli = join(root, 'packages/extension-sdk/bin/ncc-ext.mjs')

/** Include the complete local module graph loaded by the panel entry. */
function collectPanelModules(entry) {
  const modules = new Set()
  const visited = new Set()
  const visit = (absolutePath) => {
    if (visited.has(absolutePath)) return
    visited.add(absolutePath)
    modules.add(relative(source, absolutePath).split('\\').join('/'))

    // Vite's generated runtime and chunks are copied from bundle-assets.json.
    if (absolutePath.endsWith('.bundle.js') || absolutePath.includes(`${join('chunks', '')}`)) return

    const contents = readFileSync(absolutePath, 'utf8')
    const ast = ts.createSourceFile(absolutePath, contents, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS)
    const visitSpecifier = (specifier) => {
      if (!specifier.startsWith('./') && !specifier.startsWith('../')) return
      const base = resolve(dirname(absolutePath), specifier)
      const candidates = [base, `${base}.js`, join(base, 'index.js')]
      const dependency = candidates.find((candidate) => existsSync(candidate))
      if (!dependency) throw new Error(`Missing local panel module: ${specifier} imported by ${relative(source, absolutePath)}`)
      if (dependency.endsWith('.js')) visit(dependency)
      else modules.add(relative(source, dependency).split('\\').join('/'))
    }
    const walk = (node) => {
      if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
        visitSpecifier(node.moduleSpecifier.text)
      } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
        const argument = node.arguments[0]
        if (argument && (ts.isStringLiteral(argument) || ts.isNoSubstitutionTemplateLiteral(argument))) visitSpecifier(argument.text)
      }
      ts.forEachChild(node, walk)
    }
    walk(ast)
  }

  visit(join(source, entry))
  return [...modules]
}

try {
  runNpm(source, ['run', 'build'])
  runNpm(source, ['run', 'build:wasm'])
  runNpm(source, ['run', 'test:wasm-codecs'])
  const bundleAssets = JSON.parse(readFileSync(join(source, 'bundle-assets.json'), 'utf8'))
  const panelModules = collectPanelModules('panel.js')
  for (const file of new Set([...runtimeFiles, ...panelModules, ...bundleAssets])) {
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
