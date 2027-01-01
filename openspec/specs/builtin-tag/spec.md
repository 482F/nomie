# builtin-tag Specification

## Purpose

レコードにタグを付けて分類・検索できるようにするビルトインプラグイン (`tag`)。
タグは別名 (alias) と親子関係を持てる。

実装: `client-core/src/plugin/builtin/tag/`。テーブルは `tags` / `tagAliases` / `tagRelations` / `tagRecords`。

## Requirements

### Requirement: タグの作成

依存先面の `operation.saveTag(name, color)` は、名前が規則 (「タグの名前の規則」) に合わなければ throw し、合えば、タグ ID を `tag:` + `name` にした tag の `saveTag` operation だけを生成 SHALL する。
公開面の `operator.saveTag(name, color)` は、同じ operation を生成してログに記録し、consume する。
consume すると、`tags` テーブルにタグが、それを作った `saveTag` の operation の id と `lamport` とともに保存され、searchable の書き口でタグを検索対象 (type `tags`、作成時刻は operation の作成時刻) に登録する。
同じタグ ID のタグが既にあれば、それを作った `saveTag` とログの順 (`lamport`, `id`) で比べ、consume する `saveTag` が前ならタグと検索対象を置き換え、後なら何も書かない
(tag の許可の判定と付け外しの consumer はタグの有無だけを読むので、作り直さない)。

#### Scenario: 生成される operation

- **WHEN** 依存先面の `operation.saveTag('todo', 'red')` を呼ぶ
- **THEN** tag の `saveTag` の operation が 1 つだけ返り、body は `tagId`、`name`、`color` だけを持ち、`tagId` は `tag:todo` である

#### Scenario: consume 後の取得

- **WHEN** 生成された operation を consume し、`core.getTagByName('todo')` を呼ぶ
- **THEN** ID が `tag:todo`、名前が `todo`、表示名が `todo`、色 `red` のタグが返る

#### Scenario: 検索対象への登録

- **WHEN** 生成された operation を consume する
- **THEN** `searchableRecords` に、`id` がタグ ID、`type` が `tags`、`createdAt` が operation の作成時刻、`source` が `tag` の行がある

#### Scenario: 規則に合わない名前

- **WHEN** `operator.saveTag('Todo', 'red')` を呼ぶ
- **THEN** reject し、ログにも `tags` にも何も残らない

#### Scenario: 2 つの端末で同じ名前のタグを作る

- **WHEN** 2 つの端末が同期の前に、それぞれ `saveTag('todo', 'red')` と `saveTag('todo', 'blue')` を呼び、そのあと同期する
- **THEN** 両方の端末で `todo` のタグは 1 つだけで、色はログの順で前の `saveTag` のものである

#### Scenario: 重なったタグの作成

- **WHEN** 同じ名前の 2 つの `saveTag` (色の違うもの) を、ログの順と逆の順に受信する
- **THEN** タグの色と検索対象の作成時刻は、ログの順で前の `saveTag` のものである

#### Scenario: 長い名前

- **WHEN** 1,000 文字の名前で `saveTag` を呼ぶ
- **THEN** タグができ、ID は `tag:` + 名前である

### Requirement: タグの作成の許可と名前の重なり

`saveTag` は、body の `tagId` が `tag:` + `name` と等しく、`name` が規則のうち Unicode の版によらない部分 (空でない・U+0000〜U+0020 と U+007F〜U+009F を含まない・`#` で始まらない。`isWellFormedTagName`) に合うときだけ許可 SHALL する (合わない受信は ignored)。
`tags` の `name` は一意 SHALL とする (DB の一意の制約は付けず、consumer が保つ)。`saveTag` の consumer は、同じ名前で別の ID の行があれば throw SHALL する (broken)。

#### Scenario: ID と名前の合わない saveTag の受信

- **WHEN** `tagId` が `tag:todo` で `name` が `forged` の `saveTag`、`tagId` がランダムな UUID の `saveTag`、`name` が空文字列の `saveTag` を受信する
- **THEN** どれも ignored で、`tags` に何も書かれない

#### Scenario: 同じ名前で別の ID の行の保存

- **WHEN** `tags` に、allow を通らない形の行 (名前 `todo`、ID が `tag:todo` でない) を表に直接書いてから、`saveTag('todo', 'red')` の operation を consume する
- **THEN** consumer が throw し (broken)、既にある行は変わらない

#### Scenario: 前の形のタグのあるワークスペースを開く

- **WHEN** ランダムな ID のタグを作って付けたワークスペースを、この形の tag で開く
- **THEN** tag が作り直され、そのタグは無く、その `saveTag` は ignored、`attach` は waiting である

### Requirement: タグによる検索条件

`query.hasTag(tagName)` は、ID が `tag:` + `tagName` のタグか別名が `tagName` であるタグと、その子孫のタグを集め、それらのタグが付いたレコードを表す検索条件 (Queries) を返 SHALL す。
条件は `tagRecords` の `recordId` を対象とし、`tagId` が集めたタグのどれかで、かつ付いている (外していない) 行に限る。
該当するタグが無い場合は空の配列を返す。

#### Scenario: 規則の検査をせずに引く

- **WHEN** `tag:` + 名前の ID のタグがあり、その名前で `core.getTagByName` と `hasTag` を呼ぶ
- **THEN** 名前が手元の `isValidTagName` に合うかによらず、そのタグが返り、条件が返る

#### Scenario: 存在しないタグ

- **WHEN** 存在しない名前で `hasTag` を呼ぶ
- **THEN** 空の配列が返る

#### Scenario: 条件の形

- **WHEN** 作ったタグの名前で `hasTag` を呼ぶ
- **THEN** 対象の列が `tagRecords.recordId` で、`tagRecords.tagId` がそのタグの ID を含むことと、`tagRecords` の行が付いていることを and でつないだ条件が 1 つ返る

### Requirement: タグの付いたレコードの ID

`tagRecords` の `recordId` は、他のプラグインのレコードを指すただの文字列の ID で、外部キーにしない SHALL。
`tagId` は `tags` の `id` を指す外部キーのままである。

#### Scenario: 固定ファイルのテーブル定義

- **WHEN** tag の固定ファイルの `tag_records` のテーブル定義を読む
- **THEN** `record_id` の `references` は null で、`tag_id` の `references` は `tags.id` である

### Requirement: タグの付け外しの operation

依存先面の `operation.attach(tagId, recordId)` は tag の `attach` operation を 1 つだけ、`operation.detach(tagId, recordId)` は tag の `detach` operation を 1 つだけ生成 SHALL する。
どちらの body も `tagId` と `recordId` だけを持つ。公開面の `operator.attach` / `operator.detach` は、同じ operation を生成してログに記録し、consume する。
record の存在は検査しない。

#### Scenario: 生成される operation

- **WHEN** 依存先面の `operation.attach(tagId, 'record-1')` と `operation.detach(tagId, 'record-1')` を呼ぶ
- **THEN** それぞれ tag の `attach`、`detach` の operation が 1 つだけ返り、body は `tagId` と `recordId` だけを持つ

#### Scenario: 付けて外す

- **WHEN** タグを作り、`operator.attach(tagId, 'record-1')` のあとで `operator.detach(tagId, 'record-1')` を呼ぶ
- **THEN** attach のあとは `core.getTagsByRecordId('record-1')` がそのタグを返し、detach のあとは空の配列を返す

#### Scenario: 存在しない record

- **WHEN** どのプラグインにも無い record の ID で `operator.attach` を呼ぶ
- **THEN** 失敗せず、その ID にタグが付く

### Requirement: 付け外しの競合の解決

tag は、(タグ, record) の組ごとに、最後の operation (`lamport` → `id` の順で最も後のもの) の付け外しを採用 SHALL する。
consume した operation が、その組にすでに適用した operation より前なら、`tagRecords` を変えない。そのときも operation の状態は applied である。
外した組は、外したことを表す行として `tagRecords` に残す。付いていない組の `detach` も、その行を作る。

#### Scenario: 遅れて届いた古い operation

- **WHEN** 同じ組の `attach` (前) と `detach` (後) を、後の `detach` から先に consume する
- **THEN** タグは外れたままで、どちらの operation の状態も applied である

#### Scenario: 届く順によらない収束

- **WHEN** 同じ組への `attach` と `detach` の operation の集まりを、2 つの端末に別々の順で受信させる
- **THEN** 両方の端末の `tagRecords` が同じになり、最も後の operation が `attach` ならタグが付き、`detach` なら外れている

#### Scenario: 付いていない組の detach

- **WHEN** 付けたことの無い組の `detach` を consume し、そのあとでそれより前の `attach` を consume する
- **THEN** タグは付かない

### Requirement: 未着のタグへの付け外し

`attach` と `detach` の consume は、`tagId` のタグが `tags` に無ければ `WaitingError` を投げ SHALL る。
受信した operation は waiting になり、タグの `saveTag` を適用したあとの再試行で適用される。手元の operator では reject し、何も記録しない。

#### Scenario: タグより先に届いた attach

- **WHEN** 別の端末で作ったタグの `attach` の operation を、そのタグの `saveTag` より先に受信し、そのあとで `saveTag` を受信する
- **THEN** `attach` は先に waiting になり、`saveTag` の適用のあとで applied になって、タグが付いている

#### Scenario: 手元の無いタグ

- **WHEN** どのタグにも無い ID で `operator.attach` を呼ぶ
- **THEN** reject し、ログにも `tagRecords` にも何も残らない

### Requirement: record に付いたタグの取得

core の `getTagsByRecordId(recordId)` は、その record に付いているタグ (`tags` の行) を返 SHALL す。外した組のタグは含めない。
付いているタグが無ければ空の配列を返す。

#### Scenario: 複数のタグ

- **WHEN** 2 つのタグを同じ record に付け、片方を外して `getTagsByRecordId` を呼ぶ
- **THEN** 付いている方のタグだけが返る

### Requirement: タグの名前の規則

タグの名前は、`isWellFormedTagName` に合い、制御文字 (`\p{Cc}`)・書式の文字 (`\p{Cf}`)・空白を含まず、`normalizeTagName` の結果と等し SHALL い (`isValidTagName`)。長さの上限は置かない。
`normalizeTagName(input)` は、書式の文字と空白でない制御文字を除き、NFKC で正規化し、`toUpperCase()` してから `toLowerCase()` することを変わらなくなるまで繰り返し、もう一度 NFKC で正規化し、
空白を U+0020 にし、先頭に続く U+0020 と `#` を除き、U+0020 の続きを 1 つにし、後ろの U+0020 を除き、U+0020 を `-` にした文字列を返 SHALL す。
規則の検査と変換と ID の組み立て (`tagIdOf`) は `client-core/src/plugin/builtin/tag/name.ts` の 1 か所に置き、画面もそれを使う。

#### Scenario: 変換

- **WHEN** `normalizeTagName` に `#ToDo`、全角の `ｔｏｄｏ`、全角の `＃仕事`、`to` + ゼロ幅空白 + `do`、`Shopping` + 全角の空白 + タブ + `List ` を渡す
- **THEN** それぞれ `todo`、`todo`、`仕事`、`todo`、`shopping-list` が返り、どれも `isValidTagName` に合う

#### Scenario: 冪等

- **WHEN** 割り当て済みのすべてのコードポイントの前後に `#`・`＃`・空白・全角の空白・タブ・NUL・ゼロ幅空白・ソフトハイフン・U+202E・結合アキュート・英字を足した入力を `normalizeTagName` で 2 回変える
- **THEN** 1 回目と 2 回目の結果が等しく、結果は空文字列か `isValidTagName` に合う

#### Scenario: 書式の文字の後ろの `#`

- **WHEN** `normalizeTagName` に ゼロ幅空白 + `#todo`、`# #todo` を渡す
- **THEN** どちらも `todo` が返る

#### Scenario: 規則に合わない名前

- **WHEN** 空文字列、空白を含む名前、タブを含む名前、ゼロ幅空白を含む名前、`#todo`、`Todo` を `isValidTagName` に渡す
- **THEN** どれも false が返り、1,000 文字の `a` と `shopping-list` は true が返る

### Requirement: 名前でタグを付ける

関数 `attachTagByName(tag, { name, displayName }, recordId)` (`tag` は tag の依存先面) は、名前か表示名が規則に合わなければ throw SHALL する。
合えば、その名前のタグが手元に無ければ、`saveTag(name, '')` の operation、表示名が名前と違えば `initDisplayName(tag: + name, displayName)` の operation、`attach(tag: + name, recordId)` の operation をこの順に返 SHALL す。
手元にあれば `attach` の operation だけを返 SHALL す (手元のタグの表示名は変えない)。

#### Scenario: 手元に無いタグ

- **WHEN** タグの無い端末の依存先面で `attachTagByName(tag, { name: 'todo', displayName: 'todo' }, 'record-1')` を呼ぶ
- **THEN** 色が空文字列の `saveTag` と、`attach` の operation がこの順に返る

#### Scenario: 表示名が名前と違う

- **WHEN** タグの無い端末の依存先面で `attachTagByName(tag, { name: 'iphone', displayName: 'iPhone' }, 'record-1')` を呼ぶ
- **THEN** `saveTag`、表示名が `iPhone` の `initDisplayName`、`attach` の operation がこの順に返る

#### Scenario: 手元にあるタグ

- **WHEN** `todo` のタグを作った後で `attachTagByName(tag, { name: 'todo', displayName: 'ToDo' }, 'record-1')` を呼ぶ
- **THEN** `attach` の operation だけが返る

### Requirement: 複数の record に付いたタグの取得

core の `getTagsByRecordIds(recordIds)` は、渡した record に付いているタグ (`id`・`name`・`displayName`・`color`) を、タグの各項目に `recordId` を足した組の配列で返 SHALL す。外した組は含めない。順は record の ID、タグの名前の順とする。
`recordIds` が空なら空の配列を返す。

#### Scenario: 複数の record

- **WHEN** record-1 に `a` と `b`、record-2 に `a` を付け、record-1 の `b` を外して、`getTagsByRecordIds(['record-1', 'record-2', 'record-3'])` を呼ぶ
- **THEN** (record-1, `a`)、(record-2, `a`) の 2 つだけが返る

#### Scenario: 空の配列

- **WHEN** `getTagsByRecordIds([])` を呼ぶ
- **THEN** 空の配列が返る

### Requirement: タグの表示名

タグは名前と別に表示名を持 SHALL つ。表示名は、`rename` があれば (`lamport`, `id`) が最も後の `rename` の表示名 (後勝ち)、無ければ `initDisplayName` のうち最も前のものの表示名 (先勝ち)、どちらも無ければ名前とする。
`rename` は `initDisplayName` の (`lamport`, `id`) によらず勝 SHALL つ。
どちらの consumer も、タグが未着なら `WaitingError` を投げ SHALL る。`saveTag` の consume は表示名を変えな SHALL い。
`getTagByName`・`getTagsByRecordId`・`getTagsByRecordIds` の返すタグは `displayName` を持つ。

#### Scenario: 表示名を変える

- **WHEN** `todo` のタグを作り、`operator.rename('tag:todo', 'ToDo')` を呼び、`core.getTagByName('todo')` を呼ぶ
- **THEN** 名前が `todo`、表示名が `ToDo` のタグが返る

#### Scenario: 最初の表示名は先勝ち

- **WHEN** 同じタグへの 2 つの `initDisplayName` を、ログの順と逆の順に受信する
- **THEN** 表示名はログの順で前の `initDisplayName` のものである

#### Scenario: 変えた表示名は後勝ちで、最初の表示名に勝つ

- **WHEN** 同じタグへの 2 つの `rename` と、そのどちらよりもログの順で後の `initDisplayName` を、いろいろな順に受信する
- **THEN** 表示名はどの順でもログの順で後の `rename` のものである

#### Scenario: 未着のタグへの表示名

- **WHEN** `saveTag` より先に、そのタグへの `initDisplayName` と `rename` を受信し、そのあと `saveTag` を受信する
- **THEN** 2 つは waiting になり、`saveTag` の後で applied になって、表示名は `rename` のものである

#### Scenario: saveTag の重なりで表示名が残る

- **WHEN** `rename` を consume した後で、同じ名前でログの順で前の `saveTag` を受信する
- **THEN** 色は前の `saveTag` のものになり、表示名は `rename` のまま変わらない

### Requirement: 表示名の operation

依存先面の `operation.initDisplayName(tagId, displayName)` と `operation.rename(tagId, displayName)` は、表示名が表示名の規則に合わなければ throw し、合えばその type の operation (body は `tagId` と `displayName`) を 1 つ生成 SHALL する。

#### Scenario: 規則に合わない表示名

- **WHEN** `operator.rename('tag:todo', '#todo')` を呼ぶ
- **THEN** reject し、ログに何も残らない

### Requirement: 表示名の受信の許可

`initDisplayName` と `rename` は、`displayName` が表示名の規則のうち Unicode の版によらない部分 (`isWellFormedTagDisplayName`: 空でない・U+0000〜U+001F と U+007F〜U+009F を含まない・U+061C・U+200E・U+200F・U+202A〜U+202E・U+2066〜U+2069 を含まない・`#` と U+0020 で始まらない・U+0020 で終わらない・U+0020 が 2 つ続かない) に合うときだけ許可 SHALL する (合わない受信は ignored)。

#### Scenario: 規則に合わない表示名の受信

- **WHEN** `displayName` が空文字列、制御文字を含むもの、U+202E を含むもの、`#` で始まるものの `initDisplayName` と `rename` を受信する
- **THEN** どれも ignored で、表示名は変わらない

### Requirement: タグの表示名の規則

タグの表示名は、`isWellFormedTagDisplayName` (「表示名の受信の許可」) に合い、
`normalizeTagDisplayName` の結果と等し SHALL い (`isValidTagDisplayName`)。長さの上限は置かない。
`normalizeTagDisplayName(input)` は、U+200C・U+200D・U+E0020〜U+E007F を除く書式の文字と、空白でない制御文字を除き、U+FF01〜U+FF5E を半角にし、NFC で正規化し、空白を U+0020 にし、先頭に続く U+0020 と `#` を除き、U+0020 の続きを 1 つにし、後ろの U+0020 を除いた文字列を返 SHALL す。
大文字と小文字は変えない。規則と変換は `name.ts` に置く。

#### Scenario: 表示名の変換

- **WHEN** `normalizeTagDisplayName` に `#iPhone`、`a` + U+202E + `b`、家族の絵文字 (ZWJ でつないだもの)、イングランドの旗の絵文字、全角の `ＴｏＤｏ`、`Shopping` + 全角の空白 + `List` を渡す
- **THEN** それぞれ `iPhone`、`ab`、同じ家族の絵文字、同じ旗の絵文字、`ToDo`、`Shopping List` が返る

#### Scenario: 表示名の冪等

- **WHEN** 割り当て済みのすべてのコードポイントの前後に `#`・`＃`・空白・全角の空白・タブ・NUL・ゼロ幅空白・U+202E・結合アキュート・英字を足した入力を `normalizeTagDisplayName` で 2 回変える
- **THEN** 1 回目と 2 回目の結果が等しく、結果は空文字列か `isValidTagDisplayName` に合う

### Requirement: tag の形式と収束の固定

tag の形式の固定ファイル (`tag/format.json`) は、`saveTag`・`attach`・`detach` の版 1 の body と、`initDisplayName`・`rename` の版 1 の body (`tagId`・`displayName`) と、tag のテーブル定義 (表示名の列を含む) を持 SHALL つ。
tag の収束のテストの fixture は、2 つの端末で同じ名前のタグを違う表示名と色で作る手順、`rename` の重なり、ID と名前の合わない `saveTag` と規則に合わない表示名の `rename` の偽造 (ignored になる) を含 SHALL む。

#### Scenario: tag の収束のテスト

- **WHEN** tag の fixture を収束のテストで検査する
- **THEN** 違反が無く、表示名はどの順で届いてもログの順で最も後の `rename` のものになり、`rename` が無ければ最も前の `initDisplayName` のものになる

### Requirement: タグで引く索引

`tagRecords` の定義は、(`tagId`, `recordId`) の一意でない索引を持 SHALL つ。検索の実行器 (search-executor を参照) が、`hasTag` の条件を全件を読まずに引くため。

#### Scenario: 固定ファイルの索引

- **WHEN** tag の固定ファイルの `tag_records` のテーブル定義を読む
- **THEN** (`tag_id`, `record_id`) の索引を作る文が入っている

### Requirement: 公開面から名前でタグを付ける

`addTagByName(tag, { name, displayName }, recordId)` は、tag の公開面を受け取り、手元にその名前のタグが無ければ `saveTag` (色は空) と、表示名が名前と違えば `initDisplayName` を呼んでから、`attach` を呼 SHALL ぶ。
手元にその名前のタグがあれば `attach` だけを呼び、手元のタグの表示名を変えな SHALL い。名前か表示名が規則に合わなければ、何も呼ばずに例外を投げ SHALL る。

#### Scenario: 手元に無いタグ

- **WHEN** 手元に無い名前 `b` で表示名 `B` の `addTagByName` を record に呼ぶ
- **THEN** タグ `b` ができて表示名は `B` になり、record に付く

#### Scenario: 手元にあるタグ

- **WHEN** 表示名 `A` のタグ `a` がある端末で、名前 `a`・表示名 `x` の `addTagByName` を呼ぶ
- **THEN** record に `a` が付き、表示名は `A` のまま

#### Scenario: 規則に合わない名前

- **WHEN** 名前 `A B` で `addTagByName` を呼ぶ
- **THEN** 例外を投げ、ログに operation が増えない

### Requirement: タグの候補

tag の core の `suggestTags(input, excludedNames, limit)` は、手元のタグのうち名前が規則の形 (`isValidTagName`) で入力に合うものを、表示に要るもの (ID・名前・表示名・色) と付いている record の数 (外した組を除く) で、最大 `limit` 件返 SHALL す。
入力とタグの名前と表示名は、`normalizeTagName` のあと本文の語と同じ規則 (`normalizeWord`) でそろえて比べ SHALL る。名前か表示名がそろえた入力で始まるタグを先に、含むタグを後に並べ、それぞれの中は付いている数の多い順、同じなら名前の順に SHALL する。
そろえた入力が空なら、すべてのタグを付いている数の多い順 (同じなら名前の順) に返 SHALL す。名前が `excludedNames` にあるタグは返さな SHALL い。operation は作らない。

#### Scenario: 前方一致を先に、付いている数の多い順

- **WHEN** 2 件に付いた `todo`、1 件に付いた `today`、3 件に付いた `my-todo`、付いていない `topic` があり、`To` で候補を引く
- **THEN** `todo` (2)・`today` (1)・`topic` (0)・`my-todo` (3) の順に返る

#### Scenario: 表示名とかなで引く

- **WHEN** 表示名を `Design` に変えた名前 `dsgn` のタグと、名前 `カタカナ` のタグがあり、`des` と `かた` で候補を引く
- **THEN** `des` では `dsgn` が、`かた` では `カタカナ` が返る

#### Scenario: 空の入力と除く名前と上限

- **WHEN** 付いている数の違うタグが 3 つあり、`#` で、除く名前に最も多いタグを入れ、上限 1 で候補を引く
- **THEN** 2 番目に多いタグだけが返る
