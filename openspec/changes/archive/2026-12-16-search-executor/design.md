# Design

## ユーザーが判断する点

1. **この change は、条件の木をコードで受け取る実行器までにする。検索の文字列 (query の言語) は別の change にする。**
   `#tag`・`@type:messages`・語・`or`・括弧をどう書くかは、URL とチャンネルの設定に入り、端末の外に残る (戻しにくい)。
   実行器は、文字列を読む仕組みとは独立に、木で試せて固められる。今の `query(queryString)` は木を受け取る `search` に置き換える。
2. **本文の検索 (語で探す) は、この change に入れない。** 探す本文は message の「表示する版」(版の中から LWW で選ぶもの) で、それを知るのは message の consume だけ。
   `message_versions` に LIKE を掛けると、古い版や競合で表示していない版にも一致する。本文の索引の提供者 (1 文字ずつを符号位置の語にした FTS5) と一緒に別の change で作る。
   それまで実行器は、タグ・type・作成時刻でだけ探せる。
3. **既存のワークスペースは、この change のあと開くときに 1 度作り直す。** searchable と tag の形式 (表の定義) に索引が加わるため。
   作り直しは message と tag の operation をすべて consume し直すので、2026-12-15 の測りで message 1000 件あたり 46〜58 秒かかる。

4. **「CTE 固定」を、「ほかの表の条件は ID の集合で引く」に読み替えたい。** 2026-12-16 に承認した CTE 固定の材料には、type の条件を集合にする形が入っていなかった。
   design-critic が測ると、type だけの一覧 (timeline の置き換え先) が 1 ページ 108〜170 ms かかり、(type, 作成時刻, ID, source) の索引が並びに使われなかった。
   searchable 自身の条件 (type・作成時刻) を外側の表に直接掛け、ほかの表の条件 (タグなど) を `sr.id IN (SELECT …)` の集合で引く形 (Decision 2) を同じ台で測ると、
   どの組み合わせも設計の形と同じか速く、type だけの一覧は 0.1〜0.4 ms、最悪は多いタグで 55〜60 ms だった (下の表)。ほかの表の条件は、承認どおり集合で引き、EXISTS との使い分けはしない。
   形を決める所は実行器の 1 つの関数のままで、後で使い分けを足せる。

| 10 万件、1 ページ 50 件、中央値 (ms) | 設計の形 (node / wasm) | 直接と集合の形 (node / wasm) |
| ------------------------------------ | ---------------------- | ---------------------------- |
| type だけ                            | 163 / 112              | 0.1 / 0.3                    |
| type だけ、5,000 件目より前          | 171 / 119              | 0.1 / 0.4                    |
| 多いタグ                             | 55 / 38                | 58 / 38                      |
| 少ないタグ                           | 0.9 / 1.0              | 0.8 / 1.0                    |
| 多いタグ and type                    | 94 / 57                | 56 / 37                      |
| 少ないタグ and type                  | 25 / 21                | 0.7 / 0.8                    |
| 多いタグ or 少ないタグ               | 68 / 43                | 58 / 43                      |
| type or 少ないタグ                   | 202 / 146              | 0.2 / 0.4                    |

(メモリ上の DB。node:sqlite 3.50.4 と sqlite-wasm 3.54.1。台は design-critic の写しに直接と集合の形を足したもの。tasks 1.1 で `search-bench.ts` に入れて測り直す)

5. **索引の名前と、索引を作る文の形 (tsutil の change `table-indexes`) は、nomie の内部の表で使い始めると戻しにくい。** この change で索引を持つのはプラグインの表 (作り直せる) だけ。

戻せる判断:

- 解決できない名前 (読み込んでいないプラグイン・無い query の関数) の条件は何にも一致せず、名前を結果に返す (Decision 4)
- Queries の配列の要素は和 (or) で組む。`joins` は使っている所が無いので除く (Decision 3)
- 条件の列は `idColumn` と同じ表で、query の関数と同じ読める範囲の表に限り、外れれば検索を失敗にする。query の関数や値の変換が投げたときも失敗にする (Decision 5)
- 並びは (作成時刻, ID, source) の新しい順で、カーソルはその 3 つ (Decision 6)。一致は ID で決めるので、source をまたいで同じ ID のレコードは、ほかの表の条件にどれも一致する
- 結果の取り直し (watch) と、本体と画面の境 (ハンドル) に検索を載せることは、この change でしない (Non-Goals)

いちばん自信の無い点: 実行計画が SQLite の版と統計で変わること。テストは結果だけを確かめ、索引が効くことは守る仕組みが無い。形を変えるときは、測る台を実行器の SQL で両方のエンジンで回す手順で守る (Risks)。

## Context

- プラグインと索引の提供者は `query` で、名前ごとに Queries を返す関数を持つ (`client-core/src/plugin/type.ts`)。Queries は `{ idColumn, joins?, condition }` の配列で、
  condition は列・演算子・値の比較か、and / or の入れ子。今ある query は searchable の `createdAt` と tag の `hasTag` だけで、`joins` を使うものは無い
- `plugin-manager` は、プラグインの query に自分のリポジトリの読む関数を、提供者の query に提供者の表だけを読める store を渡す。
  読める範囲は spec `plugin-read-scope` (自分と推移的な依存先の表。提供者の query は提供者の表だけ)
- searchable は、各プラグインが consume で登録した (source, id, type, createdAt) を持つ。主キーは (source, id)。record の ID は source をまたいで一意とは限らない
  (`createIndexTableDef` で主キーを (source, id) にしたのは、他のプラグインの行を上書きさせないため)。tag の `tag_records.record_id` は source を持たない ID
- 読み取りは、operation の記録・適用と同じ列 (`exclusive`) で順に行う (core の呼び出しと同じ)
- 10 万件の測り (backlog の [5]): 索引の無い今の表では、条件の無い一覧も 20〜50 ms。索引を足すと 0.1 ms。CTE の形は、一致の少ない条件で 1 ms、多い条件で 35〜60 ms、
  組み合わせで 12〜110 ms。EXISTS の形は、一致の多い条件で 0.2 ms だが少ない条件で 9〜21 ms、索引の無い表で LIKE と組むと 2 万件で 52 秒 (node:sqlite)

### 破れている不変条件

- 「チャンネルと一覧は query の結果」(architecture.md の「チャンネルは query と投稿時のタグ」) を満たす仕組みが無い。`query` の結果を使う所が無く、tag の `hasTag` は条件の形だけをテストしている
  (backlog の [5]: 「実行器を作るときに実際に引いて確かめる (真偽値を SQL の値にする変換、`tagId` での検索の索引を含む)」)

## Goals / Non-Goals

Goals:

- 条件の木を 1 つの SQL にし、新しい順に件数とカーソルで区切って返す
- 1 回の検索は、間に書き込みの挟まらない 1 つの状態を読む
- 条件の列が読める範囲の外なら、検索を失敗にする
- 新しい順の一覧と、type・タグの条件を、索引で読む

Non-Goals:

- 検索の文字列 (query の言語) とその解析 (ユーザーが判断する点 1)
- 本文の検索と、その索引の提供者 (ユーザーが判断する点 2)
- 結果の取り直し (watch、「新しい結果 N 件」)。ワークスペースを横断する検索 (結果を k-way merge する)
- 本体と画面の境 (ワークスペースのハンドル) に検索を載せること、timeline を実行器に置き換えること
- not (条件の否定)。一致の多さで形を使い分けること

## Decisions

### Decision 1: 条件の木

```ts
type SearchTree =
  | { kind: 'plugin' | 'index'; name: string; query: string; args: unknown[] }
  | { connection: 'and' | 'or'; children: SearchTree[] }
```

葉は、読み込んだプラグイン (`kind: 'plugin'`) か索引の提供者 (`kind: 'index'`) の `query` の関数を名前で指し、引数を渡す。
名前で指すのは、木を作る側 (後の change の query の言語の解析) が、読み込んだ定義の型を知らずに作るため。
子の無い and はすべてのレコード、子の無い or はどのレコードにも一致しない (集合の積と和の単位元)。

### Decision 2: 木を外側の表の条件式にし、ほかの表の条件は ID の集合で引く

木を `searchable_records` (`sr`) の 1 つの条件式にする。

- 葉の Queries の要素のうち、`idColumn` が `searchableRecords.id` の要素は、条件をそのまま `sr` の条件にする (searchable 自身の `type`・`createdAt`)
- それ以外の要素は `sr.id IN (SELECT <idColumn> FROM <表> WHERE <条件>)` にする (ID の集合で引く。承認した CTE の形と同じ働きで、SQLite は集合を 1 度だけ作る)
- 葉の要素の和は OR、`and` は AND、`or` は OR。子の無い `and` は真 (絞り込みを書かない)、子の無い `or`・空の Queries・解決できない葉は偽 (`0`)

```sql
SELECT sr.source, sr.id, sr.type, sr.created_at FROM searchable_records AS sr
WHERE sr.type = ? AND sr.id IN (SELECT "record_id" FROM "tag_records" WHERE "tag_id" IN (?) AND "attached" = ?)
  AND (sr.created_at, sr.id, sr.source) < (?, ?, ?)
ORDER BY sr.created_at DESC, sr.id DESC, sr.source DESC LIMIT ?
```

- 理由: searchable 自身の条件を集合にすると、索引で新しい順に読めず、一致した全件を並べ直す (ユーザーが判断する点 4 の表)。直接掛ければ、type の条件は別の type の同じ ID のレコードに一致しない
- 使い分けを足すときは、この関数が要素ごとに形を選ぶ。プラグインの Queries と、木と、結果の形は変えない

### Decision 3: Queries の要素は和で、`joins` は除く

Queries は、条件を表す要素の配列で、要素ごとの ID の集合の和を表す (prefix を提供する複数のテーブルの条件を or でつなぐ構想、type.ts のコメント)。空の配列は何にも一致しない
(`hasTag` は、タグが無いと空の配列を返す)。`joins` は使っている query が無く、結合の向きと別名の決まりも無いので、型から除く。要る query が出たら、その形で足す。

### Decision 4: 解決できない名前は何にも一致しない

葉の名前のプラグインか提供者を読み込んでいない、または `query` にその名前の関数が無いとき、その葉は何にも一致しない集合として組み、結果の `unresolved` に (kind, name, query) を返す。

- 理由: 共有した URL やチャンネルの query に、開いた端末に無いプラグインの条件が入るのは普通に起きる。and の中なら全体が何にも一致せず、or の中ならその枝が効かない
  (backlog の未決事項の案と同じ結果を、1 つの規則で出す)。画面は `unresolved` で知らせられる
- 比べた案: 失敗にする案は、1 つの条件のために一覧全体が出なくなる

### Decision 5: 条件の列を検査する

実行器は、Queries の要素ごとに、条件のすべての列が `idColumn` と同じ表の定義 (同一性で比べる) であること、その表が、そのプラグインの query の読める範囲
(自分と推移的な依存先の表。提供者の query は提供者の表だけ。spec `plugin-read-scope`) にあることを確かめ、外れれば検索を失敗にする (葉の kind・名前・query 名を含むエラー)。

- 理由: 実行器は、どのプラグインの文脈でもなく、すべての表を読める store で SQL を実行する。query の関数が返す条件は、その関数の読める範囲の外を指せる。
  検査が無いと、読む範囲の規則 (`plugin-read-scope`) を検索の条件で迂回できる
- Queries の `Column` を tsutil の `ColumnDef` (列の型を持つ) にし、値は `columnValueToSql` で列の型に合わせて変える (`attached` の `true` は 1)。`in` と `not in` の値は配列で、要素ごとに変える。空の配列の `in` は何にも一致しない
- 葉の関数は、`query` の自身の持つ名前 (`Object.hasOwn`) で、関数であるものだけを引く (`constructor` などを関数として解決しない)。
  query の関数や値の変換が投げたときは、検索を失敗にし、エラーに葉の kind・名前・query 名を含める (引数の誤りは、木を作る側の誤りなので、解決できない葉と分ける)
- 比べた案: 実行器の SQL を `plugin-read-scope` の EXPLAIN の検査に掛ける案は、1 つの SQL が複数のプラグインの表を読むので、どのプラグインの範囲で見るかが決まらない

### Decision 6: 結果の形と並び

`search(tree, { limit, before? })` は `{ records: { source, id, type, createdAt }[], unresolved }` を返す。並びは (createdAt, id, source) の新しい順。
`before` はカーソル (前の結果の最後の行の createdAt・id・source) で、それより前の行だけを返す。

- source を並びに入れるのは、ID が source をまたいで重なっても並びを一通りに決めるため。同じ ID の行は、`tag_records` の ID が source を持たないので、どれも一致として返す
- 索引: `searchable_records` (created_at, id, source) と (type, created_at, id, source)、`tag_records` (tag_id, record_id)
- `searchable_records.created_at` を `notNull` にする (NULL の行は row value の比較で次のページに出ない。今の書き口はいつも数を入れ、この change で形式は変わるので費用は増えない)
- ワークスペースを横断する検索の k-way merge の鍵も (createdAt, id, source) にする (architecture.md を合わせる)

### Decision 7: 1 つの状態を読む

葉の query の関数の呼び出しと最後の SQL を、1 つの `exclusive` の中で順に行う。`hasTag` が読んだタグと、最後の SQL が読む `tag_records` の間に、operation の適用が挟まらない。

## Risks / Trade-offs

- 実行計画は SQLite の版と統計 (`ANALYZE`) で変わる。テストは結果だけを確かめ、計画は確かめない (版で変わる計画を固定すると、SQLite の更新でテストが落ちる)。
  索引が効くことは守る仕組みの無い規約で、測る台 (`search-bench.ts`) が実行器の SQL を組む関数をそのまま使い、形や索引を変えるときに両方のエンジンで回して確かめる (backlog の手順)
- 一致は ID で決めるので、source をまたいで同じ ID のレコードがあると、タグなどほかの表の条件にどれも一致する (`tag_records` が source を持たないため)
- 1 つの文に渡せる値は 32766 個まで (tsutil)。`hasTag` の子孫のタグが多い、条件の多い木は、上限を超えると検索が失敗する (今の query で届く数ではない)
- `not_equal`・`not in` は SQL の比較なので、NULL の列には一致しない
- 作り直し (ユーザーが判断する点 3) の時間は、作り直しの速さの改善 (backlog) に乗る

## Migration Plan

この change を入れた本体で既存のワークスペースを開くと、searchable と tag の形式が違うので作り直す (db-format)。戻すときも同じく作り直す。
