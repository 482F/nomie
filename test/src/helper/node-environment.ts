/*
 * project `node` の setup ファイル。DOM の環境で動いたら例外を投げる
 * (ファイルの先頭の `// @vitest-environment happy-dom` で、DOM のテストでない spec が大域を差し替えた環境で本体の側を動かさないように。
 * lint はこの注釈を見ない)
 */
if ('window' in globalThis) {
  throw new Error(
    'a spec of the project "node" runs in a DOM environment. Name it *.dom.spec.ts to test with DOM'
  )
}
