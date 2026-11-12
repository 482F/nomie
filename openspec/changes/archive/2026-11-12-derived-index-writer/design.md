# Design

## Context

- 動機は proposal.md の Why。要件は specs の差分 (plugin-index は新規)
- change `plugin-faces` で、定義は素のデータになり、pluginManager の `instantiate` が依存先面・読む側と書く側の store・各部分の関数を用意する。
  書く側の store は、プラグインごとの「consume 中」の印 (`createConsume` が consumer を呼ぶ間だけ立てる) が立っている間だけ書ける
- consume は `operationLog.exclusive` で直列化され、ログの書き手のトランザクションの中で consumer がそのまま sqlStore に書く。
  書き口の書き込みも同じ sqlStore を通るので、同じトランザクションに入る
- sqlStore (`@my/util/sql-store`) の `createTableDef` は `id` を必ず主キーにし、`saveAll` は `id` での upsert。`delete` は `WHERE ...` の断片を受け取る
- tsutil の `init()` の外部キーの SQL のテーブル名は `37840c6` で直した (`sqlTableName`)。持ち主をまたぐ参照を禁止しても、同じプラグインの中の参照には要る
- sqlStore の `init()` は、主キーの列に `PRIMARY KEY` を列ごとに書く (複数の列を主キーにできない)。`saveAll` の upsert は `uniques` の組ごとの `ON CONFLICT` で、
  `createTableDef` が `id` の組を最初に入れる。pinipi (`server/src/workspace/repository/sql.ts`) も `createTableDef` を使う
- searchable の固定ファイルには `saveRecord` の版 1 の body が固定されていて、format-lock は type の消失を失敗にする
- pinipi は変えない。tsutil は `createTableDef` に複合主キーの指定を足す (決定 3。既定の振る舞いは変えない)

## Goals / Non-Goals

**Goals:**

- 派生データを operation にせず、元のプラグインの consume の中で、提供者が定義した書き口から作る
- 書き口が書ける範囲を、提供者のテーブルの、元のプラグインの名前の行の、元のプラグインの consume の間に限る (型と実行時)
- tag と searchable を新しい形にし、`Date.now()` を body から無くす

**Non-Goals:**

- 検索の実行器 ([5])。提供者の `query` は今の searchable の `createdAt` と同じく条件を返すだけで、runtime からはまだ呼ばない
- 全文検索の提供者 (textSearch。[5])、バックリンク ([3])
- テーブルの作り直し ([4])。`source` 列はその前提を用意するだけで、作り直しのときに `source` で消す処理は作らない
- thumbnail の無い type の検出 ([3])、SQLite の authorizer とテーブル名の接頭辞 ([3] で再検討)
- 書き口の `put` の第 1 引数を、型で元のプラグインの `.table` に限ること (下の 3 を参照)
- tag の ID を UUIDv7 にすること (既存の TODO のまま)
- operation の形式・ログ・同期の変更。冪等性: 書き口は upsert と削除だけなので、同じ operation の consume を繰り返しても (再試行、作り直しの replay) 同じ行になる。
  順序 (Lamport と tie-break)、競合の解決: tag と searchable は作成のたびに新しい ID を使うので競合しない (今と同じ)。
  `createdAt` は operation の ID から導くので、どの端末で consume しても同じ値になる (今は生成した端末の `Date.now()`)。
  未導入プラグインの扱い: searchable はプラグインでなくなり、プラグインの名前の一覧から消える。
  古い端末が送る searchable の operation は「読み込んでいないプラグインの operation」として記録されない (今の振る舞いのまま)

## Decisions

### 1. 提供者の定義の形

```ts
export const searchableIndexDef = defineIndex()
  .name('searchable')
  .table(table) // どのテーブルも createIndexTableDef で作る (source 列と、主キー (source, id))
  .writer(({ store, source, meta }) => ({
    put(tableDef: AnyTableDef, recordId: string, opt?: { createdAt?: number }) {
      return store.table(table.records).saveAll([
        { id: recordId, type: source.typeOf(tableDef), createdAt: opt?.createdAt ?? meta.time },
      ])
    },
    remove(recordId: string) {
      return store.table(table.records).delete`id = ${recordId}`
    },
  }))
  .query(({ store }) => ({ createdAt: (datetime: string) => [...] }))
  .define()
```

- builder の入口は `defineIndex()` で、`definePlugin()` と同じく `define()` が検査を済ませた素のデータを返す。書く順は `name` / `table` → `writer` / `query`
- 提供者のテーブルは `createIndexTableDef(name, columnsCreator)` (client-core の `plugin/definer/`) で作る。
  `createTableDef` に、列の `source: { type: string(), notNull: true }` と主キー (`source`, `id`) の指定 (決定 3) を足して呼び、作った定義に印を付ける (WeakSet)
  - `define()` は、`table` のどのテーブルにも印があること、`setUniques` で足した unique の組がどれも `source` を含むことを確かめる。
    unique の組に `source` が要るのは、upsert の `ON CONFLICT` がその組で他のプラグインの行を上書きしないため
  - 理由: `source` 列と主キーを提供者が書き忘れる余地を無くす。`source` 列はテーブル定義の直列化に出るので、固定ファイルとの対応も見える
  - 比べた案: 提供者が `source` 列を自分で書き、`define()` が有無と型を確かめる。主キーと unique の組まで提供者が正しく書く必要がある
    (前の版では「列を自動で足すには tsutil を変える」とこの案を採ったが、作る時点で包めば tsutil を変えずにできる)
- 書き口の store の `saveAll` が受け取る行の型は、テーブルの行から `source` を除いたもの
- `query` は読む側の store (`ReadStore`) を受け取る。提供者はリポジトリを持たない (書くのは書き口だけ、読むのは query だけなので、分ける場所が無い)
- 持ち主をまたぐ `references` の検査は、提供者の `define()` でも行う (specs/plugin-index)

### 2. プラグインからの宣言と `derived`

- `.indexes({ <key>: <提供者の定義> })` は `.dependencies` と同じ位置 (`table` より前、`consumer` より前) に書く。
  型は提供者の定義だけを受け付け、`define()` も提供者の定義 (印を持つデータ) でなければエラーにする。
  `.dependencies` も逆に提供者を受け付けない
- consumer の引数は `{ repo, derived }`。`derived.<key>` の型は、その提供者の `writer` が返すオブジェクトの型
- 書き口の関数は consume ごとに作る: 元のプラグインの consume が consumer を呼ぶ直前に、宣言した各提供者の `writer({ store, source, meta })` を
  その consume の `meta` で呼び、`derived.<key>.<fn>` はそのときの関数に転送する。consume の外では転送先が無いのでエラーになる
  - 理由: `meta` は operation ごとに変わる。consumer の関数は読み込み時に 1 回だけ作る (定義の形) ので、`derived` 自体は読み込み時に渡し、中身だけを差し替える
  - 比べた案: `meta` を書き口の関数の引数で渡させる (`put(meta, ...)`)。使う側が毎回書くことになり「2 度書かない」に反する
- 書き口の store は、元のプラグインの「consume 中」の印を共有し、印が立っていなければ `saveAll` / `delete` はエラー (書き口の関数を持ち出した場合の守り)

### 3. 書き口の store

- `table(def)` は提供者の `table` の値と同じオブジェクトだけを受け付ける (書く側の store と同じく同一性で比べる)
- `saveAll(records)`: 各行に `source: <元のプラグインの名前>` を付けてから upsert する。
  提供者のテーブルの主キーは (`source`, `id`) なので、他のプラグインが同じ `id` の行を保存しても別の行になり、互いの行を上書きしない
  - 比べた案: 主キーを `id` のままにし、`saveAll` の前に同じ `id` の行を読んで `source` が違えばエラーにする。
    書き込みのたびに読み取りが要り、守りが store の実装の手順に頼る。主キーにすれば DB の制約として守られる
  - 検索の実行器は `searchable_records` を、`type` で選んだテーブルと `id` で結合する。同じ `id` の行が 2 つの `source` にあっても、
    それぞれ自分の `type` のテーブルとだけ結合するので、主キーを変えても結合の前提は崩れない
- tsutil のテーブル定義に `setPrimaryKey(...columns)` を足す (`setUniques` と同じく、定義に連ねて呼ぶ)
  - 呼ばなければ今と同じく `id` だけ。今のテーブル (tag、pinipi) の DDL と固定ファイルは変わらない
  - 受け付けるのは `notNull: true` の列 (`id` を含む) だけ (型と実行時)。2 列以上のときは主キーのどの列も NOT NULL にする
    (SQLite は INTEGER PRIMARY KEY 以外の主キーの列に NULL を許すため)
  - 2 列以上のとき、`init()` は列ごとの `PRIMARY KEY` の代わりに表の制約 `PRIMARY KEY (<列>, ...)` を指定の順で書き、`uniques` の最初の組をその組にする (upsert の対象)
  - `serializeTableDef` の形は変えない (列ごとの `primary` が、主キーのどの列でも true になる)
  - 比べた案: `createTableDef` の第 3 引数 `opt.primaryKey` (列の名前の配列)。第 3 引数の型が列の定義の型引数を参照すると、
    TypeScript が列の定義の推論より先に型引数を固定してしまい (`NoInfer` でも避けられない)、列の推論が崩れる
- `delete` は条件の断片 (`WHERE` を除いたもの) を受け取り、`WHERE source = ? AND (<断片>)` にして消す
- `writer` が受け取る `source` は `typeOf` だけを持つ。元のプラグインの名前は store が付けるので、提供者には渡さない
- `source.typeOf(tableDef)`: `tableDef` が元のプラグインの `table` の値と同じオブジェクトであることを確かめ、`tableDef.name` を返す。違えばエラー
  - type を `tableDef.name` にするのは、テーブル定義の名前が SQL のテーブル名と 1 対 1 で、ワークスペースの中で重ならないから。
    今の `'tag'` は `'tags'` になる (検索の実行器と画面はまだ type を使っていない)
  - 型で `put` の第 1 引数を元のプラグインの `.table` に限るには、`writer` の型を元のプラグインごとに作り直す (高階の型) 必要があり、
    提供者の定義の型が複雑になる。実行時の検査で落とし、型は `AnyTableDef` のままにする
  - 型で限っても実行時の検査でも、自分の `.table` の別のテーブル (tag の `table.aliases` など) を渡す誤りは防げない (Risks を参照)

### 4. 読み込み (pluginManager)

- `load` は、プラグインの依存先に加えて、`indexes` の提供者を定義をキーにした Map で 1 回だけ読み込む (テーブルを作り、query を作る)。
  提供者は他に依存しないので循環は無い
- 提供者は `pluginsByName` に入れない。名前の重なりの検査は、1 回の `getPlugins` で読み込むプラグインと提供者の名前を合わせて行い、
  重なれば何も加えない (今のプラグイン同士の検査を広げる)。提供者の一覧は `getIndexByName` で引けるようにする (検索の実行器 [5] のため。今はテストだけが使う)
- 同期は `getPluginNames` と `getPluginByName` だけを使うので変えない

### 5. 持ち主をまたぐ参照の検査

- `definePlugin().define()` と `defineIndex().define()` で、`table` の各列の `references` が指す列の `table` が、自分の `table` の値のどれかと同じオブジェクトであることを確かめる
- tag の `tagRecords.recordId` は `{ type: string(), notNull: true }` にする。tag の固定ファイルのテーブル定義は更新用の実行で上書きする (許された変化)

### 6. ビルトインと固定ファイル

- `plugin/builtin/index.ts` は `builtinPluginDefs` (`tag`) と `builtinIndexDefs` (`searchable`) を持つ
- 提供者の固定ファイルは、プラグインと同じ形 (`bodies` と `tables`) で、`bodies` は空。置き場所も `plugin/builtin/<名前>/format.json`
- searchable の固定ファイルは手で消してから、更新用の実行で作り直す (更新用の実行は type の消失を書き換えないため。format-lock の「固定ファイルの更新」の通り)
- format-lock の検査の helper は、提供者の定義からも形式 (`bodies` は空) を作れるようにし、一覧との対応は両方の一覧の名前の和で比べる

### 7. tag

- `saveTag` の operation は `[{ tagId, name, color }]` だけを返す。`plugins` を使わなくなるので `.dependencies` を外し、`.indexes({ searchable })` を書く
- consumer の `saveTag` は `repo.saveTags(...)` のあとで `derived.searchable.put(table.tags, tagId)` を呼ぶ

## Risks / Trade-offs

- [type の値が変わる] searchable の `type` が `'tag'` から `'tags'` (テーブル定義の名前) になる → まだ type を読む処理が無い。thumbnail を table の定義で引く形 ([3]) とも揃う
- [書き口の関数の持ち出し] 書き口を持ち出し、自分の別の consume の間に呼ぶと、その consume の `meta` で書けてしまう → 書く側の store と同じく防がない (architecture の前提)。収束のテスト (change 5) で見つかる
- [自分の別のテーブルを渡す] tag が `put(table.aliases, id)` のように、検索対象のレコードでない自分のテーブルを渡すと、`type` が `tagAliases` の行が保存され、
  型でも実行時でも落ちない → どのテーブルが検索対象のレコードかを表す宣言が無いため。1 件の開き方 (view) と thumbnail の宣言 ([3]) が入ったら、
  その宣言のあるテーブルに限る検査を `typeOf` に足す (thumbnail の無い type の検出と同じ場所)
- [tsutil の公開 API の追加] `setPrimaryKey` はテーブル定義へのメソッドの追加なので、pinipi と既存のテーブルは変わらない。
  tsutil と、利用側の pinipi・nomie で `pnpm run check` を通す (tsutil の CLAUDE.md の通り)
- [古いワークスペース] ログに searchable の operation が残ったワークスペースは、searchable が読み込まれないので記録が残るだけで consume されない →
  試用中なので捨てる (architecture.md の「使い始めと形式の変更」)。client-web はメモリ上の DB なので影響しない
- [提供者を使わないプラグインの補完] `derived` は宣言が無ければ空のオブジェクト → 補完に出ても害は無い

## Migration Plan

- データの移行は作らない。client-web はメモリ上の DB を読み込みのたびに作るので、作り直しも要らない
- ロールバックは、この change のコミットを戻すだけ (固定ファイルも同じコミットに入る)
