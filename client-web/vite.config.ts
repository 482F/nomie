import { createRequire } from 'node:module'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { cspApplies, cspMetaTag } from './csp.ts'

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    vue(),
    // web 版のビルドしたものだけに CSP の meta を入れる (csp.ts)
    {
      name: 'nomie-csp',
      apply: (_, { command }) =>
        cspApplies({
          command,
          tauriPlatform: process.env['TAURI_ENV_PLATFORM'],
        }),
      transformIndexHtml: () => [cspMetaTag()],
    },
  ],
  server: {
    // OPFS は origin ごとなので、web 版の登録は localhost:35942 に置く。番号が使えなければ別の番号に移らずに起動しない
    port: 35942,
    strictPort: true,
    headers: {
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp',
    },
    fs: {
      // @mdi/js は実体のフォルダ (pnpm の store) を許す。外だと、nomie の中のビルドが読む ?raw が文字列にならない
      allow: [
        '.',
        '../../tsutil',
        '../../vueutil',
        dirname(createRequire(import.meta.url).resolve('@mdi/js/mdi.js')),
      ],
    },
  },
  // Worker を ES module で出力する。tsutil の openSqliteWasm は、Worker の中から DB の Worker を blob: の入口
  // (`import "<url>"`) で作る (Tauri の webview では Worker の中から tauri.localhost の Worker を直に作れないため)。
  // 既定の iife だと、出力の中の資源の URL が self.location (= blob: の入口) を基にして解決されて壊れる
  worker: { format: 'es' },
  // 入口は 2 つ: 画面 (index.html) と、Tauri の PC 版の見えない本体のウィンドウ (host.html。change tauri-data-folder の design の Decision 3)
  build: {
    rollupOptions: {
      input: {
        index: fileURLToPath(new URL('./index.html', import.meta.url)),
        host: fileURLToPath(new URL('./host.html', import.meta.url)),
      },
    },
  },
  optimizeDeps: {
    // esbuild-wasm は ESM の版 (esm/browser.js) を直に使い、wasm を ?url で読む (束ねると dev で ?url が壊れる)
    exclude: ['@sqlite.org/sqlite-wasm', 'esbuild-wasm'],
  },
})
