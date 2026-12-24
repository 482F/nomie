# Proposal

## Why

新しい端末がワークスペースの operation を取り寄せるとき、1 件ごとに確定するので、件数に比例して遅い。
普通のプロファイルの chromium の OPFS で、500 件ずつの受信で 5000 件に 31 秒かかる。1 回の受信 (500 件まで) を適用する約 3 秒の間、画面の読み取りと投稿も待つ。
flush (ディスクへの書き込みを待つ処理) が 1 回 5 ms の端末を想定した模擬では、1000 件で 38 秒かかった。

backlog [4] の「受信と投稿の速さ」に当たる。そこに書いた「200 件で 19〜23 秒」は、測り方のために約 10 倍に出ていた (design の Context)。
それでも、数千件を持つワークスペースに端末を足すときの待ち時間として残るので、受信は直す。投稿は 1 件 約 6 ms なので直さない。

## What Changes

- 受信した operation の適用の 1 周 (と、続く waiting の再試行の 1 周ずつ) を、1 つのトランザクションで行い、operation ごとに SAVEPOINT で包む。
  起動時などの再試行 (`retryUnapplied`) も同じ。5000 件の受信が 31 秒から 8 秒になる (試作で測った)
- `applied` と `broken` の通知を、その周を確定した後に、これまでと同じ 1 件ずつ・起きた順で出す (今は 1 件の確定ごと)
- consumer が求めた作り直し (`RebuildRequiredError`) を、その周を確定した後に行う (今はその場)
- まとめた確定が失敗したら (容量の不足など)、今と同じ 1 件ずつの確定でやり直す
- browser-check が、シナリオと端末ごとに普通のプロファイルでブラウザを起動する (今はシークレットウィンドウと同じ扱いのコンテキスト)

consume の結果の分け方、適用した結果、保存するデータと通信の形式は変えない。

## Capabilities

### New Capabilities

(なし)

### Modified Capabilities

- `operation-log`: 受信した operation の適用と再試行の確定の単位、通知の時点、まとめた確定が失敗したとき
- `table-rebuild`: 実行時の作り直しを行う時点

## Impact

- `client-core/src/plugin-runtime.ts` (`apply` と `applyAll`)
- `client-web/scripts/browser.ts`・`browser-check.ts`
- `test/src/client-core/plugin-runtime.spec.ts`・`table-rebuild.spec.ts`
- `document/architecture.md`・`document/backlog.md` (速さの数を、普通のプロファイルで測り直したものに直す)
- client-web の画面・pinipi・tsutil・operation の形式・表の定義は変わらない
