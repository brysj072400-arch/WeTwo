import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

export default defineConfig({
  plugins: [vue(), {
    name: 'gzip-client-assets',
    apply: 'build',
    async writeBundle({ dir }, bundle) {
      if (!dir) return
      const paths = Object.keys(bundle).filter(file => /^assets\/.+\.(js|css)$/.test(file))
      await Promise.all(paths.map(async file => {
        const path = join(dir, file)
        const bytes = await readFile(path)
        if (bytes.length >= 1024) await writeFile(`${path}.gz`, gzipSync(bytes))
      }))
    },
  }],
  // For the two-person app the entire UI is smaller than a single photo.
  // Keep every route in the same verifiable HTML + JS + CSS release, even offline.
  build: {
    outDir: 'dist/client', emptyOutDir: true, cssCodeSplit: false,
    rolldownOptions: { output: { codeSplitting: false } },
  },
})
