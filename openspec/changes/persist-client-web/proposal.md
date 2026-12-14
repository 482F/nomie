# Proposal

## Why

client-web は、端末 DB とワークスペース DB をメモリ上に読み込みのたびに作るので、再読み込みで登録も operation も消える。画面 ([3] の 4) を作っても使い始められない。
backlog の「次に作る順」の 1 (永続化、[4]) のうち、端末の層の保存と形式の記録 (A。change `persist-terminal`) は済み、残りの B (client-web で実際に永続化する) がこの change に当たる。

B の判断は、ブラウザでしか確かめられない前提 (入れ子の Worker、OPFS で開き直したときの照合、タブの引き継ぎ) に乗る。
試作 (コミットしていない。Chromium 141 の headless と vite の dev サーバ) で、口の形が OPFS に合うこと、入れ子の Worker、再読み込みの後に残ること、
Web Locks の `steal` での引き継ぎ、Worker が終わると DB のロックが手放されることを確かめた (design の Context)。

## What Changes

- client-web の保存先の口を OPFS (tsutil の sqlite-wasm の opfs-sahpool) にする。端末 DB は `/nomie/terminal`、ワークスペース DB は `/nomie/workspaces/<actorId>`。
  端末 DB は「開く」で開き、無ければ「作る」で作り、ほかの本体が先に作っていれば (空の origin で 2 つのタブが並ぶ) もう一度「開く」。
  ワークスペース DB は登録で「作る」、用意で「開く」(無ければ無いことを返す)、外すときに tsutil の消す API で消す
- tsutil に、開いていない OPFS の DB を消す API を足す (保存先のロックを取り、`.sahpool` を消し、空になったディレクトリを消す。開いている DB は消さない。既定では失敗し、開く処理と同じ `ifOpen: 'wait'` で閉じられるまで待てる。nomie は待つ扱いで呼ぶ)。
  tsutil は汎用のまま保つので、tsutil の別の change として起票する (design の Decision 2)
- **BREAKING** client-web の本体 (端末の層と境の本体の側) を、ページから専用の Worker に移す。画面とは MessagePort でつなぐ。
  ワークスペース DB と端末 DB の接続は、本体の Worker の中で、DB ごとの sqlite の Worker (tsutil) に置く (入れ子の Worker)。
  本体の Worker の入口は、DOM の無い型 (WebWorker の lib) で検査し、ページの module を import しない (lint)
- web 版は 1 つのタブだけが使う。後から開いたタブの本体が引き継ぎ (Web Locks の `steal`)、引き継がれたタブの本体は DB を開く待ちを取り下げ (tsutil の `signal`)、端末の層を閉じてから Worker を終える (`self.close()`)。
  引き継いだ本体は、前の本体が手放すまで DB を開くのを待つ (tsutil の `ifOpen: 'wait'`)
- 本体の用意の失敗 (端末 DB の形式の変化を含む) を通り道の向こうに知らせ、画面の側のつなぐ処理は新しい失敗 `TerminalSetupFailedError` (原因の種類を持つ) で reject する。
  状態を受け取る前に本体の Worker が `error` を出したときも、ページがつなぐ処理を同じ失敗にする
- 本体の端末の層が閉じたこと (引き継ぎを含む) を、通り道の向こうに知らせる。閉じた後の要求は、新しい失敗の種類 `TerminalClosedError` で失敗する
  (今は本体の側の閉じた後の `open`・`remove` が名前の無い `Error` で、境では `other` になる)
- **BREAKING** 境の本体の側は、pinipi の `SessionEndedError` を新しい失敗の種類「結果が分からない」(`ResultUnknownError`) に写して返す (`createWorkspaceOnServer` が途中で接続が終わったときの失敗。change `rely-on-session-end` の Decision 4 の残り)
- 起動時に、ページで `navigator.storage.persist()` を求める (結果は問わない)
- dev サーバの番号を 35942 に固定し、使えなければ起動しない (OPFS は origin ごとなので、番号が移ると保存したものが見えなくなる)
- 動作確認の画面 (`App.vue`) を、再読み込みの後に登録済みのワークスペースを使うようにする (今は毎回同じワークスペースを開き、2 回目は `AlreadyOpenError` になる)
- ブラウザでの確認: 再読み込み・並べて呼んだ operator・引き継ぎ・2 つのタブの競合 (空の origin を含む)・形式の変化を、headless の Chromium で複数のページを開いて確かめるスクリプトを置く (`pnpm run check` には入らない)

### 未決事項の決め方

backlog の「次に作る順」の 1 の B の項目の扱い:

- OPFS の保存先の口、tsutil の消す API、本体を Worker に置くこと、タブの引き継ぎ、本体の喪失の検出と「結果が分からない」失敗、`SessionEndedError` の写し: この change で作る (2026-12-14 にユーザーが決めた)。
  このうち本体の喪失の検出は、design の点検で守る場面が対象のブラウザで起きることを確かめられなかったので、外すことを design の「ユーザーが判断する点」の 3 で求める (この proposal は外す前提で書いた)
- design の点検で出た判断 (design の「ユーザーが判断する点」の 1〜5。勧める案の前提で書いた): 端末 DB の形式が変わったときは見える形で失敗し、何も消さない。前のタブを待つ。本体の喪失の検出を外す。dev サーバの番号を固定する。
  テストの実行環境と本番の SQLite の差はこの change で揃えない
- パスワードを「保存しない」選択肢かマスターパスフレーズか: この change では平文で保存したまま (2026-12-14 にユーザーが決めた。暗号化は別の PoC で扱う)
- `navigator.storage.persist()`: 起動時に求める。結果は問わない (2026-12-14 にユーザーが決めた。web 版は試用と割り切り、消されうることを受け入れる。Tauri 版はファイルに置く)
- 確かめるブラウザ: PC の Chromium だけ (2026-12-14 にユーザーが決めた。Firefox・Safari は確かめない)
- 画面と一緒に作る change に送るもの (2026-12-14 にユーザーが決めた): 保存した接続の設定を入れ直す口と登録のプラグインを足す口、端末 DB を失ったことの検出、
  起動時の再試行で broken になった operation の知らせ、保存の失敗の知らせ
- 用意がすべての登録を開き終わるまで待つこと (`persist-terminal` のいちばん自信の無い点): 待つまま残す (design の Decision 6。前提は確かめていない)

## Capabilities

### New Capabilities

- `web-host`: client-web の本体の置き場所と保存先 (OPFS の保存先の口、本体の Worker、1 つのタブだけが使うことと引き継ぎ、状態の前の Worker の失敗、保存領域の持続化の要求)

### Modified Capabilities

- `terminal`: 本体の端末の層が閉じたことを通り道の向こうに知らせ、閉じた後の要求を `TerminalClosedError` にする。用意の前から通り道をつなぎ、用意の失敗をつなぐ処理の `TerminalSetupFailedError` にする
- `workspace-handle`: `createWorkspaceOnServer` が途中で接続が終わったときの失敗を「結果が分からない」にする

## Impact

- client-core: `errors.ts` (`ResultUnknownError`・`TerminalClosedError` と種類の表、`TerminalSetupFailedError`)、`terminal.ts` (閉じた後の失敗の型、閉じたことの event、開けなかった理由の分け方を用意の失敗にも使う)、
  `terminal-channel/serve.ts` (用意の promise を受け取る、用意の失敗と閉じたことの知らせ、`SessionEndedError` の写し)、`terminal-channel/connect.ts` (用意の失敗、閉じたことの知らせ、閉じた後の要求)、`terminal-channel/type.ts`、
  `tsconfig.json` (`lib` を WebWorker に)
- client-web: `host.ts` を本体の Worker の入口にする (OPFS の保存先の口、引き継ぎ)、`terminal.ts` (Worker を作ってつなぐ、状態の前の Worker の `error`、`persist()`)、
  `App.vue`、`vite.config.ts` (番号の固定、必要なら Worker の設定)、`tsconfig.host.json` (本体の Worker の型)、`scripts/` (ブラウザでの確認)、eslint の client-web の境界の規則
- tsutil: OPFS の DB を消す API (別の change)
- test: `test/src/helper/terminal.ts` (用意の失敗を通り道の向こうで受ける口)、境と `createWorkspaceOnServer` のテスト
- 保存したデータに残るもの: この change から、ブラウザの OPFS に実際に保存される。A で決めた形 (端末 DB の登録の表、両方の DB の形式の記録、ログの DDL とコアの形式の版、ビルトインの形式) と、
  この change で決める OPFS の置き場所の名前が、ここから戻せなくなる。保存先は dev サーバの origin (`localhost:35942`)
