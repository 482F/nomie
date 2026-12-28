/*
 * web 版のビルドしたものの CSP (change user-plugins の design の Decision 8)。vite の設定 (vite.config.ts) が meta の要素として入れ、テストが中身を固定する。
 * 目的は、本文や後の Markdown の描画からの注入を止めること (プラグインは本体とページの文脈で動くので、CSP はプラグインを縛らない)。
 * - script-src の blob: は、ユーザーのプラグインの写しと共有のモジュールの再 export (blob: の module)。'wasm-unsafe-eval' は sqlite-wasm
 * - worker-src の blob: は、tsutil の openSqliteWasm が本体の Worker の中で DB の Worker を blob: の入口で作るため
 * - connect-src の https:・wss:・ws: は、中継サーバ (ユーザーが URL を入れる) と https の写しの取得
 * - media-src の blob: は、中身 (file プラグインの添付や曲) を Blob URL にして <audio>・<video> に渡すため
 * - style-src の 'unsafe-inline' は、Vue の style の束縛と、写しの style を入れる `<style>` の要素
 * dev サーバ (vite の HMR は inline の script を使う) と Tauri 版 (Tauri の CSP の設定は別に決める。backlog) には入れない
 */

/** web 版のビルドしたものの CSP */
export const contentSecurityPolicy = [
  "default-src 'self'",
  "script-src 'self' blob: 'wasm-unsafe-eval'",
  "worker-src 'self' blob:",
  "connect-src 'self' https: wss: ws:",
  "img-src 'self' blob: data: https:",
  "media-src 'self' blob:",
  "style-src 'self' 'unsafe-inline'",
  "object-src 'none'",
  "base-uri 'none'",
  "frame-src 'none'",
  "form-action 'none'",
].join('; ')

/**
 * CSP を入れるか。web 版のビルド (`vite build`) だけ。Tauri の CLI は、ビルドの前のコマンドに `TAURI_ENV_PLATFORM` を渡す
 *
 * @param environment.command vite の command (`serve` か `build`)
 * @param environment.tauriPlatform 環境変数 `TAURI_ENV_PLATFORM` (無ければ undefined)
 */
export function cspApplies(environment: {
  command: string
  tauriPlatform: string | undefined
}): boolean {
  return (
    environment.command === 'build' && environment.tauriPlatform === undefined
  )
}

/** HTML の head の最初に入れる meta の要素 (vite の `transformIndexHtml` の形) */
export function cspMetaTag() {
  return {
    tag: 'meta',
    attrs: {
      'http-equiv': 'Content-Security-Policy',
      'content': contentSecurityPolicy,
    },
    injectTo: 'head-prepend',
  } as const
}
