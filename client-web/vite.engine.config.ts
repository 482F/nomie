import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'

// Android の本体 (Rust の中の QuickJS。change android-sync-engine の Decision 3) の bundle。
// 1 つの JS (iife) にまとめ、client-tauri の crate `nomie-engine` が埋め込む。QuickJS は ES2023 まで読める
export default defineConfig({
  // public/ の画像は画面のもので、本体には要らない
  publicDir: false,
  build: {
    outDir: 'dist-engine',
    emptyOutDir: true,
    target: 'es2023',
    // Rust の側の誤りの記録で、関数の名前と行を読めるようにする
    minify: false,
    lib: {
      entry: fileURLToPath(
        new URL('./src/host-side/engine-host.ts', import.meta.url)
      ),
      formats: ['iife'],
      name: 'nomieEngine',
      fileName: () => 'engine.js',
    },
  },
})
