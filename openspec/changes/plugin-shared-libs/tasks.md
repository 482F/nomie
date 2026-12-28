## 1. 版の約束

- [x] 1.1 版の読みと比べ (`version-range.ts`) (確かめ: テスト)
- [x] 1.2 manifest の `builtWith` (確かめ: manifest のテスト)
- [x] 1.3 読み込みで評価の前に照らす・Vue を抱えた ui を断る (確かめ: load のテスト)
- [x] 1.4 ページの版の表と、取り込みで ui を照らす (確かめ: import と page-load のテスト)

## 2. アイコン

- [x] 2.1 vueutil の `UiIcon` (story・ブラウザのテスト・VRT)
- [x] 2.2 `@nomie/ui-api` から再 export (確かめ: 名前の固定のテスト)
- [x] 2.3 SFC のコンパイラを `vue/compiler-sfc` から読む。nomie の中のビルドで `@mdi/js` を解決する・上限、写しの `builtWith` を nomie の版で書く (確かめ: build のテスト。`pnpm run scan:deps`。dev サーバで `?raw` が文字列になること)

## 3. 手本と確かめ

- [x] 3.1 手本の vite の設定が `builtWith` を書く・アイコン (確かめ: 手本の check とビルドの大きさ)
- [x] 3.2 browser-check の「ユーザーのプラグイン」と「nomie の中でビルドする」(dev とビルドしたもの)
- [x] 3.3 `pnpm run check`・`test:yield` (`mutate` はこの枝に無い。mutator の枝を合わせてから走らせる)
- [x] 3.4 architecture.md と backlog (vue-router を中に入れた写しを見分けること)

archive は change `user-plugins` と `user-plugin-build` の後 (MODIFIED の元の要件がそれらの specs にある)
