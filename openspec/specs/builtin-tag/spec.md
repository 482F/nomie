# builtin-tag Specification

## Purpose

レコードにタグを付けて分類・検索できるようにするビルトインプラグイン (`tag`)。
タグは別名 (alias) と親子関係を持てる。

実装: `client-core/src/plugin/builtin/tag/`。テーブルは `tags` / `tagAliases` / `tagRelations` / `tagRecords`。

## Requirements

### Requirement: タグの作成

依存先面の `operation.saveTag(name, color)` は、新しいタグ ID で tag の `saveTag` operation だけを生成 SHALL する。
公開面の `operator.saveTag(name, color)` は、同じ operation を生成してログに記録し、consume する。
consume すると、`tags` テーブルにタグが、それを作った `saveTag` の operation の id と `lamport` とともに保存され、searchable の書き口でタグを検索対象 (type `tags`、作成時刻は operation の作成時刻) に登録する。
同じタグ ID のタグが既にあれば、それを作った `saveTag` とログの順 (`lamport`, `id`) で比べ、consume する `saveTag` が前ならタグと検索対象を置き換え、後なら何も書かない
(tag の許可の判定と付け外しの consumer はタグの有無だけを読むので、作り直さない)。

#### Scenario: 生成される operation

- **WHEN** 依存先面の `operation.saveTag('todo', 'red')` を呼ぶ
- **THEN** tag の `saveTag` の operation が 1 つだけ返り、body は `tagId`、`name`、`color` だけを持つ

#### Scenario: consume 後の取得

- **WHEN** 生成された operation を consume し、`core.getTagByName('todo')` を呼ぶ
- **THEN** 名前 `todo`、色 `red` のタグが返る

#### Scenario: 検索対象への登録

- **WHEN** 生成された operation を consume する
- **THEN** `searchableRecords` に、`id` がタグ ID、`type` が `tags`、`createdAt` が operation の作成時刻、`source` が `tag` の行がある

#### Scenario: 重なったタグの作成

- **WHEN** 同じタグ ID の 2 つの `saveTag` (名前の違うもの) を、ログの順と逆の順に受信する
- **THEN** タグの名前と検索対象の作成時刻は、ログの順で前の `saveTag` のものである

### Requirement: タグによる検索条件

`query.hasTag(tagName)` は、名前または別名が `tagName` であるタグと、その子孫のタグを集め、それらのタグが付いたレコードを表す検索条件 (Queries) を返 SHALL す。
条件は `tagRecords` の `recordId` を対象とし、`tagId` が集めたタグのどれかで、かつ付いている (外していない) 行に限る。
該当するタグが無い場合は空の配列を返す。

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
