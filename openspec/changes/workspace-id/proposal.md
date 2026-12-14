# Proposal

## Why

ワークスペースを識別する値が無い。同じ名前とパスワードでサーバのワークスペースを作り直すと、作り直す前のワークスペース DB を持つ端末が、作り直したワークスペースの ally になり、
捨てたはずの operation が流れ込む (backlog の「ワークスペースの同一性」。architecture.md の「使い始めと形式の変更」の、ワークスペースを捨てる運用で起きる)。

pinipi の change `workspace-id` で、サーバがワークスペースの作成ごとに識別子を作り、ログインで照合するようになる (2026-12-14 にユーザーが、識別子をサーバが作りログインで照合する案を選んだ)。
nomie は、識別子をワークスペース DB に保存してログインで送り、照合を通ったときだけ同期する。

## What Changes

- ワークスペース DB に、サーバのワークスペースの識別子を 1 つ持つ内部の表を足す (新しい内部の持ち主)。DB を作るときは空で、最初のログインの成功で受け取った識別子を保存する。
- ハンドルは、ワークスペースのログインで、保存した識別子 (無ければ `null`) を送る。成功したら、保存した識別子が無ければ受け取った識別子を保存してから、接続済みになる。
  識別子の不一致は、新しい失敗の段階 (ワークスペースの識別子) とする。
- 同期 (`operationSync`) は、アプリが同期を許すまで ally とやりとりしない。ハンドルは識別子を保存したあとで許す
  (保存の前に ally のデータを受け取って落ちると、データを持ったまま識別子を持たない DB が残り、次は照合を素通りする)。
- **BREAKING**: この change より前に作ったワークスペース DB は、内部の持ち主の記録が欠けるので「形式の変化」で開けない。一覧から外して登録し直す (同期していない operation を失う。
  backlog の 66-72 行で、2026-12-14 にユーザーが承認した扱い)。
- **BREAKING**: pinipi の change `workspace-id` を入れたサーバとクライアントが要る。前のサーバにはログインできない。

## Capabilities

### New Capabilities

なし

### Modified Capabilities

- `workspace-handle`: 「接続の状態」に、識別子の送信・保存・不一致の失敗を加える。識別子を保存するまで同期しないことを加える。
- `operation-sync`: アプリが許すまで ally とやりとりしない要件を加える。
- `db-format`: 内部の持ち主に、ワークスペースの識別子の表を加える。

## Impact

- コード: `client-core/src/internal-tables.ts` (表と持ち主)・`client-core/src/db-format.ts` (持ち主の種類)・`client-core/src/workspace.ts` (接続の手順と失敗の段階)・
  `client-core/src/operation-sync.ts` (同期を許す口)・`client-core/src/internal-tables.json` (形式の固定)
- API: `ConnectionState` の失敗の段階に `workspaceId` が加わる (画面の側の表示に効く)
- 保存するデータ: ワークスペース DB に表が 1 つ加わる。既存のワークスペース DB は開けなくなる
- 依存: pinipi の change `workspace-id` (`loginWorkspace(workspaceId)` と結果の値、`loggedIn` の前に ally を発行しないこと)。pinipi を先に入れる
- テスト: `test/src/helper/c2c.ts` の `loginWorkspace` の呼び出し、`test/src/client-core/workspace.spec.ts` の接続の状態、db-format のテスト
- 文書: `document/backlog.md` の「ワークスペースの同一性」と 66-72 行、`document/architecture.md`
