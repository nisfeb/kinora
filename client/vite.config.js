import { defineConfig } from 'vite'

// The dev server proxies the API to a mock or a real gateway.
const target = process.env.KINORA_GATEWAY || 'http://127.0.0.1:8480'

// `vite build --mode ship` makes the app that the ship itself serves (desk/web,
// no gateway): another base, and names that Clay takes, so no hash, dot or capital.
const plain = (n) => n.toLowerCase().replace(/[^a-z0-9]+/g, '-')
const ship = {
  base: '/apps/kinora/',
  plugins: [{
    name: 'ship-api', enforce: 'pre',
    transform: (code, id) => (/\/src\/[^?]*\.tsx?$/.test(id) ? { code: code.replace(/(['"`])\/api\b/g, '$1/apps/kinora/api'), map: null } : undefined),
  }],
  build: {
    target: 'es2022', assetsInlineLimit: 0, modulePreload: { polyfill: false }, outDir: '../desk/web', emptyOutDir: true,
    rollupOptions: { output: {
      entryFileNames: 'assets/app.js', chunkFileNames: (c) => `assets/${plain(c.name)}.js`,
      assetFileNames: (a) => { const [, n, e] = /^(.*)\.(\w+)$/.exec(a.names?.[0] ?? a.name); return `assets/${plain(n)}.${e}` },
    } },
  },
}

export default defineConfig(({ mode }) => ({
  oxc: { jsx: { runtime: 'automatic', importSource: 'preact' } },
  build: { target: 'es2022', assetsInlineLimit: 0, modulePreload: { polyfill: false } },
  server: { proxy: { '/api': target } },
  ...(mode === 'ship' ? ship : {}),
}))
