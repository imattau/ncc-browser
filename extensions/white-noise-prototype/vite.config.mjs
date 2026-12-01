import { defineConfig } from 'vite'
import { resolve } from 'node:path'

export default defineConfig({
  configFile: false,
  build: {
    target: 'es2022',
    minify: true,
    sourcemap: false,
    outDir: resolve(import.meta.dirname, '.bundle-build'),
    emptyOutDir: true,
    rollupOptions: {
      preserveEntrySignatures: 'strict',
      input: { 'panel-runtime': resolve(import.meta.dirname, 'panel-runtime.js') },
      output: {
        format: 'es',
        entryFileNames: 'panel-runtime.bundle.js',
        chunkFileNames: 'chunks/[name]-[hash].js',
        assetFileNames: 'assets/[name]-[hash][extname]'
      }
    }
  }
})
