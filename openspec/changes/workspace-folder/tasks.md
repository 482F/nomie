# Tasks

## 0. 先に確かめる

- [ ] 0.1 web 版で、端末固有の DB を足したときのメモリを測る (ワークスペース 1・5 個、Chromium の本体の Worker と入れ子の Worker の合計)。確かめ方: 数値を design のユーザーが判断する点の 4 に書く。許容できなければ、実装の前にユーザーと案 (a)・(b) を決める
- [ ] 0.2 前の版の端末 DB の照合 (今の `registrationsTableDef` と記録の表) を、前の版の固定ファイルの記録で通ることを確かめる (移行の口が前の版の形だけを読むこと)。確かめ方: 前の版の `internal-tables.json` の `terminal` の記録を固定のテストに残し、それと照合して通る

- [ ] 0.3 spec の delta を、意味の変わる既存の要件 (terminal の「ワークスペースを開いて一覧に加える」「本体の端末の層を閉じる」「用意の結果を通り道の向こうに知らせる」「保存した接続の設定を変える」、db-format の「形式の違う DB を開かない」) まで広げ、design-critic に読ませ直す

## 1. 本体

- [ ] 1.1 `internal-tables.ts`: DB の種類 `local` (形式の記録の表・登録の表・`device_values`)。中身の DB の持ち主から `device_values` を外す。前の版の端末 DB の持ち主は、移行のためだけに残す。`internal-tables.json` を手で直す。確かめ方: `internal-tables.spec.ts` と `db-format.spec.ts` の「DB の表は正規の形」「開いた DB の表と索引」
- [ ] 1.2 `terminal.ts` の `TerminalStorage` をフォルダの ID で引く形にし、test の helper (`createMemoryStorage`・`createFileStorage`) を合わせる。門 (`storage.gate`) にフォルダの口を足す。確かめ方: 型検査
- [ ] 1.2b 端末固有の DB の列の部品 (`LocalDb`。Decision 8)。確かめ方: `device_values` のトランザクションの途中に登録の書き込みを挟むテストが、`test` と `test:yield` で通る
- [ ] 1.3 `terminal.ts`: 用意 (フォルダの一覧・Decision 4 の表)、`open` の順、`remove` の順、`changeConnection` とログイン中のユーザの保存を、項目の端末固有の DB に書く。確かめ方: terminal の spec の「作る順と、作りかけと消しかけの残りを片付ける」「登録を読めないフォルダ」と、変えたシナリオが `test` と `test:yield` で通る
- [ ] 1.4 `blob/device-values.ts`・`workspace-blobs.ts`: 端末固有の値を端末固有の DB に置き、`discard()` の書き戻しをやめて `Promise<void>` にする。確かめ方: blob-store と db-format の変えたシナリオ、`blob-sync` の既存のシナリオ
- [ ] 1.5 移行 (terminal の「前の版の登録を移す」)。確かめ方: 前の版の形で端末 DB とワークスペース DB を作ったファイルの保存先から用意するテスト。1 行を写した後に止める・写した登録を外してから用意し直す (外した登録が戻らない)
- [ ] 1.6 `terminal-channel/`: 開けなかった項目の `serverUrl`・`workspaceName` を `string | null` に、理由に「端末固有の DB が無い」を足す。確かめ方: 型検査と境のテスト

## 2. 画面

- [ ] 2.1 一覧 (`EntryItem.vue`) と `labels.ts`: 登録を読めない項目を「登録を読めないワークスペース」と出し、外せるようにする。URL から登録を探す `findWorkspace` が名前の無い項目を扱う。確かめ方: `HomePage.dom.spec.ts` に足したシナリオ
- [ ] 2.2 ui-shell の「端末 DB の形式が変わったための失敗」の文言を、前の版の端末 DB のときだけに合わせる。確かめ方: `ShellRoot` のテスト

## 3. web 版

- [ ] 3.1 `client-web/src/host.ts`: OPFS の置き場所 (web-host の「OPFS の保存先」)、フォルダの一覧、フォルダを消す口、前の版の端末 DB の口。確かめ方: `browser-check.ts` の web-host のシナリオ
- [ ] 3.2 `scripts/check-page/` と `browser-check.ts`: 前の版の登録が残る (前の版 `ee9100d` をビルドした画面で登録してから、新しい版で開く)、端末固有の DB の形式の違い、残ったフォルダ。確かめ方: `node client-web/scripts/browser-check.ts`

## 4. 確かめる

- [ ] 4.1 `pnpm run check` (4 コアでは `--maxWorkers=2`)
- [ ] 4.2 `node test/src/script/mutate.ts --since <着手したときのコミット>` の生き残りを見る

## 5. 仕上げ

- [ ] 5.1 db-format・format-lock・plugin・ui-shell の spec の「端末 DB」を、端末固有の DB に言い換える (要件の意味が変わる箇所は delta に足す)
- [ ] 5.2 `document/architecture.md` (「端末固有の情報をワークスペース DB に持たない」「DB ごとの形式の記録」「ワークスペースを開く関数とハンドル」「大きい中身は blob にしてログの外に置く」)、
      `document/backlog.md` (「遅延読み込みと添付ファイル」の 1 を消し、複製の検出・OS の資格情報の保管庫・移行のコードを消す時期を残す。[4] の「端末 DB を失ったことの検出」「端末 DB の形式が変わったときにやり直す口」を今の形に)、`CLAUDE.md` の構成の説明を今の状態に合わせる
