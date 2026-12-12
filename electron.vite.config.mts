import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  main: {
    build: {
      rollupOptions: {
        // 1.0.5: the export worker is its own file (src/main/formatWorker.ts starts it)
        input: { index: resolve('src/main/index.ts'), exportWorker: resolve('src/main/exportWorker.ts') },
        // unzipper (inside exceljs, 0.12 since) can read zip files from Amazon S3 and requires that SDK only
        // when asked to; reqochet never does, so it is left out of the bundle
        external: ['@aws-sdk/client-s3']
      }
    }
  },
  preload: {
    build: { rollupOptions: { input: { index: resolve('src/preload/index.ts') } } }
  },
  renderer: {
    root: resolve('src/renderer'),
    build: { rollupOptions: { input: { index: resolve('src/renderer/index.html') } } },
    // 1.1.0: Mermaid's optional ELK layout (EPL-2.0 / GPL-3.0) is not shipped — a diagram asking for it gets a note
    resolve: { alias: { 'elkjs/lib/elk.bundled.js': resolve('src/renderer/src/rich/elk-stub.ts') } },
    plugins: [react()]
  }
})
