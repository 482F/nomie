# Tasks

## 1. 本体

- [x] 1.1 `workspace.ts`: 接続のループを、拒否された失敗でも終わらせず、`reconnectWith` で新しい設定からやり直す形にする。確かめ方: `workspace.spec.ts` の「接続の状態」が通り、`change-connection.spec.ts` で、接続済み・試行の途中・再試行の待ち・拒否のそれぞれから替えるテストが通る
- [x] 1.2 `terminal.ts`: `changeConnection`、一覧の変化の種類 `updated`、`close` が途中の変更を待つこと。確かめ方: `change-connection.spec.ts` に足した spec のシナリオ (書けない・外す・閉じる・続けて変える・同じ URL) が、`test` と `test:yield` で通る
- [x] 1.3 `terminal-channel/`: 要求 `changeConnection` と知らせ `updated`、画面の側の `changeConnection`。`serve.ts` の `listen` と `connect.ts` の `onNotification` を、種類の扱い忘れが型エラーになる `switch` にする。ハンドルから `serverUrl` を除く。確かめ方: 型検査と、知らせにパスワードが含まれないテスト
- [x] 1.4 中継サーバを DB ごと移すテスト。`helper/c2c.ts` の `startRelayServer` に、DB のファイルのパスを渡せるようにする。確かめ方: 未同期の operation がほかの端末に届く

## 2. 画面

- [x] 2.1 `ConnectionForm.vue` と `EntryItem.vue` の「接続の設定」、`labels.ts` の文言。URL の検査を `WorkspaceForm.vue` と共通にする。確かめ方: `HomePage.dom.spec.ts` に足した ui-shell のシナリオ
- [x] 2.2 `WorkspaceHeader.vue` と `WorkspaceForm.vue` が、サーバの URL を一覧の項目か入れた設定から読む。確かめ方: 型検査と `WorkspacePage.dom.spec.ts`

## 3. 確かめる

- [x] 3.1 `browser-check.ts` に「接続の設定を変える」を足す (変えて再読み込みしても残り、つながる)。確かめ方: `node client-web/scripts/browser-check.ts`
- [x] 3.2 `pnpm run check` を通し、`node test/src/script/mutate.ts --since <着手したときのコミット>` の生き残りを見る
      (`mutate.ts` は 1 回 60 秒の打ち切りに全テストが収まらないので、変えた箇所の変異 21 個を手で選び、`change-connection.spec.ts` で回した。残ったのは 2 個:
      拒否されたあとも時間で接続し直す変異は `workspace.spec.ts` が見る。`reconnectWith` の、閉じたあとは何もしない検査を外す変異は、端末の層から届かない防御)

## 4. 仕上げ

- [x] 4.1 `document/architecture.md` (「ワークスペースを開く関数とハンドル」「ワークスペースの識別子」(考え直した結果) 「メンバーを外すときはパスワードを変える」)、`document/backlog.md` (「次に作る順」の 1 と [4] から済んだものを消し、サーバのワークスペースのパスワードを変える画面、まとめて変える口、新しい識別子を受け入れる口 (要る場合 2 つ) を残す)、
      `readme.md` (中継サーバを移す手順) を今の状態に合わせる
