import wasmURL from 'esbuild-wasm/esbuild.wasm?url'
import type { EsbuildApi } from './build.ts'

/*
 * ブラウザの esbuild-wasm (約 15 MB) を、初めてビルドするときにだけ読み込む (アプリの起動に載せない)。
 * esbuild は自分の Worker (blob: の入口) で動く (CSP の worker-src と 'wasm-unsafe-eval' で通る)
 */

let ready: Promise<EsbuildApi> | null = null

/** 初期化した esbuild の口 (2 回目からは同じもの) */
export function loadEsbuild(): Promise<EsbuildApi> {
  ready ??= (async () => {
    // ESM の版を直に読む (vite の依存の事前の束ねに入れない。vite.config.ts の optimizeDeps)。
    // wasm の URL は静的に import する (URL の文字列だけで、動的な import の ?url は dev で壊れた)
    const esbuild = await import('esbuild-wasm/esm/browser.js')
    await esbuild.initialize({ wasmURL, worker: true })
    return esbuild as unknown as EsbuildApi
  })()
  ready.catch(() => {
    ready = null
  })
  return ready
}

/** Vue の SFC のコンパイラ (約 3 MB) を、初めて使うときにだけ読み込む */
export async function loadCompileSfc() {
  return (await import('./sfc.ts')).compileSfc
}

/**
 * nomie の持つ `@mdi/js` の中身 (約 2.8 MB) を、`@mdi/js` を import するビルドで初めて使うときにだけ読み込む (change plugin-shared-libs の design の Decision 4)。
 * dev サーバでは、実体のフォルダが vite.config.ts の server.fs.allow に入っていないと ?raw が文字列にならない
 */
export async function loadIcons(): Promise<string> {
  return (await import('@mdi/js/mdi.js?raw')).default
}
