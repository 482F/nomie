# builtin-message Specification

## Purpose

Slack のようなメッセージを投稿・編集・削除できるようにするビルトインプラグイン (`message`)。
編集は版と heads で表し、オフラインの複数端末で同じ message を編集しても、届く順によらず同じ版の集合と競合の有無になる。

## Requirements

### Requirement: 投稿の operation

依存先面の `operation.post(text, tags, messageId)` (`tags` は `{ name, displayName }` の配列) は、`messageId` (null なら新しい UUIDv7。手元に同じ ID の message があれば throw SHALL する) で message の `post` operation を 1 つ生成し、その後に、名前の重なりを除いた (前のものを残す) tags の順で `attachTagByName(plugins.tag, tag, messageId)` の operation を続けて返 SHALL す
(手元に無いタグは `saveTag` と、表示名が名前と違えば `initDisplayName` を含む。builtin-tag の「名前でタグを付ける」)。名前か表示名のどれかが規則に合わなければ throw SHALL する。
`post` の body は `messageId` と `text` だけを持つ。公開面の `operator.post(text, tags, messageId)` は、それらを 1 回の記録と consume (1 つのトランザクション) で行う。
画面は、投稿した件を後で引くとき (チャンネルの一致の確かめ) に、ID を先に作って渡す。

#### Scenario: 生成される operation

- **WHEN** `a` と `b` のタグがある端末で、依存先面の `operation.post('hello', [{ name: 'a', displayName: 'a' }, { name: 'b', displayName: 'B' }], null)` を呼ぶ
- **THEN** message の `post` の operation と、tag の `attach` の operation が 2 つ、この順に返り、`attach` の `recordId` はどれも `post` の `messageId` で、`tagId` は `tag:a`、`tag:b` の順である

#### Scenario: タグを付けない投稿

- **WHEN** 依存先面の `operation.post('hello', [], null)` を呼ぶ
- **THEN** message の `post` の operation が 1 つだけ返る

#### Scenario: 手元に無いタグを付けた投稿

- **WHEN** タグの無い端末で `operator.post('hello', [{ name: 'todo', displayName: 'ToDo' }], null)` を呼ぶ
- **THEN** 名前が `todo`、表示名が `ToDo` のタグができ、`core.getTagsByRecordId(messageId)` がそのタグを返す

#### Scenario: 同じ名前を 2 回渡す

- **WHEN** 依存先面の `operation.post('hello', [{ name: 'a', displayName: 'a' }, { name: 'a', displayName: 'A' }], null)` を `a` のタグがある端末で呼ぶ
- **THEN** `attach` の operation は 1 つだけ返る

#### Scenario: 規則に合わない名前

- **WHEN** `operator.post('hello', [{ name: 'ok', displayName: 'ok' }, { name: 'Not Ok', displayName: 'Not Ok' }], null)` を呼ぶ
- **THEN** reject し、ログにも message のテーブルにも tag のテーブルにも何も残らない

#### Scenario: ID を渡す

- **WHEN** 依存先面の `operation.post('hello', [{ name: 'a', displayName: 'a' }], id)` を呼ぶ
- **THEN** `post` の `messageId` と `attach` の `recordId` はどちらも `id` である。`id` で投稿した後に、もう一度 `id` で呼ぶと throw する

### Requirement: 投稿の consume

`post` を consume すると、message が保存 SHALL される。投稿者は operation の user、作成時刻は operation の作成時刻で、`post` の operation の id を ID とする版 (本文は `text`) が 1 つできる。
message は、それを作った `post` の operation の id と `lamport` を持つ。
あわせて searchable の書き口で、message を検索対象 (type `messages`、作成時刻は operation の作成時刻) に登録する。`post` に許可の判定は無い。
同じ messageId の message が既にあれば、それを作った `post` とログの順 (`lamport`, `id`) で比べる。consume する `post` が後なら何も書かない (版も検索対象も変えない。状態は applied)。
前なら `RebuildRequiredError` を投げる (投稿者が変わり、評価済みの `edit` と `delete` の許可の判定が変わりうるため。operation-permission の「allow が読んでよいもの」)。

#### Scenario: 投稿した message の取得

- **WHEN** user `alice` で `operator.post('hello', [])` を呼び、`core.getMessage(messageId)` を呼ぶ
- **THEN** 本文が `hello`、投稿者が `alice`、削除されておらず、編集されておらず、heads が `post` の operation の id だけの message が返る

#### Scenario: 検索対象への登録

- **WHEN** `post` の operation を consume する
- **THEN** `searchableRecords` に、`id` が message の ID、`type` が `messages`、`createdAt` が operation の作成時刻、`source` が `message` の行がある

#### Scenario: ログインしていない投稿

- **WHEN** user が null のまま `operator.post('hello', [])` を呼ぶ
- **THEN** 投稿者が null の message ができる

#### Scenario: ログの順で後の重なった投稿

- **WHEN** bob の `post` を受信した後で、同じ messageId でログの順で後の mallory の `post` を受信する
- **THEN** mallory の `post` は applied で、message の投稿者は bob、版は bob の `post` の版だけである

#### Scenario: ログの順で前の重なった投稿が後から届く

- **WHEN** mallory の `post` を受信した後で、同じ messageId でログの順で前の bob の `post` を受信する
- **THEN** message は作り直され、投稿者は bob、版は bob の `post` の版だけで、どちらの `post` も applied である

### Requirement: 編集の operation

依存先面の `operation.edit(messageId, bases, text)` は、message の `edit` operation を 1 つだけ生成 SHALL する。body は `messageId`、`bases` (元にした版の ID の配列)、`text` だけを持つ。
`bases` が空のとき、または手元にあるその message の版でない ID を含むときは、operation を生成せずに reject する。

#### Scenario: 生成される operation

- **WHEN** 投稿した message の heads を `bases` にして `operation.edit(messageId, heads, 'hello!')` を呼ぶ
- **THEN** message の `edit` の operation が 1 つだけ返り、body は `messageId`、`bases`、`text` だけを持つ

#### Scenario: 空の bases

- **WHEN** `operation.edit(messageId, [], 'hello!')` を呼ぶ
- **THEN** reject する

#### Scenario: 他の message の版を bases にする

- **WHEN** 別の message の版の ID を `bases` に入れて `operation.edit(messageId, [otherVersionId], 'hello!')` を呼ぶ
- **THEN** reject する

### Requirement: 版と heads

`edit` を consume すると、その operation の id を ID とする版が `bases` とともに保存 SHALL される。
message の heads は、その message の版のうち、同じ message のどの版の `bases` にも入っていないものとする。表示する版は heads のうち (`lamport`, `id`) が最も後の版で、heads が 2 つ以上なら競合とする。
heads が 0 件になったとき (`bases` が循環した受信分でだけ起きる) は、版のうち (`lamport`, `id`) が最も後の版を heads とみなす。

#### Scenario: 編集のあとの表示

- **WHEN** 投稿した message の heads を `bases` にして `operator.edit(messageId, heads, 'hello!')` を呼ぶ
- **THEN** `core.getMessage(messageId)` は本文が `hello!`、編集済みで、heads が `edit` の operation の id だけの message を返す

#### Scenario: 並行な編集の競合

- **WHEN** 2 つの端末が同じ heads を `bases` にして別々に `edit` を出し、同期する
- **THEN** 両方の端末で heads は 2 つの `edit` の版で競合とされ、表示する版は (`lamport`, `id`) が後の方である

#### Scenario: 競合のマージ

- **WHEN** 競合している 2 つの heads を両方とも `bases` にして `edit` を出す
- **THEN** heads はその `edit` の版だけになり、競合ではなくなる

#### Scenario: 元にした版より先に届いた編集

- **WHEN** `edit` の版 V を `bases` に持つ別の `edit` が、V の `edit` より先に届き (`post` は届いている)、そのあとで V の `edit` が届く
- **THEN** V が届いたあと、V は heads に入らず、heads は先に届いた `edit` の版だけである

#### Scenario: bases が循環した編集

- **WHEN** 自分の id と `post` の版を `bases` に持つ `edit` を受信し、heads が 0 件になる
- **THEN** `core.getMessage` と `core.getTimeline` は、その `edit` の版を表示する版で、heads がその版だけの message を返す。その heads を `bases` にして `edit` を出すと、heads はその `edit` の版だけになる

### Requirement: 編集と削除の許可

`edit` と `delete` は、operation の user が message の投稿者と等しいときだけ許可 SHALL される (null どうしも等しい)。許可されない受信した operation は ignored になり、手元の operator は reject する。
message がまだ無ければ、許可の判定は `WaitingError` を投げる (受信した operation は waiting になる)。公開面の `can.edit` と `can.delete` は、ログイン中のユーザでこの判定を返す。

#### Scenario: 他のユーザの編集

- **WHEN** user `alice` が投稿した message に、user `bob` で `operator.edit` を呼ぶ
- **THEN** `NotAllowedError` で reject し、版は増えない

#### Scenario: 他のユーザの編集の受信

- **WHEN** user `alice` が投稿した message への、user が `bob` の `edit` を受信する
- **THEN** その operation の状態は ignored で、版は増えない

#### Scenario: 投稿より先に届いた編集

- **WHEN** message の `edit` を、その message の `post` より先に受信し、そのあとで `post` を受信する
- **THEN** `edit` は先に waiting になり、`post` の受信のあとで applied になる

#### Scenario: 画面向けの判定

- **WHEN** user `alice` が投稿した message について、ログイン中のユーザが `alice` と `bob` のときに `can.edit` と `can.delete` を呼ぶ
- **THEN** `alice` では真、`bob` では偽が返る

### Requirement: 論理削除

依存先面の `operation.delete(messageId)` は、body が `messageId` だけの message の `delete` operation を 1 つだけ生成 SHALL する。consume すると message は削除済みになり、searchable から外れる。
削除の取り消しは無く、削除済みの message にもその後の `edit` を受け付ける (版は増えるが、削除済みのまま)。

#### Scenario: 削除した message

- **WHEN** 投稿した message に `operator.delete(messageId)` を呼ぶ
- **THEN** `core.getMessage(messageId)` は削除済みの message を返し、timeline に出ず、`searchableRecords` にその message の行が無い

#### Scenario: 削除と並行な編集

- **WHEN** 2 つの端末で、同じ message への `delete` と `edit` を別々に出し、同期する
- **THEN** 両方の端末で message は削除済みで、`edit` の版も持つ

### Requirement: timeline の読み取り

`core.getTimeline({ limit, before?, after? })` は、削除されていない message を (作成時刻, ID) の順で返 SHALL す。
`before` も `after` も無ければ最新の `limit` 件、`before` (作成時刻と ID の組) があればそれより前の最新の `limit` 件、`after` があればそれより後の最古の `limit` 件を返す。返す順はどれも古い順で、各件は表示する版の本文と、編集済みか・競合かを持つ。

#### Scenario: 最新の件

- **WHEN** 作成時刻の違う message を 3 件投稿し、`getTimeline({ limit: 2 })` を呼ぶ
- **THEN** 新しい方の 2 件が古い順に返る

#### Scenario: カーソルより前と後

- **WHEN** 3 件の message の真ん中の件の (作成時刻, ID) を `before` と `after` にして `getTimeline` を呼ぶ
- **THEN** `before` では最も古い 1 件が、`after` では最も新しい 1 件が返る

#### Scenario: 同じ作成時刻

- **WHEN** 作成時刻が同じ 2 件の message があり、`getTimeline({ limit: 10 })` を呼ぶ
- **THEN** ID の小さい方が先に返る

### Requirement: 版の一覧

`core.getVersions(messageId)` は、その message のすべての版を (`lamport`, `id`) の順で返 SHALL す。各版は ID、本文、作った operation の user と作成時刻と `lamport`、`bases` を持つ。message が無ければ空の配列を返す。

#### Scenario: 編集した message の版

- **WHEN** 投稿した message を 1 回編集し、`getVersions(messageId)` を呼ぶ
- **THEN** `post` の版 (`bases` が空) と `edit` の版 (`bases` が `post` の版の ID だけ) が、この順に返る

### Requirement: 形式と収束の固定

message は、形式の固定ファイル (`message/format.json`) と収束の固定ファイル (`message/convergence.json`) を持ち、収束のテストの fixture を持 SHALL つ。
fixture は、並行な編集の競合とマージ、削除と並行な編集、他のユーザの message、他のユーザが既にある messageId で偽造した `post` とそれに続く `delete` を含む。

#### Scenario: message の形式の固定ファイル

- **WHEN** message の形式の固定ファイルを読む
- **THEN** `post`、`edit`、`delete` の版 1 の body のスキーマと、message のテーブル定義がある

#### Scenario: message の収束のテスト

- **WHEN** message の fixture を収束のテストで検査する
- **THEN** 違反が無く、逆順やランダムな順では `post` より先に届いた `edit` と `delete` が waiting から applied になる

### Requirement: ID でまとめて読む

`core.getMessages(messageIds)` は、渡した ID の message を、渡した順に、`getMessage` と同じ形で返 SHALL す (削除済みを含む)。無い ID のものは含めない。空の配列には空の配列を返す。

#### Scenario: 渡した順に返る

- **WHEN** message を 3 件投稿し、2 件目を削除し、3 件目・無い ID・2 件目の順に `getMessages` に渡す
- **THEN** 3 件目と、削除済みの 2 件目が、この順に返る

### Requirement: 本文の索引への登録

message は `.indexes` で `text` (builtin-text を参照) を宣言し、consume の中で、表示する版 (heads のうち (lamport, id) が最も後の版、heads が無ければ版のうち最も後の版。画面に出す本文と同じ規則) の本文を、message の ID で `text` に書 SHALL く。
post は投稿した本文を書き、edit は message があり削除済みでなければ表示する版の本文を書き直し、delete は本文を消 SHALL す。

#### Scenario: 投稿と編集

- **WHEN** 本文 `会議の資料` の message を投稿し、本文を `議事録` に編集する
- **THEN** 語 `議事録` の検索に一致し、`資料` の検索に一致しない

#### Scenario: 競合

- **WHEN** 同じ版を元にして 2 つの端末が別々に `案A` と `案B` に編集して同期する
- **THEN** 表示する版の本文の語にだけ一致し、もう一方の版の本文の語には一致しない

#### Scenario: 削除

- **WHEN** 本文 `会議の資料` の message を削除する
- **THEN** 語 `資料` の検索に一致しない

#### Scenario: 作り直し

- **WHEN** 本文の索引を宣言していない message の形式で作り、message を投稿したワークスペースを、今の形式で開き直す
- **THEN** 開き直した後、投稿した message の本文の語の検索に一致する
