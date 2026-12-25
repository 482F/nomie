# Tasks

## 0. 先に確かめる

- [x] 0.1 登録の行に名前を足して用意し直すと、足したプラグインの過去の operation をほかの端末から受け取るか。確かめ方: 使い捨ての試作のテストが `test` と `test:yield` で通る (2026-12-25。design の Context)

## 1. 本体

- [x] 1.1 `terminal.ts`: `createTerminal` の `ensurePlugins`。用意で足して書き、開く (Decision 1・2・3)。確かめ方: terminal の spec の「用意のときに登録にプラグインを足す」のシナリオが `test` と `test:yield` で通る
- [x] 1.3 ビルトインのプラグインを 1 つずつ外した登録を作り、足す一覧にビルトインのすべてを渡して用意し直すと開けることを、ビルトインの一覧を回して確かめる (新しいビルトインを足したときに、足す経路が通ることを固定する)。確かめ方: そのテストが通る
- [x] 1.2 test の helper (`serveSetup`・`setupTerminal` の `restart`・`setupFileTerminal`) が足す一覧を渡せる。確かめ方: 型検査と 1.1 のテスト

## 2. web 版

- [x] 2.1 `client-web/src/host.ts`: ビルトインのすべての名前を渡す (Decision 4)。確かめ方: 2.2
- [x] 2.2 `scripts/check-page/` (tag だけで開く口を足す) と `browser-check.ts`: web-host の「足りないビルトインを足す」(sqlite-wasm で、記録の無いプラグインのテーブルを作る経路)。確かめ方: `node client-web/scripts/browser-check.ts --only ビルトイン`

## 3. 文書と確かめる

- [x] 3.1 `document/architecture.md` の「ワークスペースを開く関数とハンドル」の用意の項に足すことを書く。`document/backlog.md` の 2 つの項目 (「次に作る順」の 1 と「遅延読み込みと添付ファイル」の 2) を済みにする。
      architecture.md の状態「プラグインを後から導入したときの扱いは未実装」と、backlog の「同期の改善」の「プラグインを後から導入したときの扱い」(過去の operation が無い) を、試作で分かったこと (つながったときの取り寄せで届く) に合わせて直す
- [x] 3.2 `pnpm run check`、変異テスト (`--since` この change の前のコミット)
      (2026-12-25: 変異テストの生き残り 2 件のうち、足す名前が無いときに行を書きに行かないことはテストで埋めた。
      `savePlugins` の await を外す変異は残る。書き込みは端末固有の DB の列に積まれ、失敗はその中で捕まえるので、node:sqlite のテストでは結果が変わらない)
