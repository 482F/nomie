## 1. ビルド

- [x] 1.1 esbuild-wasm と `@vue/compiler-sfc` を client-web に足す (確かめ: `pnpm run scan:deps`)
- [x] 1.2 `buildCopy` とソースだけを読む esbuild の plugin (確かめ: Node の esbuild-wasm のテスト)
- [x] 1.3 SFC のコンパイル (script setup・template だけ・scoped の style) (確かめ: テスト)
- [x] 1.4 ブラウザで esbuild-wasm を初めてのビルドで読み込む (確かめ: browser-check の dev とビルドしたもの)

## 2. ソース

- [x] 2.1 手元のフォルダから集める (確かめ: テスト)
- [x] 2.2 GitHub の指定を読み、集める (確かめ: 偽の応答のテストと、WSL のブラウザで本物の公開リポジトリから取得まで)

## 3. 画面

- [x] 3.1 プラグインの画面の「ソースから作って取り込む」と、取り込み直す操作 (確かめ: DOM のテスト)
- [x] 3.2 browser-check の「nomie の中でビルドする」(dev とビルドしたもの)

## 4. リポジトリの中のフォルダ (2026-12-27)

- [x] 4.1 指定にフォルダを足す (短い形と `/tree/` の URL。ref が `/` を含む URL の解決) (確かめ: 偽の応答のテスト)
- [x] 4.2 フォルダの下だけを集め、フォルダの木の sha を返す (確かめ: 偽の応答のテスト)
- [x] 4.3 取り込み元に木の sha を残し、作り直すときに同じなら作らない。前の版に戻すと取り込み元も戻す (確かめ: DOM のテストと置き場所のテスト)
- [x] 4.4 architecture.md と backlog
- [x] 4.5 本物の GitHub で、`/` を含む ref の URL とフォルダの木の sha を確かめる (2026-12-28、482F/nomie で。根の木の sha を commit の応答から取るように直した)

## 5. 文書と確かめ

- [x] 5.1 `pnpm run check`、architecture.md と backlog (2026-12-27 のフォルダの後にも通した)
- [x] 5.2 本物の GitHub からの取り込みの最後まで (2026-12-28、482f/nomie-plugins の main の plugins/bookmark から。Node の fetch と esbuild-wasm で、取得・ビルド・取り込み・ui の読み込みまで。ブラウザの画面からは、この環境では api.github.com に届かないので走らせていない (CORS は 2026-12-26 に WSL のブラウザで確かめた))
