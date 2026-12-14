## MODIFIED Requirements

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

### Requirement: 形式と収束の固定

message は、形式の固定ファイル (`message/format.json`) と収束の固定ファイル (`message/convergence.json`) を持ち、収束のテストの fixture を持 SHALL つ。
fixture は、並行な編集の競合とマージ、削除と並行な編集、他のユーザの message、他のユーザが既にある messageId で偽造した `post` とそれに続く `delete` を含む。

#### Scenario: message の形式の固定ファイル

- **WHEN** message の形式の固定ファイルを読む
- **THEN** `post`、`edit`、`delete` の版 1 の body のスキーマと、message のテーブル定義がある

#### Scenario: message の収束のテスト

- **WHEN** message の fixture を収束のテストで検査する
- **THEN** 違反が無く、逆順やランダムな順では `post` より先に届いた `edit` と `delete` が waiting から applied になる
