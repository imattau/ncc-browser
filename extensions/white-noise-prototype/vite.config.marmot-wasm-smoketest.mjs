// Not part of the real extension build — a standalone bundle target used
// only to prove marmot-wasm-smoketest.mjs (and the wasm module behind it)
// actually survives this project's real Vite/IIFE bundling pipeline.
import { defineConfig } from 'vite'
import { resolve } from 'node:path'

export default defineConfig({
  configFile: false,
  build: {
    target: 'es2022',
    minify: true,
    sourcemap: false,
    lib: {
      entry: resolve(import.meta.dirname, 'marmot-wasm-smoketest.mjs'),
      formats: ['iife'],
      name: 'MarmotWasmSmokeTest',
      fileName: () => 'marmot-wasm-smoketest.bundle.js'
    },
    outDir: resolve(import.meta.dirname, '.bundle-build-marmot-wasm-smoketest'),
    emptyOutDir: true
  }
})
