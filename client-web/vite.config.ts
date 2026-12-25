import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

// https://vite.dev/config/
export default defineConfig({
  plugins: [vue()],
  server: {
    // OPFS は origin ごとなので、web 版の登録は localhost:35942 に置く。番号が使えなければ別の番号に移らずに起動しない
    port: 35942,
    strictPort: true,
    headers: {
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp',
    },
    fs: {
      allow: ['.', '../../tsutil', '../../vueutil'],
    },
  },
  // Worker を ES module で出力する。tsutil の openSqliteWasm は、Worker の中から DB の Worker を blob: の入口
  // (`import "<url>"`) で作る (Tauri の webview では Worker の中から tauri.localhost の Worker を直に作れないため)。
  // 既定の iife だと、出力の中の資源の URL が self.location (= blob: の入口) を基にして解決されて壊れる
  worker: { format: 'es' },
  optimizeDeps: {
    exclude: ['@sqlite.org/sqlite-wasm'],
  },
})
