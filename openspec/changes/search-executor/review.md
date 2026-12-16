# Review

## 結論

ユーザーの判断が要る。承認済みの「CTE 固定」で `type` の葉も CTE にすると、timeline の置き換え先の `@type:messages` が 1 ページ 108〜170 ms かかる (直接の条件なら 0.1〜0.3 ms)。同じ形のせいで、type の条件が別の type のレコードにも一致しうる。承認のときの材料 (「最悪 110 ms」) にはこの形が入っておらず、type の葉を固定の例外にするかを決め直す必要がある。

## 指摘

### `type` の葉を CTE にすると、type だけの一覧が遅く、(type, created_at, id, source) の索引が並びに使われない

- 根拠: `test/src/script/search-bench.ts` を `/tmp/review-bench/bench.ts` に写し、索引を design のとおり 3 列と 4 列にした。候補の SQL は Decision 2 の形 (`WITH c1 AS (...), q AS (...) SELECT ... WHERE sr.id IN (SELECT id FROM q) [AND (created_at, id, source) < (?, ?, ?)] ORDER BY created_at DESC, id DESC, source DESC LIMIT 50`) に置き換えた。
  `nix develop` の中で `node bench.ts --runs 5 --plans --skip 今の表` を実行した (10 万件、中央値)。
  - `WHERE sr.type = 'messages'` を直接書いた形: node:sqlite 0.1 ms、sqlite-wasm 0.3 ms。計画は `SEARCH sr USING COVERING INDEX sr_type_created (type=?)`
  - design の形の `type('messages')`: node:sqlite 162 ms、sqlite-wasm 108 ms。深いカーソルでも 170 ms と 109 ms。
    計画は `SEARCH sr USING INDEX sqlite_autoindex_searchable_records_1 (ANY(source) AND id=?) / LIST SUBQUERY / SEARCH searchable_records USING COVERING INDEX sr_type_created (type=?) / USE TEMP B-TREE FOR ORDER BY`
  - 4 列の索引は、type の先頭の列で ID を集めるのに使われるだけ。並べ替えは temp B-tree で、どのページを読んでも一致した全件を並べ直す
  - design の「最悪 110 ms」(いちばん自信の無い点) と Goals の「新しい順の一覧と、type・タグの条件を、索引で読む」、spec `builtin-searchable` の「type の条件を、全件を読まずに新しい順に読むため」に合わない
- 確かさ: 確かめた (メモリ上の DB。OPFS の時間は含まない)
- 放置した場合: timeline を実行器に置き換えると (Non-Goals の後の change)、今は 0.1 ms の `@type:messages` が 1 ページごとに 100 ms を超える。`(type, created_at, id, source)` の索引は、書き込みのたびに更新されるだけになる。
  type の葉は `searchable_records` 自身の条件なので、`sr` に直接 `WHERE` で掛ければ速くなる。ただし、これは「形は CTE に固定する」の例外になるので、ユーザーが判断する

### ID だけの集合で組むので、`type('messages')` が別の source の同じ ID のレコードにも一致する

- 根拠: Decision 2 は `c2 AS (SELECT id FROM searchable_records WHERE type = ?)` で ID の集合だけを作り、`sr.id IN (...)` で絞る。`searchable_records` の主キーは (source, id) で、
  ID は source をまたいで一意とは限らない (design の Context。`client-core/src/plugin/definer/define-index.ts:23-48`)。
  message の `messageId` は operation の body から来る (`client-core/src/plugin/builtin/message/index.ts:207` の `post` の第 2 引数)。そのため、ally が既存のタグと同じ ID の message を作れる。
  この場合、`type('tags')` の結果にその message の行 (type は `messages`) が入る。spec `builtin-searchable` は「`type` が `typeName` のレコード」と書き、spec `search-executor` は「ID が集合にあれば一致」と書いていて、この場合に両者が食い違う
- 確かさ: 確かめた (コードと SQL を読んだ。実行はしていない)
- 放置した場合: type で絞った一覧に、ほかの type の行が混ざる。結果の行は自分の `type` を持つので、type ごとに描き分ける画面は壊れない。ただし「この type だけ」の一覧の件数と中身がずれる。
  上の指摘と同じく、type の条件を `sr` に直接掛ければ起きなくなる

### 「計画を両方のエンジンで確かめた」の対象は、実行器の SQL ではない。それなのに tasks は、計画を確かめる前に形式 (索引) を変える

- 根拠: proposal の「実行計画を取って確かめる: 測る台 (`search-bench.ts --plans`) で、node:sqlite と sqlite-wasm の両方で確かめた」。
  台の候補 (`search-bench.ts:240-320`) は、並びが 2 列 (`created_at DESC, id DESC`) で、索引も 2 列と 3 列。CTE の候補は `JOIN c ON sr.id = c.id` で、カーソルが無く、type は CTE でなく直接の `WHERE`。
  Decision 2 の形 (CTE と `IN`、3 列の row value のカーソル、type の CTE) は測っていない。tasks では、形式を書き換える 1.1 が先頭で、台を実行器の SQL に寄せるかを決める 3.4 が最後にある
- 確かさ: 確かめた
- 放置した場合: 戻すには作り直しが要る形式 (索引の列) を、測っていない形の上で決めることになる。実際、上の指摘のとおり 4 列の索引は並びに効かなかった。
  実行器の SQL を台で測ること (3.4 の一部) を 1.1 の前に置けば済む

### 索引が効いていることを守る仕組みが無い

- 根拠: spec `builtin-searchable` と `builtin-tag` の索引の要件のシナリオは、「固定ファイルにその索引を作る文が入っている」だけを確かめる。Risks には「テストは結果だけを確かめ、計画は確かめない」とある。
  上の測りのとおり、索引があっても並びに使われない形を書けてしまい、それを落とすテストも検査も無い
- 確かさ: 確かめた
- 放置した場合: 索引の目的 (「全件を読まずに新しい順に読む」) が破れても `check` は通る。版で変わる計画をテストで固定しない、という判断は design にある。
  そうするなら、「索引が効くこと」は守る仕組みを置けない規約だと書き、測る台を実行器の SQL で回すことを、形を変えるときの手順として残しておく

### 「1 つの状態を読む」のシナリオは、`exclusive` の外で読む実装でも通る

- 根拠: spec のシナリオ「検索と同時の付け外し」は、タグ `a` を 1 回付けるだけの操作を使う。
  `hasTag` の呼び出しと最後の SQL を別々の `exclusive` で行う実装を考える。付ける操作が両者の間に入ると、`hasTag` が `a` を返したあとで、最後の SQL は付いたあとの `tag_records` を読む。
  結果は「付けたあとの状態の一致」と同じになる。操作がどこに入っても、結果は 2 つの状態のどちらかになる。
  どちらでもない結果が出るのは、`hasTag` の読む表 (タグ・別名・親子) と最後の SQL の読む表 (`tag_records`) を、1 つの操作が一緒に変える場合だけ (例: 子のタグの関係を足し、同時に別のメッセージに付ける)
- 確かさ: 推測 (コードを読んでの推論。実行していない)
- 放置した場合: Decision 7 (1 つの `exclusive`) を外す変異がテストで落ちない。tasks 3.3 の変異テストで残る見込みが高い

### Queries の `Column` 型が列の型を持たないため、`columnValueToSql` に渡せない

- 根拠: `client-core/src/plugin/type.ts:66-70` の `Column` は `{ name, table, references? }` だけを持つ。`columnValueToSql(column, value)` は列の型 (`boolean` を 1 にする、など) を要る
  (tsutil `openspec/changes/table-indexes` の Decision 4。tsutil の `ColumnDef` は `type` を持つ。`tsutil/src/sql-store/interface.ts:21-37`)。
  tasks 2.1 が `type.ts` で変えるのは `joins` を除くことだけ
- 確かさ: 確かめた
- 放置した場合: 実装の途中で、キャストか、design に無い型の変更が要る。どちらもルートの `CLAUDE.md` の「実装の途中で止める」に当たる。
  `Column` を tsutil の `ColumnDef` に置き換えることを、2.1 と Decision 5 に足せば済む

### 並びとカーソルの鍵の `createdAt` が、NULL を許す列のまま

- 根拠: `client-core/src/plugin/builtin/searchable/table.ts` の `createdAt` は `notNull` が無い。SQLite の row value の比較 `(created_at, id, source) < (?, ?, ?)` は、`created_at` が NULL の行で NULL になるので、その行は `before` を渡したページに出ない。
  前のページの最後の行の `createdAt` が NULL なら、次のページは空になる。結果の `createdAt` の型も `number | null` になる。
  今の書き口 (`searchable/index.ts` の `put`) は、いつも数を入れる
- 確かさ: 確かめた (NULL の行は今の書き口からは作れない)
- 放置した場合: spec の「続きを読む: 重ならず欠けずに」を、型も表も守っていない。結果の型の null を、使う側が扱うことになる。
  この change で searchable の形式は変わって作り直しになるので、ここで `notNull` にしても費用は増えない

### 葉の名前と引数が外から来たときの扱いが、design に無い

- 根拠: 葉の `query` は名前の文字列で、`args` は `unknown[]` (Decision 1)。どちらも後の change で、ユーザーが書く query の文字列から作られる。
  `query` の関数の集まりは、ただのオブジェクト (`.query(() => ({ ... }))`) なので、`constructor` や `toString` のような名前を素直に引くと、関数として解決できてしまう。
  不正な引数で、関数そのもの (`createdAt` の `new Date(...)` は NaN を作る) か、値の変換 (`columnValueToSql` は NaN で例外を投げる。tsutil `interface.ts:1092-1095`) が投げることもある。
  そのとき検索を失敗にするのか、解決できない葉 (Decision 4) と同じ扱いにするのかが、書かれていない
- 確かさ: 推測 (実装前)
- 放置した場合: 名前の引き方と例外の扱いが実装の判断になる。spec の「無い関数」のシナリオは存在しない名前だけを使うので、prototype の名前を通しても落ちない

### architecture.md の横断検索の並び (createdAt, id) と、新しい並び (createdAt, id, source) が食い違う

- 根拠: `document/architecture.md:834` は「結果を (`createdAt`, `id`) の順に k-way merge する」と書く。Decision 6 は source を並びとカーソルに足す。tasks 4.2 で直すのは、architecture.md の「検索の節」だけ
- 確かさ: 確かめた
- 放置した場合: 横断検索を作るときに、ワークスペースの中と外で並びの鍵がずれる

## ユーザーが判断すべきなのに、design に載っていない点

- type の葉を「CTE 固定」の例外にするか。2026-12-16 の承認の材料は、組み合わせの測り (12〜110 ms) と、type を直接の `WHERE` で書いた測り (0.1 ms) だった。
  type だけの一覧 (timeline の置き換え先) を CTE で組むと 108〜170 ms になることは、材料に入っていなかった
- 一致を ID だけで決めること。source をまたいで同じ ID のレコードがあると、type やタグの条件に、別の type や別の source のレコードも一致する。
  design は、タグについては「どれも一致として返す」と書いているが、type の条件にも同じことが起きることは書いていない

## 確かめられなかったこと

- 実際の端末 (OPFS の sqlite-wasm) での時間。測ったのはメモリ上の DB だけ
- tsutil の `table-indexes` はまだ実装されていない。索引の名前と、`format.json` の差分が索引の文だけになることは確かめていない
- 作り直しの時間 (message 1000 件あたり 46〜58 秒) は測り直していない。tag も一緒に作り直す分の時間も、確かめていない
- 「1 つの状態を読む」のシナリオの指摘は推論で、`SQL_YIELD=1` の条件では実行していない
- テストと変異テストは走らせていない (実装前)

## 対応 (2026-12-16、提案を書いた側)

- type の葉を CTE にすると遅い: 直した上で、ユーザーの判断が要る (design のユーザーが判断する点 4)。searchable 自身の条件を外側の表に直接掛け、ほかの表の条件を `IN (SELECT …)` の集合で引く形を、同じ台で両方のエンジンで測った
- type の条件が別の source の同じ ID に一致する: 直した (上の形で起きない。spec にシナリオを足した)。タグなど ID だけの条件で起きることは Risks に書いた
- 計画を確かめる前に形式を変える: 直した。tasks 1.1 で、実行器の SQL を組む関数で台を回してから索引を変える
- 索引が効くことを守る仕組みが無い: 直さない (版で変わる計画をテストで固定しない)。守る仕組みの無い規約と、台を回す手順として design と backlog に書く
- 「1 つの状態を読む」のシナリオ: 直した。葉の関数の間に適用を始め、検索が返るまで適用が終わらないことを確かめる形にした
- `Column` が列の型を持たない: 直した。tsutil の `ColumnDef` にする (Decision 5、tasks 2.1)
- `createdAt` が NULL を許す: 直した。`notNull` にする
- 葉の名前と引数の扱い: 直した。自身の持つ関数だけを引き、関数や変換が投げたら失敗にする
- architecture.md の k-way merge の鍵: 直した (tasks 4.2)
