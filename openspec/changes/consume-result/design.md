# Design

## Context

- 受信した operation は `plugin-runtime.ts` の `apply` が 1 件ずつ「consume + `markApplied`」をトランザクションで行い、
  例外なら `consumeFailed` を出して偽を返す。`retry` は `applied = 0` の全件を 1 周する
- `LoadedPlugin.consume` (`definer/index.ts` の `createConsume`) は type・版・body を検査してから consumer を呼び、
  検査の失敗は `UnsupportedOperationError` か普通の `Error` で投げる
- ログの `operations.applied` は 0 / 1 で、未適用の部分索引は `WHERE applied = 0`
- `operated` は operation-sync (`operation-sync.ts`) が配布に、`consumeFailed` は client-web の `usable.ts` とテストが購読している
- 現在のユーザは `operationLog` の初期化の引数 `currentUser` だけが知っている (手元の operation の `user` に付ける)
- テスト用の item プラグインの `addNote` は、外部キーの違反 (普通の例外) で「参照先が未着」を表している

## Goals / Non-Goals

**Goals:**

- consume の結果を、plugin-runtime の中の 1 か所で 4 つの状態に写す
- allow の評価を、受信・手元の operator・`can` で同じ関数 (プラグインの `allow`) に通す

**Non-Goals:**

- ビルトインのプラグイン (tag) に allow を書くこと (message での使い方は [3])
- 作り直しの replay (テーブルは作り直す、[4])。replay で `applied` を出さないことは、作るときに守る
- broken の画面での扱い (backlog の「client-web」)
- 通知するかの判定関数と端末の層 (「通知は consume の外で決める」の残り)
- waiting の誤用 (普通の例外を投げる consumer) の検出 (収束のテスト、[2] の 5)

## Decisions

### 1. allow の評価はプラグインの consume の中に置き、結果を値で返す

`LoadedPlugin.consume(operation)` を `Promise<'applied' | 'ignored'>` にし、type・版・body の検査 → allow → consumer の順に行う。
allow が偽なら consumer を呼ばずに `'ignored'` を返す。`WaitingError` とそれ以外の例外はそのまま投げる。
あわせて `LoadedPlugin.allow(operation, user)` (検査と allow だけを行い `Promise<boolean>` を返す) を足し、`can` が使う。

- 理由: body の検査を通った値だけを allow に渡せる。検査と allow の順を runtime と `can` で重複して書かない
- 代案: runtime が consume の前に allow を別に呼ぶ (architecture.md の書き方に近い)。検査を 2 回するか、検査を runtime に出す必要があり採らない。
  振る舞い (consume の前に評価し、偽なら consumer を呼ばない) は同じ
- 手元の operator では、`operate` が `'ignored'` を受けたら拒否のエラー (`NotAllowedError`。plugin, type を持つ) を投げてトランザクションごとロールバックする。
  allow は各 operation の consume の直前に評価されるので、同じ呼び出しの前の operation の結果を読める

### 2. allow の定義

`.allow(({ repo }) => ({ ... }))` を `SchemaDefiner` に足す (`.schema` の後でだけ書ける)。
キーは schema の type の部分集合で、余分なキーは型 (`never`) と `define()` の実行時の検査で落とす (consumer の `assertSameTypes` の部分集合版)。
関数の型は `({ user }: { user: string | null }, body: BodyOf<...>) => boolean | Promise<boolean>`。
`repo` は `ReadRepositoryOf<Def>`。`PluginDefinition.allow` は書かなければ `() => ({})`。
plugin-manager は consumer と同じく読み込むときに 1 回呼び、`read` だけを渡す。

- 戻り値に Promise を許すのは、読む側のリポジトリ (`store.sql ... .fetch()`) が非同期のため (backlog の `boolean` を広げた)
- 第 1 引数は `{ user }` だけにする (backlog の通り。`id` や `actor` で判定させない)

### 3. `WaitingError` はクラスとして export する

`definer/index.ts` (`UnsupportedOperationError` の隣) に `class WaitingError extends Error` を置き、`reason` を受け取る。
runtime は `error instanceof WaitingError` で見分ける。

- 理由: `throw` が書き手に見える (ユーザーと決めた)。`throw` の書き忘れは lint の未使用の式で拾える
- 代案: `waiting(reason): never` の関数、consumer の context の `wait`。採らない

### 4. ログの `status` 列

`applied INTEGER` を `status TEXT NOT NULL CHECK (status IN ('applied','ignored','waiting','broken'))` に置き換える。
部分索引は `ON operations (lamport, id) WHERE status IN ('waiting', 'broken')`。
writer の `markApplied(id)` を `setStatus(id, status)` に置き換え、`recordLocal` は `'applied'`、`recordReceived` は `'waiting'` で入れる。
`getUnapplied(statuses = ['waiting', 'broken'])` で絞り込み、テスト用に `getStatus(id)` を読む手段に足す。

- 受信した直後を waiting にするのは、記録 (1 つのトランザクション) と適用 (1 件ずつ) が別なので、間で止まっても起動時の `retryUnapplied` で拾えればよく、
  専用の「未試行」の状態を足すほどの差が無いため
- 移行は作らない (試用中はワークスペースを捨てる。既存の DB は `CREATE TABLE IF NOT EXISTS` で古い列のまま残るので、捨てる必要がある)

### 5. 失敗の状態の書き込み

`apply(operation)` はトランザクションの中で consume し、結果 (`'applied'` / `'ignored'`) を `setStatus` してコミットする。
例外ならロールバックの後、別の短いトランザクションで `setStatus(id, 'waiting' | 'broken')` を書く (waiting から broken、broken から waiting に変わりうる)。
`apply` は状態を返し、呼び出し元が `applied` の数を数える。

### 6. 再試行

`retry(statuses)` は、まず `getUnapplied(statuses)` を 1 周し、その周で 1 件以上が applied になったら `getUnapplied(['waiting'])` の周を、applied が 0 件の周まで繰り返す。

- 受信の後: `applyReceived` で 1 件以上が applied のときに `retry(['waiting'])`
- `retryUnapplied`: `retry(['waiting', 'broken'])`
- 周を繰り返すのは、waiting どうしの前後 (`lamport` の小さいものが大きいものを待つ) で次の受信まで取り残さないため。
  周ごとに applied が 1 件以上なので、回数は waiting の件数で抑えられる
- 「新しい operation を 1 件以上適用できたとき」の数え方は applied だけにする。ignored は状態を変えないので、待っているものを解消しない

### 7. event

```ts
applied: { operations: StampedOperation[]; origin: 'local' | 'received' }
broken: { operation: StampedOperation; error: unknown }
```

- `operated` と `consumeFailed` は削除する。operation-sync は `applied` の `origin === 'local'` を配布する
- 受信分は `apply` のコミットの後に 1 件ずつ出す (再試行で applied になったものも `'received'`)
- event はコミットの後、次の operation の適用の前に同期的に出す (今の `consumeFailed` と同じ)。リスナがログを読み直すと、通知した分までのコミットが見える
- invalidOperation と seqConflict は変えない

### 8. `can`

`expose` の公開面に `can.<type>(...args)` を足す。`operationLog.exclusive` の中で、operation の関数を呼び (operation の関数は記録の前に動き DB を変えない)、
各 operation の版を付けたうえで `getPlugin(op.plugin).allow(op, currentUser())` を順に評価する。
1 つでも偽か `WaitingError` なら偽、他の例外は reject。

- exclusive に入るのは、他の処理のトランザクションの途中 (ロールバックされうる) の状態を読まないため
- 現在のユーザは `operationLog` が持つ `currentUser` を読む手段 (`currentUser()`) を足して引く。端末固有の値をもう 1 か所に渡さない
- 今の DB の状態で評価するので、同じ呼び出しの前の operation が作る record を後の operation の allow が読むと、偽 (waiting) になる。
  operator はトランザクションの中で順に評価するので通る (Risks を参照)

### 9. 冪等性・順序・競合・未導入プラグイン

- 冪等性: 適用済み (applied / ignored) は再試行の対象にならず、同じ `id` の受信は記録されないので、consume は 1 回だけ。
  ignored の operation も同じく 1 回だけ評価される
- 順序: 再試行は (`lamport`, `id`) の順。allow の評価結果は評価した時点の DB で決まるので、端末ごとに届く順が違うと結果が変わりうる。
  allow が読む record (所有者など) を、その operation より前 (Lamport の順) の operation が作るものに限れば、未着のときは waiting で待つので届く順によらない。
  後から所有者が変わるような判定の収束は [2] の 5 (収束のテスト) と [3] の message で確かめる
- 競合の解決: この change では変えない (プラグインごと)
- 未導入プラグイン: 記録しないので評価もしない。`can` で、読み込んでいないプラグインの operation が混ざることは無い (operation の関数は依存先しか呼べない)

## Risks / Trade-offs

- [`can` が前の operation の結果を見ない] → 偽になる (許可しすぎはしない)。同じ呼び出しの中で作って参照する組み合わせが出たら、
  `can` をトランザクションの中で consume してロールバックする形に変える (公開面の型は変わらない)
- [allow が届く順に依存する判定を書く] → 収束のテストで見つける (この change では仕組みで防がない)
- [普通の例外の broken は受信では再試行されない] → 参照先の未着を普通の例外で表していたプラグインは、次の起動まで直らない。
  テスト用の item を `WaitingError` に書き換え、外部キーの違反が broken になるテストで振る舞いを固定する
- [event を消す (BREAKING)] → 使っているのは operation-sync、client-web、テストだけで、同じ change で直す
- [ログの DDL が変わる] → 永続化 ([4]) の前なので、client-web はメモリ上の DB を作り直すだけで済む

## Migration Plan

- 移行は作らない。永続化した DB は無い (client-web はメモリ上)。テストはメモリ上の DB を毎回作る
