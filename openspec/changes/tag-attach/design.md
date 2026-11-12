# Design

## Context

- 動機は proposal.md の Why。要件は specs/builtin-tag の差分
- `tagRecords` は今、`id` (`createTableDef` が足す整数の主キー)、`tagId` (`tags.id` への外部キー)、`recordId` (ただの文字列) だけを持つ。書く operation は無く、行は 1 つも作られない
- 外部キーは有効 (`PRAGMA foreign_keys=true`。tsutil の `sql-store/node-sqlite.ts` と `sqlite-wasm.ts`)。consumer の普通の例外は broken になり、受信では再試行されない (change `consume-result`)
- consumer は第 1 引数に付帯情報 `{ id, lamport, actor, user, time }`、第 2 引数に body を受け取り、`repo` で自分のリポジトリの読む関数と書く関数を使える。
  `compareOperations` (`client-core/src/operation-order.ts`) が (`lamport`, `id`) の順を比べる
- `operation` の関数は自分の body を 1 つ返し、その後に他のプラグインの operation を続けられる (plugin の「operation の生成」)
- tsutil の `createTableDef` は必ず `id` 列を持ち (定義しなければ整数の列を足す)、行の型でも `id` は必須である (書く側の store の `saveAll` に値を渡す必要がある)。
  `setPrimaryKey` (change `derived-index-writer` で足した。呼び出し元は nomie の `createIndexTableDef` だけ) で複合主キーにすると、`id` は主キーでないただの列として残る。
  `id` を定義しない表では、値を入れようの無い整数の列になる (型は `number` だが、常に NULL)
- tsutil の `init()` は、整数の `id` の次の値 (`createNewId`) のために `SELECT id ... ORDER BY id DESC LIMIT 1` を実行する。
  `uniques` の最初の組を主キーの列とする約束があり、`saveAll` は `uniques` の組ごとの `ON CONFLICT ... DO UPDATE` で upsert する。pinipi は `createNewId` を使う
- format-lock は、固定されていない (type, 版) の追加とテーブル定義の上書きを `UPDATE_FORMAT=1 pnpm run test` で書く。テーブルの作り直しは未実装で、client-web はメモリ上の DB を読み込みのたびに作る

## Goals / Non-Goals

**Goals:**

- (タグ, record) の組の付け外しを、届く順・再試行・replay によらず同じ結果にする
- タグより先に届いた付け外しを、broken ではなく waiting にして、タグが届いたら適用する

**Non-Goals:**

- タグの alias と親子関係の operation、folder との関係 ([2] では扱わない。backlog の通り)
- record の存在の検査、record を消したときのタグの後始末
- 許可の判定 (allow)。[3] のログインと「許可と表示の判定の詳細」で考える
- 表示中の record をまとめて取る口 (`decorate(recordIds)`)、画面 ([3])
- 検索の実行器 ([5])。`hasTag` は条件を返すだけで、runtime からはまだ呼ばない
- LWW の汎用の helper
- タグの ID を UUIDv7 にすること (既存の TODO のまま)

## Decisions

### 1. operation の type と body

```ts
.schema(({ string, ref }) => ({
  saveTag: { ... },
  attach: { version: 1, body: { tagId: ref(table.tags.columns.id), recordId: string() } },
  detach: { version: 1, body: { tagId: ref(table.tags.columns.id), recordId: string() } },
}))
.operation(() => ({
  attach: (tagId: table.Tag['id'], recordId: string) => [{ tagId, recordId }],
  detach: (tagId: table.Tag['id'], recordId: string) => [{ tagId, recordId }],
}))
```

- type を 2 つに分ける。operation の関数の名前がそのまま type になり、`saveTag` と同じく面・schema・consumer の名前が揃う
  - 比べた案: 1 つの type `setAttached` (`{ tagId, recordId, attached }`)。consumer は 1 つで済むが、面も `setAttached(tagId, recordId, true)` になり、呼ぶ側が読みにくい
- body は 1 組だけ持つ。複数のタグを付けるときは、呼ぶ側 ([3] の `post(text, tagIds)` など) が組の数だけ `operation.attach` を呼び、返った配列を並べる
  - 比べた案: body に `tagIds` の配列。ログは小さくなるが、1 件の operation が複数の組の LWW に効き、組ごとの (`lamport`, `id`) と operation が 1 対 1 でなくなる
- `tagId` は `saveTag` と同じく `ref(tags.id)` (型は branded。実行時は文字列だけを検査する)、`recordId` はただの `string()`

### 2. `tagRecords` の行の形

```ts
export const tagsRecords = createTableDef(
  'tagRecords',
  ({ string, integer, boolean }) => ({
    tagId: { notNull: true, references: tags.columns.id },
    recordId: { type: string(), notNull: true },
    /** 付いているか。外した組は false で残す */
    attached: { type: boolean(), notNull: true },
    /** この組に最後に適用した operation の lamport と id (後勝ちの比較に使う) */
    lamport: { type: integer(), notNull: true },
    operationId: { type: string(), notNull: true },
  }),
  { primaryKey: ['recordId', 'tagId'] }
)
```

- 付いているかと、最後に適用した operation の (`lamport`, `operationId`) を同じ行に持つ。外すと行を消さずに `attached = false` にする (墓石)。
  墓石が無いと、外したあとで、それより前の `attach` が遅れて届いたときに付いてしまう
- 主キーを組 (`recordId`, `tagId`) にし、`id` 列を持たない (tsutil の作成時の主キーの指定。決定 7)
  - 理由: 行の身元は組そのもので、代理キーの使い道が無い。今の tsutil で組を主キーにすると、値を入れようの無い `id` 列が残る
  - 比べた案: `id` を自分で文字列の列として定義し、最後に適用した operation の ID を入れる (tsutil を変えずに済む)。
    行がそのまま `compareOperations` に渡せるが、他の表の `id` (その行のもの自身の ID) と意味が食い違う
  - 比べた案: 組を unique にし (`setUniques`)、`id` は整数の主キーのまま。`saveAll` に渡す `id` を別に作る必要がある (書く側の store に新しい ID を作る口が無い)
  - 比べた案: `id` に `${tagId}:${recordId}` のような合成の値を入れて主キーにする。区切り文字が ID に含まれうる (`rss-${url}-...`) ので採らない
- 主キーの列の順を (`recordId`, `tagId`) にする。主キーの索引が、`getTagsByRecordId` (record ごとの表示) の検索に効く。
  `hasTag` の `tagId` での検索の索引は、検索の実行器 ([5]) で実行計画を取るときに考える

### 3. consume (後勝ちと waiting)

```ts
.consumer(({ repo }) => {
  const apply = async (meta: OperationMeta, { tagId, recordId }: Body, attached: boolean) => {
    if (!(await repo.fetchTagById(tagId))) {
      throw new WaitingError(`tag ${tagId} has not arrived`)
    }
    const current = await repo.fetchTagRecord(tagId, recordId)
    if (current && compareOperations(meta, { lamport: current.lamport, id: current.operationId }) <= 0) {
      return // 適用済みの operation より前か、同じ operation
    }
    await repo.saveTagRecord({ tagId, recordId, attached, lamport: meta.lamport, operationId: meta.id })
  }
  return {
    saveTag: ...,
    attach: (meta, body) => apply(meta, body, true),
    detach: (meta, body) => apply(meta, body, false),
  }
})
```

- タグの存在は consumer で確かめ、無ければ `WaitingError` を投げる。外部キーの違反に任せると broken になり、受信では再試行されない
  - 比べた案: allow で確かめる。`can.attach` が未着のタグに false を返せる (`can` は `WaitingError` を偽とする) が、許可の判定に存在の確認が混ざる。
    tag には allow が無いので、allow をこのためだけに足すことにもなる
  - 比べた案: 外部キーを外す。waiting が要らなくなるが、どのタグにも無い `tagId` の行ができ、waiting を実物で試すという目的にも反する
- 同じ (`lamport`, `id`) (同じ operation の再試行や replay) は何も書かない。比較が 0 になるのは同じ operation のときだけである
- 存在の確認を比較より先にする。行があればタグもある (外部キー) ので、順を逆にしても結果は変わらないが、先に確かめる方が読みやすい
- 負けた operation も consumer は正常に終わるので、ログの状態は applied になる (ignored は allow で拒否したときだけ。operation-log の 4 分類のまま)
- 手元の operator: 呼んだ端末の lamport は見たものより大きくなるので、手元の付け外しは手元で適用済みのものに必ず勝つ。
  無いタグを指定すると `WaitingError` で consume が失敗し、他の失敗と同じく全体をロールバックして reject する (plugin の `WaitingError` の要件)

### 4. 読む関数と core

- repository の読む関数: `fetchTagById(tagId)`、`fetchTagRecord(tagId, recordId)`、`fetchTagsByRecordId(recordId)` (`tagRecords` を `tags` と結合し、`attached` の行だけを返す。読む側の store の `sql` で書く)。
  書く関数: `saveTagRecord(row)` (`saveAll` の upsert)
- core の `getTagsByRecordId(recordId)` は `fetchTagsByRecordId` を返す。行は `tags` の行 (`id` / `name` / `color`) で、並びはタグの名前の順にする (表示とテストで順が決まるように)

### 5. `hasTag` の条件

```ts
{
  idColumn: table.tagsRecords.columns.recordId,
  condition: {
    connection: 'and',
    conditions: [
      { column: table.tagsRecords.columns.tagId, operator: 'in', value: [...descendantIdSet] },
      { column: table.tagsRecords.columns.attached, operator: 'equal', value: true },
    ],
  },
}
```

- 外した組も行に残るので、`attached` で絞らないと外したタグでも一致する。あわせて、条件の列を `tags.id` から `tagRecords.tagId` に直す (backlog [5] の既知の問題)。
  結合 (`joins`) は要らない
- 真偽値を SQL の値にする変換は、検索の実行器 ([5]) が列の型から行う。この change では返す条件の形だけをテストする

### 6. 形式の固定

- `UPDATE_FORMAT=1 pnpm run test` で、`attach` / `detach` の版 1 の body を足し、`tag_records` のテーブル定義 (`id` 列が無い、列の追加、主キー (`record_id`, `tag_id`)) を上書きする。
  `saveTag` の body と他のテーブル、searchable の固定ファイルは変わらない (`createIndexTableDef` を移しても、提供者のテーブルの直列化は同じ)
- 今は `tagRecords` に行を作る operation が無く、DB もメモリ上なので、移行は要らない (architecture.md の「使い始めと形式の変更」)

### 7. tsutil の作成時の主キーの指定

```ts
createTableDef(name, columnDefsCreator, { primaryKey: ['recordId', 'tagId'] })
```

- `createTableDef` の第 3 引数 `opt.primaryKey` に、主キーの列の名前を 1 つ以上並べる。名前に使えるのは `notNull: true` で定義した列と `'id'` (型と実行時)
  - 省略時は今と同じ (`id` を定義しなければ整数の列を足し、`id` だけを主キーにする)。DDL と `serializeTableDef` の結果も変えない
  - 指定した列を主キーにし、NOT NULL にする (1 列なら列の制約、2 列以上なら表の制約 `PRIMARY KEY (...)`。今の `setPrimaryKey` と同じ)。`uniques` の最初の組をその組にし、`saveAll` の upsert もその組で行う
  - `id` 列: 定義していればそのまま持つ (主キーかどうかは指定に従う)。定義していなければ、指定に `'id'` があるときだけ整数の列を足し、無ければ `id` 列を持たない。
    列の定義の型 (`columns`) と行の型からも `id` を外す
  - 実行時のエラー: 列に無い名前、`notNull` でない列 (`id` を除く)、空の配列
- `id` 列の無い表: `init()` は最大の `id` を読まない。`createNewId` は型で呼べず (`never`)、実行時もエラーにする
- `setPrimaryKey` は消し、呼び出し元の `createIndexTableDef` を `{ primaryKey: ['source', 'id'] }` に移す
  - 理由: 作成のあとで主キーを変えると、列の定義の型から `id` を外せない (作成時に返した型のままになる)。同じことをする口を 2 つ持たない
  - 比べた案: `setPrimaryKey` が `id` を外した型を返す (`createTableDef(...).setPrimaryKey(...)` と続けて書く)。変更は小さいが、
    実行時に定義のオブジェクトから列を消すことになり、続けて書かないと型と実体がずれる
  - 比べた案: `setPrimaryKey` を残し、オプションと両方を持つ。口が 2 つになる
- 名前で指定する: 作成時には列の定義のオブジェクトがまだ無いため (今の `setPrimaryKey` は列のオブジェクトを受け取る)

### 冪等性・順序・競合・未導入プラグイン

- 冪等性: 同じ operation を何度 consume しても (再試行、作り直しの replay)、比較が 0 になって何も書かない
- 順序: 組ごとの結果は (`lamport`, `id`) が最大の operation だけで決まり、consume した順によらない。
  ログの順の replay と届いた順の consume が同じ結果になる (「テーブルは作り直す」の前提、「収束のテスト」で確かめる)
- 競合の解決: 組ごとの LWW。ある端末の `attach` と別の端末の `detach` が並行なら、(`lamport`, `id`) の後の方が勝ち、もう片方の意図は失われる (Risks を参照)
- 未導入プラグイン: tag はビルトインなので、どの端末にもある。record の持ち主のプラグインが無い端末にも tag の operation は届き、表示できない record の ID の行ができるが、
  record の ID で引くだけなので害は無い (他のプラグインの操作が影響先のデータを同じに変えるという方針のとおり)

## Risks / Trade-offs

- [並行な付けと外しで片方が失われる] → backlog で LWW に決めた。タグは主に record の作成者が付けるもので、並行な付け外しはまれ。
  リアクションのように追加を残したいもの (add-wins の集合) は、そのプラグインで別に決める (architecture.md の「競合の解決はプラグインごとに決める」)
- [外した組の行が溜まる] → 行の数は、付けたことのある組の数で頭打ちになる。後始末は作らない
- [`hasTag` が実行されない] → 検索の実行器が無いので、条件の形が SQL として正しいかは [5] まで確かめられない。返す条件の形をテストで固定し、[5] の実行器のテストで実際に引く
- [`WaitingError` の誤用] → タグを消す operation ができたら、消えたタグへの付け外しが永久に waiting になる。今はタグの削除が無い。削除を作るときに扱いを決める (論理削除なら行は残るので waiting にならない)
- [tsutil の公開 API の変更 (`setPrimaryKey` の削除)] → 呼び出し元は nomie の `createIndexTableDef` だけで、pinipi は使っていない (grep で確かめた)。
  tsutil・pinipi・nomie の 3 つで `pnpm run check` を通す
- [`createTableDef` の型が複雑になる] → `id` の有無を主キーの指定から導く条件の型が増える (今も `@ts-expect-error` を抱えている)。
  `id` の無い表・有る表・省略時のそれぞれで、列と行の型を `assertIsNotAny` と `@ts-expect-error` のテストで固定し、`references` に `id` 列を渡す既存の使い方 (`tags.columns.id`) が nomie の type-check で通ることを確かめる

## Migration Plan

- tsutil を先に変えてコミットし (tsutil のリポジトリ)、そのあとで nomie を変える。nomie.dev のサブモジュールの参照は両方を更新する
- 固定ファイルを `UPDATE_FORMAT=1 pnpm run test` で更新する。既存のワークスペースは client-web のメモリ上の DB だけなので、読み込み直せば新しいテーブル定義になる
- 戻すときは、nomie と tsutil の両方のコミットを戻し、固定ファイルも戻す
