# Tasks

## 0. 先に確かめる

- [x] 0.1 web 版で、端末固有の DB を足したときのメモリを測る (ワークスペース 1・5 個、Chromium の本体の Worker と入れ子の Worker の合計)。確かめ方: 数値を design のユーザーが判断する点の 4 に書く。許容できなければ、実装の前にユーザーと案 (a)・(b) を決める
      (2026-12-24: 空の DB 1 つで描画プロセスの RSS が約 15 MB 増え、3 つずつ 15 個まで線形。ユーザーが承認した見込みの 14 MB と同じ程度なので、そのまま進める。測った台本は使い捨てで、リポジトリに入れない)


## 1. 本体

- [x] 1.1 `internal-tables.ts`: DB の種類 `local` (形式の記録の表・登録の表・`device_values`)。中身の DB の持ち主から `device_values` を外す。`internal-tables.json` を手で直す。確かめ方: `internal-tables.spec.ts` と `db-format.spec.ts` の「DB の表は正規の形」「開いた DB の表と索引」
- [x] 1.2 `terminal.ts` の `TerminalStorage` をフォルダの ID で引く形にし、test の helper (`createMemoryStorage`・`createFileStorage`) を合わせる。門 (`storage.gate`) にフォルダの口を足す。確かめ方: 型検査
- [x] 1.2b 端末固有の DB の列の部品 (`LocalDb`。Decision 8)。確かめ方: `device_values` のトランザクションの途中に登録の書き込みを挟むテストが、`test` と `test:yield` で通る
- [x] 1.3 `terminal.ts`: 用意 (フォルダの一覧・Decision 4 の表)、`open` の順、`remove` の順、`changeConnection` とログイン中のユーザの保存を、項目の端末固有の DB に書く。確かめ方: terminal の spec の「作る順と、作りかけと消しかけの残りを片付ける」「登録を読めないフォルダ」と、変えたシナリオが `test` と `test:yield` で通る
- [x] 1.4 `blob/device-values.ts`・`workspace-blobs.ts`: 端末固有の値を端末固有の DB に置き、`discard()` の書き戻しをやめて `Promise<void>` にする。確かめ方: blob-store と db-format の変えたシナリオ、`blob-sync` の既存のシナリオ
- [x] 1.6 `terminal-channel/`: 開けなかった項目の `serverUrl`・`workspaceName` を `string | null` に、理由に「端末固有の DB が無い」を足す。確かめ方: 型検査と境のテスト

## 2. 画面

- [x] 2.1 一覧 (`EntryItem.vue`) と `labels.ts`: 登録を読めない項目を「登録を読めないワークスペース」と出し、外せるようにする。URL から登録を探す `findWorkspace` が名前の無い項目を扱う。確かめ方: `HomePage.dom.spec.ts` に足したシナリオ
- [x] 2.2 ui-shell の「端末 DB の形式が変わったための失敗」の表示 (サイトのデータを消す案内) を無くす。確かめ方: `ShellRoot` のテスト

## 3. web 版

- [x] 3.1 `client-web/src/host.ts`: OPFS の置き場所 (web-host の「OPFS の保存先」)、フォルダの一覧、DB ごとに消す口と空のフォルダを消す口 (再帰なしの `removeEntry`)、ロック `nomie:host-closed`。確かめ方: `browser-check.ts` の web-host のシナリオ
- [x] 3.2 `scripts/check-page/` と `browser-check.ts`: 前の版のフォルダが名前の無い項目になって外せる、端末固有の DB の形式の違い、残ったフォルダ。確かめ方: `node client-web/scripts/browser-check.ts`

## 4. 確かめる

- [x] 4.1 `pnpm run check` (4 コアでは `--maxWorkers=2`)
- [x] 4.2 `node test/src/script/mutate.ts --since <着手したときのコミット>` の生き残りを見る
      (2026-12-24、`--since ee9100d`: 生き残り 17 件 (実行するテストが無い 2 件を含む)。7 件はテストを足して埋めた (空のフォルダを消し終わってから resolve する、表の無いワークスペース DB は無いと同じ、
      作る途中の印を先に書く・書けなければ作らない、外す印を書けなければ何も消さない、残りやフォルダを消せないときの `console.error`)。
      残りは結果の変わらない変異: async の関数の `return` の前の `await` (`noRegistration`・`openSession`・`createWorkspaceDb`)、
      node:sqlite の同期的に閉じる接続の `close` の `await` (`local-db.ts`・`hasWorkspaceDb`・`readFolder`・外すときと作る失敗の後始末)、
      項目の無いキーの後始末の条件 (`removingByKey`)、閉じた後の `valuesOf` の検査 (画面の側からは、閉じたハンドルが先に失敗するので届かない防御))

## 5. 仕上げ

- [x] 5.2 `document/architecture.md` (「端末固有の情報をワークスペース DB に持たない」「DB ごとの形式の記録」「ワークスペースを開く関数とハンドル」「大きい中身は blob にしてログの外に置く」)、
      `document/backlog.md` (「遅延読み込みと添付ファイル」の 1 を消し、複製の検出・OS の資格情報の保管庫を残す。[4] の「端末 DB を失ったことの検出」「端末 DB の形式が変わったときにやり直す口」を今の形に)、`CLAUDE.md` の構成の説明を今の状態に合わせる
