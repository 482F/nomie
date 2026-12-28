/** vite の `?url` の import (esbuild-wasm の wasm の URL) */
declare module 'esbuild-wasm/esbuild.wasm?url' {
  const url: string
  export default url
}

/** esbuild-wasm の ESM の版 (型は package の型と同じ) */
declare module 'esbuild-wasm/esm/browser.js' {
  export * from 'esbuild-wasm'
}

/** vite の `?raw` の import (nomie の持つ @mdi/js の中身。change plugin-shared-libs の design の Decision 4) */
declare module '@mdi/js/mdi.js?raw' {
  const text: string
  export default text
}
