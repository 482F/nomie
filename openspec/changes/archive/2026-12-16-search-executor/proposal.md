# Proposal

## Why

各プラグインの `query` は自身を検索する条件 (Queries) を返すが、それを組み合わせて実行する仕組み (検索の実行器) が無い (`plugin-runtime` の `query` は未実装)。
チャンネル (query + 投稿時のタグ)・検索の画面・type の混ざる一覧は、どれも実行器の上に作る。今の timeline は message の `getTimeline` の仮置き。

対応する backlog: `document/backlog.md` の [5] の「各プラグインの `query` を組み合わせて SQL にして実行する仕組み」と「実行器を先に試す」。
2026-12-16 に、10 万件の合成データで候補の形を測った (`test/src/script/search-bench.ts`、結果は backlog の [5])。未決事項の決め方:

- `ORDER BY created_at LIMIT` が全件を読む: 索引で解く。`searchable_records` に (作成時刻, ID) と (type, 作成時刻, ID) の索引、`tag_records` に (タグ, record) の索引を足す。
  表の定義に索引を書けるよう、tsutil の change `table-indexes` を先に入れる
- 条件の形: ほかの表の条件は ID の集合 (`IN (SELECT …)`) で引き、一致の多さで EXISTS と使い分けることはしない
  (2026-12-16 にナンさんが「cte 固定で実装し、実運用後にハイブリッドにする」を選んだ)。searchable 自身の条件 (type・作成時刻) は外側の表に直接掛ける (design のユーザーが判断する点 4)。
  形を決める所を実行器の 1 か所に閉じ、プラグインの Queries は変えずに使い分けを足せるようにする
- trigram index (本文の検索): この change に含めない (ユーザーが判断する点 2)。1 文字の語も引け、空白をまたいで一致しない形 (1 文字ずつを符号位置の語にした FTS5) を測った
- 実行計画を取って確かめる: 測る台 (`search-bench.ts --plans`) で、node:sqlite と sqlite-wasm の両方で測った。実行器の SQL の形は、台を実行器の SQL を組む関数で回して、索引を変える前に測り直す (tasks 1.1)
- 読み込んでいないプラグインの prefix の扱い: その条件は何にも一致せず、結果に、解決できなかった名前として返す

## What Changes

- 検索の実行器: 条件の木 (葉はプラグインか索引の提供者の `query` の呼び出し、枝は and / or) を受け取り、検索の対象のレコードを (作成時刻, ID) の新しい順に、件数とカーソルで区切って返す
- `plugin-runtime` の `query(queryString)` を、条件の木を受け取る `search(tree, page)` に置き換える
- searchable の `query` に、type で絞る `type(typeName)` を足す (`@type:<テーブル定義の名前>` の条件)
- `searchable_records` と `tag_records` に索引を足す (形式が変わり、既存のワークスペースは開くときに作り直す)
- searchable の `created_at` を NULL を許さない列にする
- Queries から使っていない `joins` を除き、列を列の型を持つ tsutil の `ColumnDef` にする。条件の列は、対象の列 (`idColumn`) と同じ表で、プラグインが読める範囲の表に限り、外れれば検索を失敗にする

## Capabilities

### New Capabilities

- `search-executor`: 条件の木を 1 つの SQL にして実行し、検索の対象のレコードを新しい順に返す

### Modified Capabilities

- `builtin-searchable`: type による検索条件と、読む順の索引が加わる
- `builtin-tag`: `tag_records` にタグで引く索引が加わる

## Impact

- 依存: tsutil の change `table-indexes` (`setIndexes`、`columnValueToSql`)
- コード: `client-core/src/search.ts` (新規)、`client-core/src/plugin-runtime.ts`、`client-core/src/plugin/type.ts` (Queries)、
  `client-core/src/plugin/builtin/searchable/`、`client-core/src/plugin/builtin/tag/table.ts`、両方の `format.json`
- 保存するデータ: searchable と tag の形式が変わる (索引の文が加わる)。既存のワークスペースは開くときに作り直す (db-format の「プラグインと索引の提供者の記録の違いは作り直す」)
- 画面: 変えない (検索の画面と、timeline の置き換えは後の change)
