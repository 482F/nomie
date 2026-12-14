# Tasks

検証のコマンドは、リポジトリのルートで実行する。テストは `pnpm --filter @nomie/test exec vitest run <ファイル>`、全体は `pnpm run check`。

## 1. 前提

- [x] 1.1 pinipi の change `workspace-id` が入っていることを確かめる (`../pinipi` の `client/src/communicator/interface.ts` の `loginWorkspace` が識別子を受け取り、結果の値を返す)。
      入っていなければ、この change を始めない
      結果 (2026-12-14): pinipi の `claude-duet/workspace-id` (3a8692e) で `loginWorkspace(workspaceId: string | null)` が `loggedIn`・`rejected`・`workspaceIdMismatch` を返す。
- [x] 1.2 tsutil の `createTableDef` で、1 行しか持てない表 (主キーを定数にする、など) を書けるかを読んで確かめ、結果をこのタスクの下に書き足す (design の Decision 1)。
      書けなければ、書く口を 1 つにする形にする
      結果 (2026-12-14): 書けない。`createTableDef` は列の定義と主キー (列の名前の配列) と unique を受け取るだけで、列の値を定数に縛る口 (CHECK) が無い (tsutil の `src/sql-store/interface.ts`)。書く口を 1 つ (`saveWorkspaceId`) にした。
      主キーは `workspaceId` にした (既定の主キー `id` では `saveAll` が `id` を求めるため)。

## 2. 識別子の表

- [x] 2.1 `client-core/src/internal-tables.ts` に表 `workspaceIdentity` (`workspaceId`: 文字列、notNull) を定義し、`internalOwners.workspace` に `tableOwner('identity', ...)` で足す。
      `client-core/src/db-format.ts` の `FormatOwnerKind` に `'identity'` を足す。識別子を読む関数と、保存する関数 (行が既にあれば例外) を置く (Decision 1)。
      `client-core/src/internal-tables.json` を直す。
      確かめ: `test/src/client-core/internal-tables.spec.ts` (形式の固定) が、直す前は落ち、直したあとで通ること。
      spec db-format の「識別子の表の記録」と「識別子の表の記録の無いワークスペース DB」のテスト (`test/src/client-core/db-format.spec.ts`)
      結果 (2026-12-14): internal-tables.spec は直す前に落ち、直したあとで通った。db-format.spec に 2 つのテストを足した。

## 3. 同期を許す口

- [x] 3.1 `client-core/src/operation-sync.ts` に `allowSync()` を足す。許す前は、検知した ally を記録するだけにし、自身の operation を配布せず、届いた配布 (`operate`) はログに書かずに成功を応答する。
      読むだけの要求には今と同じく応答する。許したら、記録した ally の問い合わせと取り寄せを検知した順に始める。`disconnect` で許していない状態に戻る。接続していないときの `allowSync()` は何もしない (Decision 3)。
      `test/src/helper/c2c.ts` の `connect` は、ログインのあとで `allowSync()` を呼ぶ。
      確かめ: spec operation-sync の「アプリが許すまで同期しない」の 3 つのシナリオ (問い合わせが届かないことは、A の側のハンドルに届いた要求を記録して見る) と、「接続はアプリが行う」の再接続のシナリオのテスト (`test/src/client-core/operation-sync.spec.ts`)
      結果 (2026-12-14): 3 つのシナリオのテストを足した。許す前の配布の門・added の門・接続していないときの検査・切断で戻すことを 1 つずつ外すと、それぞれテストが落ちることを確かめて戻した。
      再接続のシナリオは、`connectWithoutSync` で許さずに接続し直して確かめる。

## 4. ハンドルの接続

- [x] 4.1 `client-core/src/workspace.ts` の `connect` を、サーバへの接続の前に保存した識別子を `exclusive` の中で読む → サーバへの接続とログイン → `c2c.loginWorkspace(storedId)` → 保存した識別子が無ければ受け取った識別子を `exclusive` の中で保存する →
      `operationSync.allowSync()` → 接続済み、の順にする。`workspaceIdMismatch` は失敗の段階 `workspaceId` にする (`ConnectionState` の型に足す)。各段階の後で、閉じたか失敗になっていたら進まない (Decision 2)。
      `test/src/helper/c2c.ts` の `loginWorkspace` の呼び出しを新しい形にする。
      確かめ: spec workspace-handle の「接続の状態」の追加の 4 つのシナリオと、「識別子を保存するまで同期しない」のシナリオのテスト (`test/src/client-core/workspace.spec.ts`。
      保存の前で止めるには、保存先の口を差し替えて、識別子の表への書き込みを待たせる。止めている間は、ログへの書き込みでなく、A の側に B からの問い合わせが届かないことで見る
      (ログへの書き込みは `exclusive` の列で保存の後ろに並ぶので、許す時点が保存の前でも通ってしまう。design の Decision 3)。
      `allowSync()` を保存の前に移すとこのテストが落ちることを一時的に確かめてから戻す。サーバでの作り直しは pinipi の `deleteWorkspace` と `createWorkspace` で行う)。
      既存の接続の状態のテストが通ること
      結果 (2026-12-14): 4 つのシナリオと保存までの門のテストを足した (`SQL_YIELD` の 0 と 1 で通る)。`allowSync()` を保存の前に移すと門のテストが落ち、`loginWorkspace(null)` にすると作り直しのテストが落ちることを確かめて戻した。
      止める手段に、ファイルの保存先の口で文の字面を見て待たせる `beforeWorkspaceStatement` を足した。
- [x] 4.2 client-web の、接続の状態の失敗の段階を表示する箇所に `workspaceId` を足す (無ければ何もしない)。
      確かめ: `pnpm run type-check`
      結果 (2026-12-14): client-web は失敗の段階を表示しないので、何もしない。type-check は通った。

## 5. 文書と仕上げ

- [x] 5.1 `document/backlog.md` の「ワークスペースの同一性」(342-347 行) を消し、66-72 行の「ワークスペースの ID」を、入れたこと・既存のワークスペースを捨てたことに書き換える。
      新しい識別子を受け入れる口が無いこと (design の Decision 4) と、サーバの DB を失うと全端末が接続できないことを足す。
      確かめ: 書き換えた行を読み直し、design と食い違わないこと
- [x] 5.2 `document/architecture.md` に、ワークスペースの識別子 (サーバが作りログインで照合する。nomie はワークスペース DB に保存し、保存するまで同期しない) を、
      「サーバは中継のみ」か「使い始めと形式の変更」の節に、前提・考え直す条件・守る仕組みとともに足す。「DB ごとの形式の記録」の内部の持ち主の一覧に識別子の表を足す。
      確かめ: 書き足した行を読み直し、design と食い違わないこと
- [x] 5.3 `pnpm run check` が通ることを確かめる
