## Why

change `user-plugins` (1 段目) で、ビルドしたユーザーのプラグインを取り込めるようになった。作者はまだ手元で vite のビルドを走らせる必要がある。
nomie の中でソースからビルドし、GitHub のリポジトリを指定して取り込めるようにしたい (2026-12-26 のユーザーの案の 2 段目・3 段目。
同日に 1 段目の方針を承認し、続けられる作業を続けるよう頼まれた)。

## What Changes

- プラグインの画面に「ソースから作って取り込む」を足す: 手元のソースのフォルダ (`<input webkitdirectory>`) か、GitHub のリポジトリ (`owner/repo[@ref]`) のソースを、nomie の中でビルドして取り込む
- ビルドは esbuild-wasm (Vue の SFC は `@vue/compiler-sfc`)。どちらも初めてビルドするときにだけ読み込む
- ソースの約束は手本 `nomie-plugin-sample` と同じ形: `public/nomie-plugin.json` (か根の `nomie-plugin.json`)、`src/core.ts`・`src/ui.ts`。import できるのは相対のパスと nomie の共有のモジュールだけ
- GitHub は api.github.com (木と commit) と raw.githubusercontent.com (中身) を使う (どちらも CORS を許す)。取り込み元に commit の sha を残し、「作り直す」で同じ指定から取り直す
- GitHub のリポジトリの中のフォルダ (`<owner>/<repo>/<フォルダ>[@<ref>]`、`https://github.com/<owner>/<repo>/tree/<ref>/<フォルダ>`) からも作れる (2026-12-27 のユーザーの決定:
  自作のプラグインは 1 つのリポジトリ `482f/nomie-plugins` に `plugins/<名前>/` でまとめ、不都合が出たら分ける)。写しはフォルダの git の木の sha で見分け、
  作り直すときに木の sha が同じなら作らない (ほかのプラグインのフォルダだけを直した commit で、写しが変わったように見せない)
- 取り込み (照らし合わせ・形式の比べ・置き場所) は 1 段目と同じ

## Capabilities

### New Capabilities

- `user-plugin-build`: ソースを集める・nomie の中でビルドする・GitHub から取る

### Modified Capabilities

- なし (プラグインの画面の操作を足すのは `user-plugin-build` に書く。change `user-plugins` を先に archive する)

## Impact

- client-web: `src/user-plugins/build/` (ソースを集める・ビルド・SFC・esbuild の読み込み)、`PluginsPanel.vue`・`PluginsPage.vue`
- client-core: 写しの取り込み元に `sourceFolder` と `github` を足す (`user-plugin/shelf.ts`)
- 依存: client-web に esbuild-wasm 0.28.2 (約 15 MB。wasm はビルドしたものに別のファイルで入り、使うときにだけ取る) と `@vue/compiler-sfc` (vue と同じ版)。test に esbuild-wasm
- vite の設定: esbuild-wasm を依存の事前の束ねから外す (dev で wasm の URL が壊れるため)
