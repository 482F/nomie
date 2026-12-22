# Design

## ユーザーが判断する点

1. **一致の規則 (戻せない)。** 本文と語を NFKC にし、小文字にし (ギリシャ語の語末の `ς` も `σ` にそろえる)、空白の連なり (改行・タブ・全角の空白を含む) を 1 つの半角の空白にし、語は前後の空白を除いてから、部分に含むかで比べる。
   全角と半角 (`ｶﾞ` と `ガ`、`Ａ` と `a`)、英字の大文字と小文字を区別せず、`"会議 議事録"` は本文の改行をまたいでも一致する。NFKC は `①` を `1`、`㈱` を `(株)` にするので、`1` で `①` を含む本文も見つかる。
   `"会議 "` は `会議` と同じで、空白だけの語 (`" "`) は何にも一致しない。小文字にするだけなので、`ß` と `ss` は別の文字のまま。
   語は URL の `q` とチャンネルの設定に残るので、この規則を後で変えると、残っている検索の一致する件が変わる。
   architecture.md の「検索の文字列」は、文字列の記号を読むのに NFKC を使わない (Unicode の版で変わりうる) としているが、タグの名前は NFKC にそろえている (「タグの名前」)。
   本文の一致は、書き方の記号でなく値の比べ方なので、タグの名前と同じく NFKC を受け入れる。
   受け入れること: 本文は consume した時点の実行環境の NFKC で索引に入り、語は検索の時点の NFKC でそろえる。実行環境の Unicode の版が上がって分解の変わる文字は、作り直すまで一致しないことがある (まれ)
2. **短い語の遅さと、警告の数え方。** (2026-12-22 にナンさんが返答: 投稿や同期を止めず、非同期で、画面を離れても進むように。Decision 7 で決めた。以下は決める前の説明) 3 文字以上の語は索引で引くが、3 文字に満たない語は全件を読む (10 万件で 1 語 30〜140 ms。合成のひらがなの本文。backlog [5])。
   検索は、投稿・編集と受信した operation の適用と同じ順番待ちの列 (`exclusive`) の中で走るので、短い語の多い検索を開いている間は、投稿や同期の適用も待つ。
   timeline は 1 回の読み直しで検索を 3 回し、変化のたびに読み直す (変化が読み直しより速く続くと、結果を描かないまま読み直し続けうる)。
   遅さは語の数と `or` でのつなぎ方で決まる。短い語を `or` でつなぐと、語 1 つにつき約 0.1 秒増え、20 語で約 1.8 秒、条件の上限の 200 語で約 21 秒かかり (`and` でつなぐと 200 語でも約 0.3 秒)、その間はその端末の投稿と同期の適用も止まる (10 万件、node:sqlite。2026-12-22 の点検で測った)。
   語の数に上限を置かない方針 (2026-12-22) は保ち、警告は遅さを決める「3 文字に満たない語」の数で数えることを勧める (3 文字以上の語は 5 つあっても速い)。閾値は 3 (検索 1 回で最大 0.4 秒ほど)。
   上限が要るなら、短い語の数に上限を置く案もある (エラーにすると後から緩められる)
3. **既存のワークスペースは、開いたときに message を 1 回作り直す。** その間ワークスペースは使えない。
   全文索引のある表への書き込みは、無い表の約 20 倍の時間がかかり (10 万行の追加で 0.4 秒が 8.6 秒。tsutil の change `full-text-index`)、本文の分だけ DB が大きくなる (同じ測定で 33 MB が 64 MB)。
   実装の中で測った作り直しの時間 (message の operation 1000 件、edit を含む。2026-12-22): browser-check の OPFS (headless の chromium) で、足す前 40.0 秒、足した後 60.7 / 62.1 秒 (約 1.5 倍)。
   node:sqlite (ファイル) で、足す前 1.8〜2.2 秒、足した後 2.4〜2.7 秒 (約 1.25 倍)。投稿 1000 件 (1 件ずつ) も OPFS で 50.4 秒が 71.0 秒になる (1 件あたり約 20 ms 増える)。
   考え直す条件 (2 倍を超えるとき) には当たらない。作り直しの速さの改善は backlog [4] の SAVEPOINT の案のまま
4. **ネイティブ版の SQLite にも FTS5 の trigram (3.34 以降) が要り、接続で `recursive_triggers` を有効にする必要がある。** どちらかが欠けると、ワークスペースを開くときに表を作れず失敗する (黙って語を無効にはしない)。
   ネイティブ対応の検討で、使う SQLite が FTS5 を持つかを確かめる。`recursive_triggers` は、tsutil が接続を store に登録するときに有効にする (自前の接続でも、store を通せば有効になる)

戻せる判断 (一覧):

- 3 文字の境 (trigram が `MATCH` で引けるのは 3 文字以上。数えるのは、そろえた後の符号位置)
- 警告の閾値と文言
- 提供者の名前 `text` と表の名前 `textRecords`
- 探す本文は表示する版だけ (古い版と、競合で表示していない版には一致しない。検索の結果の件と画面の本文を食い違わせないため。索引から作り直せる)

いちばん自信の無い点: 2 の遅さ。実際の本文と OPFS の上では測っていない。考え直す条件: 実際の本文で、短い語の検索で投稿が目に見えて遅れるとき
(trigram で 1・2 文字を引く形 (backlog [5] の fts5vocab の案)、または検索を `exclusive` の外の読み取りの接続で走らせる)。

## Context

- 検索の実行器 (`client-core/src/search.ts`) は、Queries の要素を `sr.id IN (SELECT <id> FROM <表> AS q WHERE <条件>)` にする。条件の演算子は等しい・大小・`in` だけで、文字列の部分一致は無い
- 提供者の表は `createIndexTableDef` で作る (`source`・主キー (`source`, `id`))。作り直しは、宣言したプラグインの行を `DELETE FROM <表> WHERE source = <プラグイン>` で消す (`db-format.ts` の `beginPluginRebuild`)。
  表を捨てるのは `dropTables` の `DROP TABLE` (`db-format.ts`)
- message の表示する版は、heads のうち (lamport, id) が最も後の版 (`fetchHeads` の先頭。heads が無ければ `fetchLatestVersions`)。edit は post より先に届きうるが、版は message を参照する (外部キー)
- tsutil の change `full-text-index`: 表に `setFullTextIndex(column, { tokenize: 'trigram' })` で全文索引を足すと、仮想表 `<表> fts(<列>)` とトリガーができ、表を書くだけで揃う。
  `fullTextIndexName(column)` が仮想表の名前を返し、`dropTable(store, name)` が仮想表ごと捨てる
- 2026-12-22 の試作 (node:sqlite 3.50.4 と sqlite-wasm 3.54.1): `MATCH '"資料を"'` が追加・更新・削除に揃い、空白をまたいで一致しない。FTS5 では `MATCH` の左に表の別名を書けない (`no such column`)。列名か仮想表の名前で書く

## Goals / Non-Goals

Goals:

- 語で、表示中の本文を部分一致で引ける。結果は今の検索と同じ (作成時刻, ID, source) の新しい順
- 本文の索引は、message の consume だけが書き、作り直しで正しく作り直される
- 語が多い検索は、画面が知らせる

Non-Goals:

- 除外 (`-会議`)、語の一致した箇所の強調、関連度の順
- tag の名前や表示名を語で引くこと (タグは `#` で引く)。message 以外の record の本文 (thumbnail の後)
- 2 文字以下の語を索引で引くこと (いちばん自信の無い点)

## Decisions

### Decision 1: 提供者 `text`

`client-core/src/plugin/builtin/text/` に、`defineIndex().name('text')`。表 `textRecords` (`createIndexTableDef`。列 `id`・`text`) に、tsutil の全文索引を `text` 列に付ける。

- 書き口: `put(recordId, text)` は本文をそろえて upsert する。`remove(recordId)` は行を消す。全文索引はトリガーが揃える
- query: `contains(word)` は、語を同じ規則でそろえ、`{ idColumn: id, condition: { column: text, operator: 'contains', value } }` を返す。空の語 (そろえて空になる) は空の Queries
- そろえる規則 (NFKC・小文字・空白の連なりを 1 つの半角の空白に。ユーザーが判断する点の 1) は、この提供者の 1 か所に置く (書くときと引くときで同じ関数)。
  語が索引で引けるかは、実行器が公開する境の関数 (`isIndexedContainsValue`) を、そろえた語に当てて判定する (3 文字の境を実行器の 1 か所に置き、警告もそれを使う)

捨てた案: message の `message_versions` を直接 LIKE する (表示していない版にも一致する。backlog [5])。

### Decision 2: 実行器の `contains`

`QueryOperator` に `contains` を足す。`contains` は `string` の列に限り、`checkQueries` が実行時に検査する (今の `checkQueries` は値を見ないので、演算子と列の型の組を足す)。
値は列の型 (`string`) の値で、`buildSearchSql` が文の形を決める (形を決めるのは今どおり `buildSearchSql` だけ):

- 列に全文索引があり、値が 3 文字 (符号位置) 以上: `q.rowid IN (SELECT rowid FROM <仮想表> WHERE <仮想表> MATCH ?)`。値は `"` で囲んだ phrase にし、中の `"` を 2 つ重ねる
- それ以外: `q.<列> LIKE ? ESCAPE '\'`。値は `%`・`_`・`\` の前に `\` を置き、前後に `%` を付ける

tsutil の全文索引は大文字と小文字を区別し (`trigram case_sensitive 1`)、`LIKE` は ASCII の大文字と小文字だけを区別しない。
だから、列の値と条件の値に ASCII の大文字が無ければ、どちらの形でも同じ一致になる (2026-12-22 に `ÄBCD`・`δοςη` などで両エンジンを確かめた)。`text` は小文字にそろえるので、この条件を満たす。
spec の約束はこの条件付きにする (正規化しない列に使う 2 つ目の使い手が来たら、ASCII の大文字で 3 文字を境に一致が変わる)。
列に全文索引があるかは tsutil の表の定義から読む (`fullTextIndexName` が投げるかでなく、表の定義の `fullTextIndexes`)。

### Decision 3: message が書く本文

- post: 版を保存した後、`derived.text.put(messageId, text)`
- edit: 版を保存した後、message があり削除済みでなければ、表示する版の本文を `put`。表示する版が変わらない edit でも書き直す (判定を省かない)
- 表示する版を決める規則 (heads のうち (lamport, id) が最も後の版、heads が無ければ版のうち最も後の版) は、今は core の `toViews` にある。
  repository の 1 つの関数 (`fetchShownVersions(messageIds)`) に移し、`toViews` と consume の両方がそれを使う (規則を 1 か所に閉じる)
- delete: `derived.text.remove(messageId)`
- `.indexes({ searchable, text })` に足すので、message の形式 (`indexes`) が変わり、既存のワークスペースは開いたときに message を作り直す (table-rebuild。提供者の表は作り直しの始めに `source` で消える)

### Decision 4: 表を捨てる処理

nomie の `dropTables` を tsutil の `dropTable` に替える。全文索引を持つ表を `DROP TABLE` だけで捨てると、仮想表と影の表が DB に残る。
作り直す表なら tsutil の `init()` が組の印 (トリガー) を見て作り直すので揃うが、作り直さない表 (持ち主が減った提供者など) の仮想表は残り続ける。

### Decision 5: 語の条件

`toSearchTree` は語を `{ kind: 'index', name: 'text', query: 'contains', args: [語] }` にする。`text` を読み込んでいない (宣言するプラグインが無い) ときは、実行器の「解決できない葉」になる。
`unusable` は知らない `@名前` だけになる。

### Decision 6: 警告

timeline は、3 文字に満たない語 (`text` の関数で判定する) の数が閾値以上のとき、「短い言葉が多いので、検索に時間がかかることがあります」を検索欄の下に出す。検索は止めない。
ユーザーが判断する点の 2 で勧める数え方。change `query-words` の `countQueryWords` と `queryWordWarningThreshold` (すべての語を数える) は、この数え方に替える (どちらも画面がまだ使っていない)。

### Decision 7: 遅い葉を区切って、列を譲りながら引く (2026-12-22 にナンさんが承認)

web 版の保存先 (opfs-sahpool) は 1 つの DB を 1 つの接続でしか開けず、WAL も使えないので、別の接続で並行に読めない (sqlite-wasm の文書と tsutil の注記)。そこで:

- 実行器は、Queries の要素のうち、全文索引で引けない `contains` を含む要素 (遅い要素) を、先に ID の集合にする。集合は temp の表に置き、
  要素の表を rowid の範囲 2000 行ずつに区切って `INSERT INTO temp.<表> SELECT <idColumn> FROM <表> WHERE rowid の範囲 AND <条件>` で集める。
  区切りごとに `exclusive` に入り直す (区切りの間に投稿・編集・受信の適用が入れる)。区切りの間はタイマーを使わない (裏のタブのタイマーの間引きを受けない)
- 最後の SELECT は 1 回の `exclusive` で、遅い要素を `sr.id IN (SELECT id FROM temp.<表>)` に置き換えて組む (形を決めるのは今どおり `buildSearchSql`)
- 区切りの間に operation が applied になったら (または作り直したら)、集めた集合はその変化を映していないので、集め直す。3 回集め直しても変化が続くときは、残りを 1 回の `exclusive` で集める (進むことを保証する。そのときは区切らない)
- 打ち切り: `search` は `AbortSignal` を受け取り、区切りの間で打ち切る。watch は、実行の結果を捨てるとき (実行中の `changed`) と止めたときに、その実行の検索を打ち切る。
  画面と本体の境は、検索の要求に ID を付け、打ち切りの要求 (`cancelSearch`) を足す。画面を離れても (timeline が描かれていなくても) watch を止めない限り検索は続く
- 測った数 (10 万行、node:sqlite): 区切りごと最大 2.5〜3.2 ms、合計は区切らないときとほぼ同じ (`/tmp/ftsbench/chunk.mjs`)。
  `and` の短絡は失われる (遅い要素はほかの要素によらず全件を区切って読む)
- Android や Tauri でアプリごと裏に回ると、OS が JS を止めうる。戻ったときに続きから進む (止まっている間は進まない)

## Risks / Trade-offs

- 読む範囲の検査 (`createReadTableFinder`) は、仮想表の読み取り (`VOpen`) を数えない (architecture.md の「読む範囲」は [5] で扱うとしていた)。
  この change では、全文索引の仮想表を読む文を組み立てるのは実行器 (`buildSearchSql`) だけで、プラグインの core と consume は Queries の条件しか返さない。見逃しを受け入れ、architecture.md に書く。
  考え直す条件: プラグインの core が全文索引を直接読む必要が出たとき (仮想表の名前から持ち主の表を引く検査を足す)
- `db-format.spec.ts` の「DB の表と索引は記録のある持ち主のもの」は、持ち主の表の名前に、その全文索引の仮想表と影の表の名前を加えて比べる (除かない。捨てた表の仮想表が残ることを、このテストが見つけるように)

- 作り直し: 既存のワークスペースを開くと、message の全 operation を consume し直す (ユーザーが判断する点の 3)
- 速さ: 3 文字以上の語は索引で引くが、多く出る語は一致した全件を集めて並べるので 30〜45 ms (backlog [5])。2 文字以下は全件の LIKE
- `source` をまたぐ同じ ID: 実行器は `sr.id IN (...)` で ID だけを比べる (今のタグと同じ。backlog [5])。本文を書くのは今は message だけ
- 守る仕組み:
  - spec のシナリオ (部分一致・全角半角・大小文字・編集・競合・削除・作り直し・2 文字と 3 文字の境・`%` と `"` を含む語) のテストを node:sqlite で走らせ、
    同じテストを sqlite-wasm でも走らせる (FTS5 の違いはエンジンで出うる。tasks の 2.3)
  - 形式の固定 (message と text の `format.json`) と収束のテスト
  - `search-bench.ts` に語を足し、`--plans` で FTS5 と LIKE の計画を見る
