# Tasks

検証のコマンドは、リポジトリのルートで実行する。テストは `pnpm --filter @nomie/test exec vitest run <ファイル>`、全体は `pnpm run check`。

## 1. 試行の打ち切り

- [x] 1.1 `client-core/src/workspace.ts` に `connectUntil(c2c, settings, signal)` を置く。pinipi の `connect` に `signal` を渡し、返ったら、`signal` が中断済みなら接続の `hac` を中断して reject し、そうでなければ `signal` の中断で接続の `hac` を中断するように結び付け、接続の `hac` の中断で結び付きを外す (Decision 1)。
      `createWorkspaceOnServer` を、上限で AbortController を中断する形にし、`c2cConnection` の変数を除く。
      確かめ: `test/src/client-core/workspace.spec.ts` に、握手に答えないサーバで `createWorkspaceOnServer` が上限のあとに `ResultUnknownError` で reject し、サーバの側の TCP の接続が閉じるテストを足す

## 2. 再接続

- [x] 2.1 `openWorkspace` の `connect()` を、試行ごとの関数 (自分の AbortController と段階を閉じ込め、接続の終わりまで続く) と、試行を 1 本ずつ繰り返すループに分ける (Decision 1)。
      試行の関数は、閉じたあとは何もしない状態の口を受け取り、リスナを `finally` で外し、打ち切っても pinipi の `connect` の決着を待ってから終わる。接続し直すかを結果として返し、拒否の 3 か所だけが接続し直さない (Decision 2)。
      接続の終わりは、c2c の `disconnect` の event ではなく、試行の接続の `hac` の中断で知る。試行の上限 (Decision 4) を `setTimeout` で置き、ワークスペースのログインの応答で外す。
      閉じる処理は、今の試行を中断し、再試行の待ちのタイマーを外す
- [x] 2.2 間隔を求める純粋な関数 (試行の回数 → ミリ秒) を置き (Decision 3)、`createTerminal` の `reconnect` (`initialIntervalMs`・`maxIntervalMs`・`attemptTimeoutMs`。省略すると既定) を `openWorkspace` に渡す
- [x] 2.3 `ConnectionState` の失敗に `retrying` を足し (Decision 5)、`client-web/src/shell/labels.ts` で、`retrying` の失敗と切断に「。自動で接続し直します」を足す
- [x] 2.4 `operation-sync.ts` の外れた ally の確かめのコメントを、Decision 6 の理由に直す

## 3. テスト

- [x] 3.1 `test/src/client-core/workspace.spec.ts` の「接続の状態」のテストを、spec の変更に合わせて直す (失敗の状態の `retrying`、接続を受け付けないサーバとログインの前に切るサーバで接続中に戻る、誤ったサーバとワークスペースのパスワードと作り直したワークスペースで戻らない、閉じたあとに試みない)。
      導出より短い上限で、サーバの側で同時に開いている接続が 1 本までであるテストを足す。
      a とサーバの間を切れる TCP の中継 (`node:net`) を用意し、「接続済みから切断する」のテストを足す。
      「握手に答えないサーバ」「サーバのログインに答えないサーバ」のテストを足す。間隔の関数のテストを足す
- [x] 3.2 `test/src/client-web/shell` に `connectionLabel` のテストを足す (`retrying` が true と false の失敗、切断)。`client-web/scripts/browser-check.ts` を走らせ、画面が開いて接続済みになることを確かめる (chromium の無い環境では走らせられないので、そのときはユーザーに走らせてもらうよう報告に書く)。
      2026-12-16: この環境に chromium が無く、走らせていない。ユーザーに頼む
- [x] 3.3 `node test/src/script/mutate.ts --since <この change の前のコミット>` を走らせ、残った変異にテストを足すか、残す理由を書く
- [x] 3.4 `pnpm run check` を通し、変えたファイルに `prettier --check` を通す

## 4. 文書

- [x] 4.1 `document/backlog.md` の [4] の「自動の再接続」と「接続を保ったまま応答しないサーバ」を、済んだことと残ること (接続済みのまま応答しない接続の検知、今すぐ接続し直す操作) に直す。
      `document/architecture.md` の「ワークスペースを開く関数とハンドル」と「同期」の再接続の記述を直す。
      実機で確かめる項目 (ネットワークの切断とスリープのあとに再接続するか、導出に掛かる時間) を backlog に積む
- [x] 4.2 archive して specs に反映する
