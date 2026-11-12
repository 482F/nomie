# Spec Delta

## MODIFIED Requirements

### Requirement: operation の付帯情報

ログに記録する operation は、プラグインが生成した `plugin` / `type` / `body` に加えて、次の付帯情報を持 SHALL つ。

- `id`: UUIDv7。operation を一意に表す。作成時刻は `id` の先頭 48 bit から導き、付帯情報の項目には持たない
- `lamport`: Lamport タイムスタンプ
- `actor`: operation を生成した端末の actorId
- `seq`: (`plugin`, `actor`) ごとに 1 から始まる連番
- `version`: その type の body の版 (「手元で生成した operation の版」を参照)
- `user`: operation を生成したユーザの ID か null (「手元で生成した operation のユーザ」を参照)

付帯情報は端末間で operation を受け渡しても変わらない。

#### Scenario: 手元で生成した operation の付帯情報

- **WHEN** actorId が X の端末で、tag の operation を初めて生成する
- **THEN** その operation の `actor` は X、`seq` は 1 で、`id` は UUIDv7 の形式である

#### Scenario: プラグインごとの連番

- **WHEN** 同じ端末で tag の operation を 2 つ、searchable の operation を 1 つ生成する
- **THEN** tag の operation の `seq` は 1, 2、searchable の operation の `seq` は 1 になる

## ADDED Requirements

### Requirement: 手元で生成した operation の版

手元で生成した operation の `version` には、記録する時点で読み込んでいるプラグインのスキーマの、その type の版を付け SHALL る。

#### Scenario: 版

- **WHEN** `saveTag` の版が 1 の tag を読み込んだ端末で、tag の operation を生成する
- **THEN** その operation の `version` は 1 である

### Requirement: 手元で生成した operation のユーザ

手元で生成した operation の `user` には、ログを用意するときに渡した「現在のユーザを返す関数」の、記録する時点の値を付け SHALL る。
関数を渡していなければ null を付ける。

#### Scenario: user

- **WHEN** 現在のユーザを返す関数が `'alice'` を返す状態で operation を生成し、関数が `'bob'` を返すように変えてから、もう 1 つ operation を生成する
- **THEN** 1 つ目の operation の `user` は `'alice'`、2 つ目は `'bob'` である

#### Scenario: user の関数を渡さない

- **WHEN** 現在のユーザを返す関数を渡さずにログを用意し、operation を生成する
- **THEN** その operation の `user` は null である

### Requirement: 受信した operation の外枠の検査

受信した operation は、記録する前に 1 件ずつ外枠を検査 SHALL する。外枠がコアの形式 (operation-sync を参照) のスキーマに合わない (項目の過不足を含む) もの、
`id` が小文字の UUIDv7 の形 (8-4-4-4-12 の 16 進で、version の桁が 7、variant の上位 2 bit が 10) でないもの、
`seq` `lamport` `version` が 1 未満のものは、記録も consume もせずに捨て、捨てた値と理由を通知する。
捨てても、同じ受信の他の operation の記録と適用は止めない。

#### Scenario: 不正な 1 件

- **WHEN** 3 つの operation を受信し、2 つ目の `seq` が文字列 `'2'` である
- **THEN** 1 つ目と 3 つ目は記録・適用され、2 つ目はログに残らず、2 つ目の値と理由が通知される

#### Scenario: UUIDv7 でない id

- **WHEN** `id` が UUIDv4 (version の桁が 4) の operation を受信する
- **THEN** その operation はログに残らず、通知される

#### Scenario: 余分な項目

- **WHEN** 付帯情報に無い項目を持つ operation を受信する
- **THEN** その operation はログに残らず、通知される

#### Scenario: 1 未満の seq

- **WHEN** `seq` が 0 の operation を受信する
- **THEN** その operation はログに残らず、通知される

### Requirement: (plugin, actor, seq) の重なり

受信した operation の (`plugin`, `actor`, `seq`) が、ログにある別の `id` の operation と同じ場合、その operation を記録も consume もせずに捨て、
受信した operation と、ログにある operation の `id` を通知 SHALL する。
同じ `id` の operation (重複) は、これまでどおり通知せずに無視する。

#### Scenario: 別の operation との重なり

- **WHEN** actor X の tag の `seq` 1 をログに持つ端末が、`id` だけが違う actor X の tag の `seq` 1 の operation を受信する
- **THEN** 受信した operation はログに残らず consume もされず、受信した operation とログにある operation の `id` が通知される

#### Scenario: 重複は通知しない

- **WHEN** ログにある operation と同じ `id` の operation を受信する
- **THEN** 記録も consume もされず、重なりは通知されない

### Requirement: ログを書く手段

ログに operation を記録する手段と、operation を適用済みにする手段は、ログごとに 1 回だけ取り出せ SHALL る。2 回目の取り出しはエラーになる。
plugin-runtime は用意されるときにこれを取り出すので、plugin-runtime と同じ scope の他の処理はログを書けず、読む手段 (summary、差分、未適用の一覧) だけを使える。

#### Scenario: runtime の外からの取り出し

- **WHEN** plugin-runtime を用意した scope で、ログを書く手段を取り出す
- **THEN** エラーになる

#### Scenario: 2 回目の取り出し

- **WHEN** plugin-runtime の無い scope で、ログを書く手段を 2 回取り出す
- **THEN** 1 回目は取り出せ、2 回目はエラーになる

### Requirement: 新しすぎる版の operation の保持

受信した operation の consume が、新しすぎる operation であることが分かるエラーで失敗した場合も、他の consume の失敗と同じく、operation を未適用としてログに残 SHALL す。
ログに残るので、取り寄せの応答で他の端末にも返る (中継される)。その type の版を読み込んだ端末は、受け取って適用できる。

#### Scenario: 新しすぎる版の中継

- **WHEN** item の `addItem` の版が 1 の端末 B が、版 2 の端末 A から `addItem` の版 2 の operation を受信し、そのあとで版 2 の端末 C が B から取り寄せる
- **THEN** B ではその operation が未適用でログに残り、新しすぎることが分かるエラーで consume の失敗が通知され、C はその operation を受信して適用する
