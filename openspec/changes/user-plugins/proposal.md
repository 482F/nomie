## Why

プラグインはビルトイン (コードに組み込んだもの) しか読み込めない。ユーザーが自分で書いたプラグインを、nomie を作り直さずに入れて使えるようにしたい
(2026-12-26 にユーザーが案を承認: サンプル 1 つ、使い捨てワークスペース、権限の仕組みは作らない、CSP、ビルド済みの読み込みを先に。
案は共有フォルダの `nomie-patches/user-plugins-proposal.md`)。

## What Changes

1 段目 (この change)。nomie の上でのビルドと GitHub からの取得は後の change。

- プラグインの形を決める: ビルド済みの ES モジュール (`core.js` と `ui.js`) と `nomie-plugin.json`。
  bare import (`@nomie/plugin-api` など) は、読み込むときに nomie の持つモジュールへ差し替える
- プラグインの作者に公開する API の入口 (`@nomie/plugin-api`・`@nomie/ui-api`) を作る
- 端末にプラグインの写しを置く場所 (web 版は OPFS の `/nomie/plugins`) と、ローカルのフォルダと https から写しを取り込む画面を作る
- 本体の用意のときに写しの core を読み込み、ページは mount の前に UI を読み込む。どのワークスペースで使うかを端末ごとに選び、用意のときに登録に足す
- サーバにつながないワークスペース (使い捨て) を作れるようにする
- CSP を web 版のページに付ける
- 別のリポジトリにサンプルのプラグイン (ブックマーク) を作る

## Capabilities

### New Capabilities

- `user-plugin`: プラグインの形、読み込み、写しの取り込みと置き場所、使うワークスペースの選び方
- `local-workspace`: サーバにつながないワークスペース

### Modified Capabilities

- `terminal`: フォルダごとに足すプラグインの名前、入っていないプラグイン、サーバにつながない登録
- `workspace-handle`: 接続の設定が無いワークスペース (状態「つながない」)
- `db-format`: 同じ版で body が違えば止める
- `web-host`: プラグインの写しを読み込む、CSP
- `ui-plugin`: 登録にユーザーの UI プラグインを加える
- `ui-shell`: プラグインの画面、つながないワークスペースを作るフォーム

## Impact

- client-core: `plugin-api.ts` (新)、`user-plugin/` (新)、`terminal.ts`、`workspace.ts` (接続の設定が無いワークスペース)、`db-format.ts` (同じ版で body が違えば止める)。端末固有の DB の形式は変えない
- client-web: `host.ts`・`host-side/run-host.ts`・`main.ts`・`shell/`・`index.html`・`host.html`
- 依存: `es-module-lexer` を client-core に足す
- Tauri 版は、保存先の change (`tauri-data-folder`) が終わってから、写しの置き場所を Rust のデータのフォルダに作る (この change では作らない)。それまで Tauri 版ではユーザーのプラグインを入れられない
