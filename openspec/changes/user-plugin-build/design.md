## ユーザーが判断する点

暫定で決めて進めた (どれも後から変えられる)。

1. **ビルドの道具は esbuild-wasm** (約 15 MB)。@rolldown/browser (約 19 MB) は vite と同じ出力にできるが大きく、新しい。esbuild の出力で困ったら替える
2. **npm のパッケージは解決しない**: import できるのは相対のパスと nomie の共有のモジュールだけ。npm のパッケージを使うプラグインは、手元でビルドして 1 段目の取り込みを使う
3. **ソースの約束** は手本と同じ (`public/nomie-plugin.json` か `nomie-plugin.json`、`src/core.ts`・`src/ui.ts`)。設定のファイルは作らない
4. **集めるのは manifest と `src/` の下だけ** (`node_modules`・`.git`・`dist` は除く)。上限 500 ファイル・10 MB
5. **GitHub は鍵を使わない** (公開リポジトリだけ。api.github.com は 1 時間に 60 回で、1 回の取り込みで 2〜3 回使う)。非公開のリポジトリは手元に clone してフォルダから作る

## Context

1 段目 (change `user-plugins`) の取り込みは、ビルドしたファイル (manifest・core.js・ui.js・ui.css) を受け取る。2 段目は、その前にソースからそのファイルを作るだけで、取り込みの確かめと置き場所は同じものを使う。

## Decisions

### 1. ビルド

- `buildCopy({ files, esbuild, compileSfc })` (`client-web/src/user-plugins/build/build.ts`)。入口ごとに 1 回ずつ esbuild の bundle を走らせ、ES module を 1 ファイルずつ作る
- esbuild の plugin がソースの表 (パス → 中身) だけを読む: 共有のモジュールは external、相対のパスは `''`・`.ts`・`.js`・`.vue`・`/index.ts`・`/index.js` の順に探す。根の外・npm のパッケージ・無いファイルは理由を付けて断る
- `.vue` は `@vue/compiler-sfc` で 1 つの JS にする (`inlineTemplate`)。scoped の style は、パスから作った id の属性を付ける。SFC の style と `.css` の import は集めて、manifest の `style` のファイルにする
- esbuild の口と SFC のコンパイラは引数で受け取る: アプリは esbuild-wasm (自分の Worker で動く) を初めてのビルドで読み込み、テストは Node の esbuild-wasm を渡す

### 2. ソースを集める

- 手元のフォルダは、1 段目と同じ `<input webkitdirectory>` (vueutil の `UiFolderPicker`)。選んだフォルダが根
- GitHub は、ref (無ければ既定のブランチ) を commit の sha にし、その commit の木から manifest と `src/` の下を選んで、raw.githubusercontent.com から中身を取る。木が切り詰められたら断る

### 3. 画面

- プラグインの画面の「ソースから作って取り込む」に、フォルダのボタンと GitHub の欄を置く。取り込み元は「ソースのフォルダ」「GitHub (commit の先頭 7 文字)」と出し、取り込み直すボタンはそれぞれ「ソースのフォルダを選んで作り直す」「GitHub から作り直す」

## Risks / Trade-offs

- esbuild-wasm はビルドしたものに約 15 MB の wasm を足す (アプリの起動では取らない)
- esbuild と vite の出力は同じでない (手元のビルドと nomie の中のビルドで、写しの中身の sha が違う)。どちらも同じ取り込みの確かめを通る
- GitHub の取得は、2026-12-26 にユーザーの WSL で、ビルドした画面 (CSP 付き) から本物の公開リポジトリで確かめた: 既定のブランチ・木・raw の中身の取得まで通り、manifest が無いことで止まった (nomie のプラグインの形の公開リポジトリが無いので、取り込みの最後までは確かめていない)

## 確かめていない前提

- 本物の GitHub からの取り込みの最後まで (プラグインの形の公開リポジトリができてから。取得までは WSL で確かめた)
- Firefox・Safari での esbuild-wasm (Chromium だけ確かめた)
