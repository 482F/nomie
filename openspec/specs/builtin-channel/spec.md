# builtin-channel Specification

## Purpose

チャンネル (名前・検索の文字列・投稿時に付けるタグ・パブリックかプライベートか) を作る・変える・消すビルトインプラグイン (`channel`)。
設定は作成と変更をまとめた後勝ちで、変えられるのは作った人だけ。プライベートなチャンネルを隠すのは画面だけで、core の読む口が見る人で絞る。

## Requirements

### Requirement: チャンネルの operation

ビルトインのプラグイン `channel` は、依存先を持たず、operation `create`・`update`・`delete` (どれも版 1) を持 SHALL つ。
依存先面の `operation.create(name, query, tags, isPrivate, channelId)` は、`channelId` (null なら新しい UUIDv7。手元に同じ ID のチャンネルがあれば throw SHALL する) の `create` を 1 つ返 SHALL す。
`operation.update(channelId, name, query, tags)` は `update` を 1 つ、`operation.delete(channelId)` は `delete` を 1 つ返 SHALL す。
`create` と `update` の関数は、名前が空白だけか、query が読めない (query-language の `parseQuery` が失敗する) か、タグの名前か表示名が規則に合わなければ throw SHALL する。
タグは名前の重なりを除き (前のものを残す)、渡した順に body に入れ SHALL る。

#### Scenario: 作る

- **WHEN** `operation.create('仕事', '#work', [{ name: 'work', displayName: 'Work' }, { name: 'work', displayName: 'WORK' }], false, null)` を呼ぶ
- **THEN** `create` が 1 つ返り、body のタグは `{ name: 'work', displayName: 'Work' }` だけである

#### Scenario: 読めない query

- **WHEN** `operation.create('x', '#a (', [], false, null)` と `operation.update(id, 'x', '#a (', [])` を呼ぶ
- **THEN** どちらも throw する

#### Scenario: 空の名前と規則に合わないタグ

- **WHEN** 名前 ` ` で `create` を呼び、タグの名前 `Not Ok` で `create` を呼ぶ
- **THEN** どちらも throw する

### Requirement: チャンネルを保存する

`create` を consume すると、チャンネルが保存 SHALL される。作った人は operation の user、作成時刻は operation の作成時刻で、設定 (名前・query・タグ) は body のもの、プライベートかは body の `private` である。
同じ `channelId` のチャンネルが既にあれば、それを作った `create` とログの順 (`lamport`, `id`) で比べ、consume する `create` が後なら何も書か SHALL ない。
前なら `RebuildRequiredError` を投げ SHALL る (作り直しで、前の `create` を先に consume する)。

#### Scenario: 重なった create

- **WHEN** bob の `create` を受信した後で、同じ channelId でログの順で後の mallory の `create` を受信する
- **THEN** mallory の `create` は applied で、チャンネルの作った人は bob、設定は bob のものである

#### Scenario: 前の create が後から届く

- **WHEN** mallory の `create` を受信した後で、同じ channelId でログの順で前の bob の `create` を受信する
- **THEN** 作り直され、チャンネルの作った人は bob になる

### Requirement: 設定を変える

`update` を consume すると、今の設定を書いた operation (`create` か `update`) とログの順で比べ、`update` が後のときだけ、名前・query・タグをまとめて置き換え SHALL る。
削除済みのチャンネルでも同じ規則で書く。

#### Scenario: 並行な変更

- **WHEN** 作った人が 2 つの端末で、同期の前に別の名前と query に変え、同期する
- **THEN** どちらの端末でも、ログの順で後の `update` の名前・query・タグだけになる (項目ごとに混ざらない)

### Requirement: 消す

`delete` を consume すると、チャンネルを削除済みに SHALL する。取り消しは無い。

#### Scenario: 消す

- **WHEN** 作った人が `operator.delete(channelId)` を呼ぶ
- **THEN** `core.getChannels(作った人)` にそのチャンネルが出ず、`core.getChannel(channelId, 作った人)` は null である

### Requirement: チャンネルの許可

`create` は誰でもでき SHALL る。`update` と `delete` は、operation の user がチャンネルを作った人と等しい (null どうしも等しい) ときだけ許可 SHALL する。
チャンネルが無ければ `WaitingError` を投げ SHALL る。パブリックなチャンネルも同じである。

#### Scenario: ほかの人の変更

- **WHEN** alice が作ったパブリックなチャンネルを、bob で `can.update` と `can.delete` を呼び、bob の `update` を受信する
- **THEN** `can` はどちらも false で、受信した `update` は ignored になり、設定は変わらない

#### Scenario: create より先に届いた update

- **WHEN** `create` より先に、同じ channelId の作った人の `update` を受信し、その後で `create` を受信する
- **THEN** `update` は waiting になり、`create` の受信の後で applied になる

### Requirement: 見えるチャンネル

core の `getChannels(viewer)` は、削除されておらず、パブリックか作った人が `viewer` のチャンネルを、名前、ID の順に返 SHALL す。
`getChannel(channelId, viewer)` は同じ条件で 1 つを返し、無いか見えなければ null を返 SHALL す。
返すチャンネルは、ID・名前・query・タグ (`{ name, displayName }` の配列)・プライベートか・作った人・作成時刻を持つ。

#### Scenario: プライベートなチャンネル

- **WHEN** alice がプライベートなチャンネル `p` とパブリックなチャンネル `q` を作り、`getChannels('alice')`・`getChannels('bob')`・`getChannel(p, 'bob')` を呼ぶ
- **THEN** alice には `p` と `q` が名前の順に、bob には `q` だけが返り、`getChannel(p, 'bob')` は null である
