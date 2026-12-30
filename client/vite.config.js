import { defineConfig } from 'vite'

// The dev server proxies the API to a mock or a real gateway.
const target = process.env.KINORA_GATEWAY || 'http://127.0.0.1:8480'

export default defineConfig({
  oxc: { jsx: { runtime: 'automatic', importSource: 'preact' } },
  build: { target: 'es2022', assetsInlineLimit: 0, modulePreload: { polyfill: false } },
  server: { proxy: { '/api': target } },
})
