// Not part of the real extension build — a standalone bundle target used
// only to prove marmot-wasm-smoketest.mjs (and the wasm module behind it)
// actually survives this project's real Vite bundling pipeline.
import { defineConfig } from 'vite'
import { resolve } from 'node:path'
import { cpSync, mkdirSync } from 'node:fs'

const root = import.meta.dirname
const pkg = resolve(root, 'marmot-wasm/pkg')
const outDir = resolve(root, '.bundle-build-marmot-wasm-smoketest')

export default defineConfig({
  configFile: false,
  plugins: [{
    name: 'copy-wasm-package-assets',
    closeBundle() {
      const target = resolve(outDir, 'marmot-wasm/pkg')
      mkdirSync(target, { recursive: true })
      cpSync(resolve(pkg, 'marmot_wasm.js'), resolve(target, 'marmot_wasm.js'))
      cpSync(resolve(pkg, 'marmot_wasm_bg.wasm'), resolve(target, 'marmot_wasm_bg.wasm'))
    }
  }],
  build: {
    target: 'es2022',
    minify: true,
    sourcemap: false,
    lib: {
      entry: resolve(import.meta.dirname, 'marmot-wasm-smoketest.mjs'),
      formats: ['es'],
      fileName: () => 'marmot-wasm-smoketest.bundle.js'
    },
    rollupOptions: {
      external: ['./marmot-wasm/pkg/marmot_wasm.js']
    },
    outDir,
    emptyOutDir: true
  }
})
