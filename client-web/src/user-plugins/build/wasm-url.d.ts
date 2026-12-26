/** vite の `?url` の import (esbuild-wasm の wasm の URL) */
declare module 'esbuild-wasm/esbuild.wasm?url' {
  const url: string
  export default url
}

/** esbuild-wasm の ESM の版 (型は package の型と同じ) */
declare module 'esbuild-wasm/esm/browser.js' {
  export * from 'esbuild-wasm'
}
