## MODIFIED Requirements

### Requirement: タグの作成

依存先面の `operation.saveTag(name, color)` は、名前が規則 (「タグの名前の規則」) に合わなければ throw し、合えば、タグ ID を `tag:` + `name` にした tag の `saveTag` operation だけを生成 SHALL する。
公開面の `operator.saveTag(name, color)` は、同じ operation を生成してログに記録し、consume する。
consume すると、`tags` テーブルにタグが、それを作った `saveTag` の operation の id と `lamport` とともに保存され、searchable の書き口でタグを検索対象 (type `tags`、作成時刻は operation の作成時刻) に登録する。
同じタグ ID のタグが既にあれば、それを作った `saveTag` とログの順 (`lamport`, `id`) で比べ、consume する `saveTag` が前ならタグと検索対象を置き換え、後なら何も書かない
(tag の許可の判定と付け外しの consumer はタグの有無だけを読むので、作り直さない)。
`saveTag` は、body の `tagId` が `tag:` + `name` と等しく、`name` が規則のうち Unicode の版によらない部分 (空でない・64 文字以下・U+0000〜U+0020 と U+007F〜U+009F を含まない・`#` で始まらない) に合うときだけ許可 SHALL する (合わない受信は ignored)。
`tags` の `name` は一意 SHALL とする。`saveTag` の consumer は、同じ名前で別の ID の行があれば throw SHALL する (broken)。`tags` の `name` には一意の制約を置き SHALL、テーブル定義の変更で既にあるワークスペースの tag を作り直させる。

#### Scenario: 生成される operation

- **WHEN** 依存先面の `operation.saveTag('todo', 'red')` を呼ぶ
- **THEN** tag の `saveTag` の operation が 1 つだけ返り、body は `tagId`、`name`、`color` だけを持ち、`tagId` は `tag:todo` である

#### Scenario: consume 後の取得

- **WHEN** 生成された operation を consume し、`core.getTagByName('todo')` を呼ぶ
- **THEN** ID が `tag:todo`、名前が `todo`、色 `red` のタグが返る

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

#### Scenario: ID と名前の合わない saveTag の受信

- **WHEN** `tagId` が `tag:todo` で `name` が `forged` の `saveTag`、`tagId` がランダムな UUID の `saveTag`、`name` が空文字列の `saveTag` を受信する
- **THEN** どれも ignored で、`tags` に何も書かれない

#### Scenario: 同じ名前で別の ID の行の保存

- **WHEN** allow を通さずに consumer へ、`tags` にある名前と同じ名前で別の ID の `saveTag` を渡す
- **THEN** consumer が throw し (broken)、既にある行は変わらない

#### Scenario: 前の形のタグのあるワークスペースを開く

- **WHEN** ランダムな ID のタグを作って付けたワークスペースを、この形の tag で開く
- **THEN** tag が作り直され、そのタグは無く、その `saveTag` は ignored、`attach` は waiting である

### Requirement: タグによる検索条件

`query.hasTag(tagName)` は、ID が `tag:` + `tagName` のタグか別名が `tagName` であるタグと、その子孫のタグを集め、それらのタグが付いたレコードを表す検索条件 (Queries) を返 SHALL す。
条件は `tagRecords` の `recordId` を対象とし、`tagId` が集めたタグのどれかで、かつ付いている (外していない) 行に限る。
該当するタグが無い場合は空の配列を返す。

#### Scenario: 存在しないタグ

- **WHEN** 存在しない名前で `hasTag` を呼ぶ
- **THEN** 空の配列が返る

#### Scenario: 条件の形

- **WHEN** 作ったタグの名前で `hasTag` を呼ぶ
- **THEN** 対象の列が `tagRecords.recordId` で、`tagRecords.tagId` がそのタグの ID を含むことと、`tagRecords` の行が付いていることを and でつないだ条件が 1 つ返る

## ADDED Requirements

### Requirement: タグの名前の規則

タグの名前は、空でなく、64 文字 (コードポイント) 以下で、空白 (`\s`)・制御文字 (`\p{Cc}`)・書式の文字 (`\p{Cf}`) を含まず、`#` で始まらず、`normalizeTagName` の結果と等し SHALL い (`isValidTagName`)。
`normalizeTagName(input)` は、NFKC で正規化し、書式の文字を除き、先頭に続く空白と `#` を除き、後ろの空白を除き、`toUpperCase()` してから `toLowerCase()` することを変わらなくなるまで繰り返し、もう一度 NFKC で正規化した文字列を返 SHALL す。
規則の検査と変換と ID の組み立て (`tagIdOf`) は `client-core/src/plugin/builtin/tag/name.ts` の 1 か所に置き、画面もそれを使う。

#### Scenario: 変換

- **WHEN** `normalizeTagName` に ` #ToDo `、全角の `ｔｏｄｏ`、全角の `＃仕事`、`to` + ゼロ幅空白 + `do` を渡す
- **THEN** それぞれ `todo`、`todo`、`仕事`、`todo` が返り、どれも `isValidTagName` に合う

#### Scenario: 冪等

- **WHEN** 割り当て済みのすべてのコードポイントの前後に `#`・`＃`・空白・ゼロ幅空白・ソフトハイフン・英字を足した入力を `normalizeTagName` で 2 回変える
- **THEN** 1 回目と 2 回目の結果が等しく、結果は空文字列か、`isValidTagName` に合うか、間に空白か制御文字を含む

#### Scenario: 書式の文字の後ろの `#`

- **WHEN** `normalizeTagName` に ゼロ幅空白 + `#todo`、`# #todo` を渡す
- **THEN** どちらも `todo` が返る

#### Scenario: 規則に合わない名前

- **WHEN** 空文字列、65 文字の名前、空白を含む名前、ゼロ幅空白を含む名前、`#todo`、`Todo` を `isValidTagName` に渡す
- **THEN** どれも false が返る

### Requirement: 名前でタグを付ける

関数 `attachTagByName(tag, name, recordId)` (`tag` は tag の依存先面) は、名前が規則に合わなければ throw SHALL する。
合えば、その名前のタグが手元に無ければ `saveTag(name, '')` の operation と `attach(tag: + name, recordId)` の operation をこの順に返 SHALL し、手元にあれば `attach` の operation だけを返 SHALL す。

#### Scenario: 手元に無いタグ

- **WHEN** タグの無い端末の依存先面で `attachTagByName(tag, 'todo', 'record-1')` を呼ぶ
- **THEN** 色が空文字列の `saveTag` と、`attach` の operation がこの順に返る

#### Scenario: 手元にあるタグ

- **WHEN** `todo` のタグを作った後で `attachTagByName(tag, 'todo', 'record-1')` を呼ぶ
- **THEN** `attach` の operation だけが返る

### Requirement: 複数の record に付いたタグの取得

core の `getTagsByRecordIds(recordIds)` は、渡した record に付いているタグを、タグの各項目に `recordId` を足した組の配列で返 SHALL す。外した組は含めない。順は record の ID、タグの名前の順とする。
`recordIds` が空なら空の配列を返す。

#### Scenario: 複数の record

- **WHEN** record-1 に `a` と `b`、record-2 に `a` を付け、record-1 の `b` を外して、`getTagsByRecordIds(['record-1', 'record-2', 'record-3'])` を呼ぶ
- **THEN** (record-1, `a`)、(record-2, `a`) の 2 つだけが返る

#### Scenario: 空の配列

- **WHEN** `getTagsByRecordIds([])` を呼ぶ
- **THEN** 空の配列が返る
