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

## 4. 文書と確かめ

- [x] 4.1 `pnpm run check`、architecture.md と backlog
- [ ] 4.2 本物の GitHub からの取り込みの最後まで (プラグインの形の公開リポジトリができてから)
