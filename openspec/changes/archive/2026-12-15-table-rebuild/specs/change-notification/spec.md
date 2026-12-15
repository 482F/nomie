## MODIFIED Requirements

### Requirement: 変化の知らせ

plugin-runtime は、operation を適用して変える処理 (手元の operator、受信した operation の適用、未適用の operation の再試行) の 1 回の呼び出しが終わった後に、
その呼び出しで applied になった operation のプラグインの名前を、適用した順に重複なく並べて `changed` で 1 回だけ知らせ SHALL る。
この要件の処理には、公開面の core と `can` と `watch` の読み取りのうち、待っていた作り直しを行ったもの (table-rebuild の「作り直しは公開面の処理より先に行う」) を含む。
索引の提供者の名前は載せない (提供者の行は、それを宣言したプラグインの consume だけが書く)。
1 件ごとの `applied` の知らせは、作り直しの replay を除いて、これまでどおり出す。
その呼び出しでプラグインを作り直したら (table-rebuild を参照)、作り直したプラグインの名前も、applied になった operation のプラグインの名前とあわせて重複なく載せる。

#### Scenario: 手元の operator

- **WHEN** label と tag の operation を 1 回で出す label の `operator` を呼んで成功する
- **THEN** `changed` が 1 回だけ出て、`plugins` は `label` と `tag` を 1 回ずつ持つ

#### Scenario: 受信した複数の operation

- **WHEN** tag の operation を 2 件まとめて受信し、両方が applied になる
- **THEN** `applied` は 2 回、`changed` は `plugins: ['tag']` で 1 回だけ出る

#### Scenario: 同じ受信の中で待っていたものが適用される

- **WHEN** message の `edit` が waiting で残っている端末が、その `post` を受信して両方が applied になる
- **THEN** その受信について `changed` は 1 回だけ出て、`plugins` は `message` を 1 回だけ持つ

#### Scenario: 起動時の再試行

- **WHEN** item が無いので broken で残っていた item の `addUncheckedNote` が、item を受信した後の `retryUnapplied` で applied になる
- **THEN** その `retryUnapplied` について `changed` が `plugins: ['item']` で 1 回出る

#### Scenario: 索引の提供者は載せない

- **WHEN** consume で searchable の書き口に登録する tag の `saveTag` を呼ぶ
- **THEN** `changed` の `plugins` は `['tag']` で、`searchable` を含まない

#### Scenario: 知らせを受けてすぐに読む

- **WHEN** `changed` のリスナの中で、公開面の core を呼ぶ
- **THEN** 止まらずに resolve し、知らせた変化を含む結果が返る

#### Scenario: 作り直しを含む呼び出し

- **WHEN** message の形式の記録を書き換えたワークスペース DB を開き、`retryUnapplied` で message を作り直す
- **THEN** その `retryUnapplied` について `changed` が `plugins: ['message']` で 1 回出て、作り直しの間に `applied` は出ない

### Requirement: 変化の無い呼び出しは知らせない

operation を適用する処理の 1 回の呼び出しで、applied になった operation が 1 件も無く、作り直したプラグインも無ければ、plugin-runtime は `changed` を出さ SHALL ない。

#### Scenario: 拒否・待ち・失敗だけの受信

- **WHEN** 受信した operation がすべて ignored、waiting、broken のどれかになる
- **THEN** `changed` は出ない

#### Scenario: 失敗した operator

- **WHEN** consume が失敗するか allow で拒否されて、`operator` が reject する
- **THEN** `changed` は出ない

#### Scenario: 記録済みのものだけの受信

- **WHEN** 既にログにある operation だけを受信する
- **THEN** `changed` は出ない
