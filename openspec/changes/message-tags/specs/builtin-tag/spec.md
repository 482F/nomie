## MODIFIED Requirements

### Requirement: タグの作成

依存先面の `operation.saveTag(name, color)` は、名前が規則 (「タグの名前の規則」) に合わなければ throw し、合えば、タグ ID を `name` そのものにした tag の `saveTag` operation だけを生成 SHALL する。
公開面の `operator.saveTag(name, color)` は、同じ operation を生成してログに記録し、consume する。
consume すると、`tags` テーブルにタグが、それを作った `saveTag` の operation の id と `lamport` とともに保存され、searchable の書き口でタグを検索対象 (type `tags`、作成時刻は operation の作成時刻) に登録する。
同じタグ ID のタグが既にあれば、それを作った `saveTag` とログの順 (`lamport`, `id`) で比べ、consume する `saveTag` が前ならタグと検索対象を置き換え、後なら何も書かない
(tag の許可の判定と付け外しの consumer はタグの有無だけを読むので、作り直さない)。
`saveTag` は、body の `tagId` と `name` が等しいときだけ許可 SHALL する (等しくない受信は ignored)。名前の規則は、受信した operation では検査しない。

#### Scenario: 生成される operation

- **WHEN** 依存先面の `operation.saveTag('todo', 'red')` を呼ぶ
- **THEN** tag の `saveTag` の operation が 1 つだけ返り、body は `tagId`、`name`、`color` だけを持ち、`tagId` は `todo` である

#### Scenario: consume 後の取得

- **WHEN** 生成された operation を consume し、`core.getTagByName('todo')` を呼ぶ
- **THEN** ID と名前が `todo`、色 `red` のタグが返る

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

#### Scenario: ID と名前の違う saveTag の受信

- **WHEN** `tagId` が `todo`、`name` が `forged` の `saveTag` を受信する
- **THEN** operation は ignored で、`tags` に何も書かれない

## ADDED Requirements

### Requirement: タグの名前の規則

タグの名前は、空でなく、64 文字 (コードポイント) 以下で、空白と制御文字を含まず、`#` で始まらず、NFKC で正規化して小文字にした形 (`normalizeTagName` の結果) と等し SHALL い (`isValidTagName`)。
`normalizeTagName(input)` は、前後の空白を除き、先頭に続く `#` を除き、NFKC で正規化して小文字にし、もう一度 NFKC で正規化した文字列を返 SHALL す。規則の検査と変換は `client-core/src/plugin/builtin/tag/name.ts` の 1 か所に置き、画面もそれを使う。

#### Scenario: 変換

- **WHEN** `normalizeTagName` に ` #ToDo `、全角の `ｔｏｄｏ`、`仕事` を渡す
- **THEN** それぞれ `todo`、`todo`、`仕事` が返り、どれも `isValidTagName` に合う

#### Scenario: 冪等

- **WHEN** 大文字・全角・`İ`・`ẞ` を含む入力を `normalizeTagName` で 2 回変える
- **THEN** 1 回目と 2 回目の結果が等しい

#### Scenario: 規則に合わない名前

- **WHEN** 空文字列、65 文字の名前、空白を含む名前、`#todo`、`Todo` を `isValidTagName` に渡す
- **THEN** どれも false が返る

### Requirement: 名前でタグを付ける operation

依存先面の `operation.attachByName(name, recordId)` は、名前が規則に合わなければ throw SHALL する。
合えば、その名前のタグが手元に無ければ `saveTag(name, '')` の operation と `attach(name, recordId)` の operation をこの順に返 SHALL し、手元にあれば `attach` の operation だけを返 SHALL す。

#### Scenario: 手元に無いタグ

- **WHEN** タグの無い端末で `operation.attachByName('todo', 'record-1')` を呼ぶ
- **THEN** 色が空文字列の `saveTag` と、`attach` の operation がこの順に返る

#### Scenario: 手元にあるタグ

- **WHEN** `todo` のタグを作った後で `operation.attachByName('todo', 'record-1')` を呼ぶ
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
