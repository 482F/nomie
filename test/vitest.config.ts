import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vitest/config'

/*
 * 2 つの project に分ける (architecture.md の「DI と Vue」):
 * - node: DOM の無い Node の環境。本体の側と、画面の側の composable (helper/vue.ts の最小の木) を試す
 * - dom: happy-dom の環境。部品を描いて試す (`*.dom.spec.ts`)。本体の側は helper/dom.ts が worker_threads の Worker で動かす
 *   (happy-dom は大域 (EventTarget・WebSocket・MessagePort など) を差し替え、同じプロセスの本体の側を本番と違う形で動かすため)
 * どちらも .vue を読めるようにする
 */
export default defineConfig({
  plugins: [vue()],
  test: {
    projects: [
      {
        extends: true,
        // mutator は nomie のルートを root にして vitest を起動するので、include の基準をこのディレクトリに固定する
        root: import.meta.dirname,
        test: {
          name: 'node',
          include: ['src/**/*.spec.ts'],
          exclude: ['src/**/*.dom.spec.ts'],
          environment: 'node',
          setupFiles: ['src/helper/node-environment.ts'],
        },
      },
      {
        extends: true,
        // mutator は nomie のルートを root にして vitest を起動するので、include の基準をこのディレクトリに固定する
        root: import.meta.dirname,
        test: {
          name: 'dom',
          include: ['src/**/*.dom.spec.ts'],
          environment: 'happy-dom',
        },
      },
    ],
  },
})
