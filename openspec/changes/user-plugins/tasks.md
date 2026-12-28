## 0. 先に確かめる

- [x] 0.1 Chromium で、本体の Worker とページから、書き換えた blob: の module を `import()` し、大域の表を介して共有のモジュールの同じオブジェクトを得られることを、使い捨ての試作で確かめる (確かめ: 試作のページを headless の chromium で開いてコンソールを見る)
- [x] 0.2 CSP の meta を付けて (違反を console.error に出す)、今の browser-check がすべて通るかを見る (確かめ: browser-check)

## 1. 読み込み (client-core)

- [x] 1.1 es-module-lexer を client-core に足す (確かめ: `pnpm run scan:deps`)
- [x] 1.2 manifest の型と検査 (`user-plugin/manifest.ts`) (確かめ: spec のシナリオのテスト)
- [x] 1.3 import の書き換えと読み込み (`user-plugin/load.ts`。共有の表、`importModule` を受け取る) (確かめ: テスト。Node は data: URL)
- [x] 1.4 `plugin-api.ts` と、入口の名前の固定のテスト (確かめ: テスト)
- [x] 1.5 置き場所の口の型 (`PluginShelf`) と、メモリの実装 (テスト用) (確かめ: テスト)
- [x] 1.6 写しの照らし合わせ (`admitUserPlugins`。`collectDefinitions` を使う) (確かめ: テスト)

## 2. 端末の層 (client-core)

- [x] 2.1 フォルダごとの足す一覧 (確かめ: terminal のシナリオのテスト)
- [x] 2.2 入っていないプラグインの理由 (確かめ: テスト)
- [x] 2.3 つながないワークスペース (`isLocalServerUrl`、作る口、接続しない、`changeConnection` の拒否、一覧の項目) (確かめ: テスト。`internal-tables.json` が変わらないこと)
- [x] 2.4 境 (画面の側の端末の層) に、つながないワークスペースを作る口と一覧の項目を通す (確かめ: テスト)

## 3. web 版 (client-web)

- [x] 3.1 OPFS の置き場所の実装 (取り込みの記録を最後に書く)
- [x] 3.2 本体: 用意の前に写しの core を読み、`plugins` とフォルダごとの足す一覧を渡す。失敗を知らせる
- [x] 3.3 ページ: mount の前に写しの ui を読み、UI プラグインの登録に加える (`ui-api` の入口。vueutil の部品の再 export。重なりは写しの失敗)
- [x] 3.4 プラグインの画面 (フォルダと https から取り込む、取り込み直す、消す、使うワークスペースを選ぶ、再読み込みのボタン)
- [x] 3.5 作るフォームの「サーバにつながない」、一覧の表示、`findWorkspace` の当て方
- [x] 3.6 CSP の meta (vite の plugin。Tauri のビルドに入れない。設定のテスト)
- [x] 3.7 部品のテスト (DOM) と browser-check のシナリオ (取り込み → つながないワークスペースで使う → 再読み込み)

## 4. サンプル (別のリポジトリ)

- [x] 4.1 `nomie-plugin-sample` (ブックマーク): core・ui・テスト (収束と形式の固定)・ビルド・readme (開発の流れ)。nomie の helper を `link:` で使って 1 つの実体に解決されることを確かめる
- [x] 4.2 ビルドしたものを browser-check のシナリオで取り込む (確かめ: 3.7)

## 5. 文書と確かめ

- [ ] 5.1 `pnpm run check`、`test:yield`、変異テスト (`pnpm run mutate --since <着手のコミット>`。このブランチには mutator が無いので、変異テストは mutator のブランチと合わせてから)
- [x] 5.2 architecture.md (プラグインの節、描画用プラグインの動的な読み込み、CSP) と backlog (2 段目・3 段目、Tauri の置き場所、外す口、写しから使い捨て) を直す
