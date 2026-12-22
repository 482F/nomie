# search-executor Specification

## Purpose

プラグインと索引の提供者の `query` の関数が返す条件 (Queries) を組み合わせた条件の木で、searchable に登録されたレコードを新しい順に引く検索の実行器。
検索の文字列の解析と本文の検索は持たない (backlog の [5])。

実装: `client-core/src/search.ts` と `client-core/src/plugin-runtime.ts` の `search`。

## Requirements

### Requirement: 条件の木による検索

`pluginRuntime.search(tree, page)` は、条件の木 `tree` に一致する検索の対象のレコード (searchable に登録された行) を、
(作成時刻, ID, source) の新しい順に、`page.limit` 件まで返 SHALL す。
木の葉は、読み込んだプラグイン (`kind: 'plugin'`) か索引の提供者 (`kind: 'index'`) の名前、その `query` の関数の名前、引数で、その関数が返す Queries の一致を表す。
木の枝は `and` (子の一致の積) か `or` (子の一致の和) で、子の無い `and` はすべてのレコードに、子の無い `or` はどのレコードにも一致しない。
Queries の一致は要素ごとの一致の和で、空の Queries はどのレコードにも一致しない。
`idColumn` が searchable の `id` の要素は、条件を満たすレコードそのものに一致する。それ以外の要素は、ID が要素の `idColumn` の値の集合にあるレコードに一致する。結果の要素は `source`・`id`・`type`・`createdAt` を持つ。

#### Scenario: タグと type の組み合わせ

- **WHEN** タグ `a` の付いたメッセージ m1、タグの付いていないメッセージ m2、タグ `a` を登録した状態で、
  `and` の子に tag の `hasTag('a')` と searchable の `type('messages')` を置いて検索する
- **THEN** m1 だけが返る

#### Scenario: or

- **WHEN** タグ `a` の付いたメッセージ m1 と、タグ `b` の付いたメッセージ m2 がある状態で、`or` の子に `hasTag('a')` と `hasTag('b')` を置いて検索する
- **THEN** m1 と m2 が新しい順に返る

#### Scenario: 別の source の同じ ID

- **WHEN** tag のタグ t と、同じ ID の message のメッセージがある状態で、searchable の `type('tags')` で検索する
- **THEN** タグ t の行だけが返る

#### Scenario: 空の木

- **WHEN** 子の無い `and` で検索する
- **THEN** 登録されたすべてのレコードが新しい順に `limit` 件まで返る

#### Scenario: 一致の無い葉

- **WHEN** 存在しないタグの `hasTag` を `and` の子に置いて検索する
- **THEN** 結果は空である

#### Scenario: 外したタグ

- **WHEN** タグ `a` を付けて外したメッセージがある状態で `hasTag('a')` で検索する
- **THEN** そのメッセージは返らない

### Requirement: 検索の区切り

`page` は、カーソル (前の結果などの要素の `createdAt`・`id`・`source`) による次の条件を持て、すべてを満たす要素だけを返 SHALL す:
`before` (それより古い側。それ自身を含まない)、`after` (それより新しい側。それ自身を含まない)、`from` (それ自身と、それより新しい側)、`to` (それ自身と、それより古い側)。
カーソルの位置の要素は無くてもよい。
条件を満たすものが `limit` 件より多ければ、`take` が `'newest'` (既定) なら新しい側の、`'oldest'` なら古い側の `limit` 件を返 SHALL す。どちらでも、返す順は新しい順である。
同じ作成時刻の要素は、ID と source で一通りに並ぶ。

#### Scenario: 続きを読む

- **WHEN** 一致するレコードが 5 件ある状態で `limit` 2 で検索し、続けて最後の要素を `before` に渡して検索することを繰り返す
- **THEN** 5 件が重ならず欠けずに、新しい順に返る

#### Scenario: 新しい側へ続きを読む

- **WHEN** 一致するレコードが 5 件ある状態で、最も古い要素から、結果の最初の要素を `after` に渡して `limit` 2、`take` `'oldest'` で検索することを繰り返す
- **THEN** 残りの 4 件が重ならず欠けずに返り、それぞれの結果の中は新しい順である

#### Scenario: 範囲

- **WHEN** 5 件のうち、2 番目に古い要素を `from`、4 番目に古い要素を `to` にして、`limit` 2 で `take` を `'newest'` と `'oldest'` にして検索する
- **THEN** 前者は 4 番目と 3 番目、後者は 3 番目と 2 番目が、この順に返る

#### Scenario: 同じ作成時刻

- **WHEN** 作成時刻の同じレコードが 3 件ある状態で、`limit` 1 で続きを、古い側と新しい側へそれぞれ読む
- **THEN** 3 件が重ならず欠けずに返る

### Requirement: 解決できない葉

葉の名前のプラグインか索引の提供者が読み込まれていないか、その `query` に葉の関数の名前が無いとき、その葉はどのレコードにも一致せず、
検索の結果の `unresolved` に葉の `kind`・`name`・`query` が入 SHALL る。検索は失敗しない。

#### Scenario: 読み込んでいないプラグイン

- **WHEN** 読み込んでいないプラグインの名前の葉を、`or` の子に `hasTag('a')` と並べて検索する
- **THEN** タグ `a` の付いたレコードが返り、`unresolved` にその葉が入る

#### Scenario: 無い関数

- **WHEN** tag の、`query` に無い関数の名前の葉で検索する
- **THEN** 結果は空で、`unresolved` にその葉が入る

### Requirement: 条件の列の検査

Queries の要素の条件のすべての列は、その要素の `idColumn` と同じ表の定義で、その表は、葉のプラグインの `query` の読める範囲
(自分と推移的な依存先の表。索引の提供者の `query` は提供者の表だけ。plugin-read-scope を参照) にあ SHALL る。外れる列があれば、検索は失敗し、エラーは葉の `kind`・`name`・`query` を含む。
条件の値は、列の型に合わせて SQL の値に変える (真偽値は 1 と 0)。`in` と `not in` の値は配列で、空の配列の `in` はどのレコードにも一致しない。

#### Scenario: 依存していない表の列

- **WHEN** 依存していないプラグインの表の列を条件に持つ Queries を返す `query` の関数の葉で検索する
- **THEN** 検索は失敗し、エラーにその葉の名前と関数の名前が入る

#### Scenario: 対象と違う表の列

- **WHEN** `idColumn` と違う表の列を条件に持つ Queries を返す葉で検索する
- **THEN** 検索は失敗する

#### Scenario: 関数の投げる例外

- **WHEN** 葉の `query` の関数が例外を投げる、または条件の値が列の型に合わない
- **THEN** 検索は失敗し、エラーにその葉の名前と関数の名前が入る

#### Scenario: 関数でない名前

- **WHEN** tag の葉の関数の名前に `constructor` を渡す
- **THEN** 解決できない葉として扱われる

### Requirement: 1 つの状態を読む

1 回の検索は、葉の `query` の関数の呼び出しと結果を読むことを、operation の記録・適用と同じ列で続けて行い、その間に operation の適用が挟まら SHALL ない。

#### Scenario: 葉の関数の間に適用が挟まらない

- **WHEN** 2 つの葉を持つ木で検索し、1 つ目の葉の `query` の関数が、テストが放すまで待つ間に、タグ `a` をメッセージに付ける operation を適用し始める
- **THEN** 適用は、検索が結果を返すまで終わらず、検索の結果はそのメッセージを含まない

### Requirement: 部分一致の条件

条件の演算子 `contains` は、`string` の列の値が、条件の値を部分に含む行に一致 SHALL する。値の文字は、`%`・`_`・`\`・`"` を含めて、その文字として比べ SHALL る。
`string` でない列の `contains` は、列の検査で拒 SHALL む。
列に tsutil の全文索引があり、値が 3 文字 (符号位置) 以上なら、全文索引で引 SHALL く。列の値と条件の値が ASCII の大文字を含まなければ、結果は全文索引で引くかによらず同じで SHALL ある。

#### Scenario: 全文索引のある列とない列

- **WHEN** 同じ本文を、全文索引のある列とない列に保存し、3 文字の値と 2 文字の値で `contains` の条件で検索する
- **THEN** 4 つの検索の結果は、どれも同じ行である

#### Scenario: 文字列でない列

- **WHEN** `integer` の列の `contains` の条件で検索する
- **THEN** 検索は失敗し、エラーは葉の名前を含む

#### Scenario: 索引で引く

- **WHEN** 全文索引のある列の 3 文字以上の値の `contains` の検索の文の実行計画を取る
- **THEN** 全文索引の仮想表を引く

### Requirement: 遅い条件を区切って引く

全文索引で引けない `contains` を含む Queries の要素 (遅い要素) は、要素の表を rowid の範囲 2000 行ずつに区切って先に ID の集合にし、区切りごとに、投稿・編集と受信の適用と同じ順番待ちの列に入り直 SHALL す (区切りの間に、投稿・編集・受信の適用が入れる)。
区切りの間にプラグインの operation が applied になったら、集めた集合を捨てて集め直 SHALL す。3 回集め直しても変化が続くときは、区切らずに 1 回で集める。
検索は打ち切りの信号 (`AbortSignal`) を受け取り、信号が中止されたら、区切りの間で集めるのをやめて、中止の理由で reject SHALL する。集めた集合は、どの終わり方でも残さない。
watch は、実行中の検索の結果を捨てると決まったとき (実行中に依存に当たる変化が出たとき) と止めたときに、その検索を打ち切 SHALL る。画面の側の検索は、打ち切りの信号を本体の検索に伝え SHALL る。

#### Scenario: 投稿を待たせない

- **WHEN** 5000 行の表に 2 文字の値の `contains` で検索し、最初の区切りの途中で、一致する行を足す operator を呼ぶ
- **THEN** operator は検索より先に終わり、検索の結果は足した行を含む

#### Scenario: 打ち切り

- **WHEN** 5000 行の表への 2 文字の値の `contains` の検索の、最初の区切りの途中で信号を中止する
- **THEN** 検索は中止の理由で reject し、それ以上の区切りを集めず、temp の表は残らない

#### Scenario: 速い条件は区切らない

- **WHEN** 全文索引のある列の 3 文字の値の `contains` で検索する
- **THEN** 区切って集める文を実行しない

#### Scenario: watch の打ち切り

- **WHEN** watch の読む関数が検索している間に、変化が出るか、watch を止める
- **THEN** その検索の信号が中止される (変化のときは、読む関数を実行し直す)

#### Scenario: 画面の側からの打ち切り

- **WHEN** 画面の側のハンドルの検索の信号を、本体の検索の途中で中止する
- **THEN** 本体の検索は打ち切られ、ハンドルの検索は reject する
