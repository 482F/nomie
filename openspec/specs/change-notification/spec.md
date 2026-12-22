# change-notification Specification

## Purpose

手元の operator や受信した operation で DB が変わったことを、変わったプラグインの単位で画面に依存せずに知らせ、
プラグインの core で読んだ結果を、読んだものに関わる変化があったときに取り直す口を用意する。

## Requirements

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

### Requirement: 読む関数の取り直し

plugin-runtime は、読み込んだプラグインと、読む関数と、結果と例外の受け取り手をとる `watch` を持 SHALL つ。
`watch` は読む関数をすぐに 1 回実行し、結果を受け取り手に渡す。読む関数は追跡用の面を受け取り、その面はプラグインのキーごとに `core` だけを持つ。
追跡用の面の core の関数は、公開面の core と同じく、1 回の呼び出しごとに operation の記録・適用・判定と同じ列で順に実行して Promise を返す。

#### Scenario: 初めの実行

- **WHEN** 追跡用の面の `message.core.getTimeline()` を返す読む関数で `watch` を呼ぶ
- **THEN** 読む関数が 1 回実行され、今の timeline が結果の受け取り手に 1 回渡される

#### Scenario: 追跡用の面に書く関数が無い

- **WHEN** 追跡用の面の `message` の `operator` や `can` を参照する
- **THEN** 型エラーになり、実行時にも undefined である

#### Scenario: 追跡用の面の core の型

- **WHEN** 追跡用の面の `message.core.getMessage` の戻り値の型を見る
- **THEN** 読み込んだ message の core の `getMessage` の結果を解決する Promise である

### Requirement: 取り直しの依存

`watch` は、読む関数の 1 回の実行で追跡用の面を通して呼んだ core のプラグインと、その推移的な依存先を、その実行の依存と SHALL する。
依存のどれかを `plugins` に含む `changed` が出たら読む関数を実行し直し、新しい結果を受け取り手に渡す。依存を含まない `changed` では実行し直さない。
依存は実行のたびに求め直す。

#### Scenario: 読んだプラグインの変化

- **WHEN** `message.core.getTimeline()` を読む `watch` の後で、message の `post` を呼ぶ
- **THEN** 読む関数が実行し直され、新しい message を含む timeline が受け取り手に渡される

#### Scenario: 依存先の変化

- **WHEN** `message.core.getTimeline()` だけを読む `watch` の後で、tag の `saveTag` を呼ぶ (message は tag に依存する)
- **THEN** 読む関数が実行し直される

#### Scenario: 関わりの無い変化

- **WHEN** `message.core.getTimeline()` だけを読む `watch` の後で、user の `register` を呼ぶ (message は user に依存しない)
- **THEN** 読む関数は実行し直されず、受け取り手は呼ばれない

#### Scenario: 複数のプラグインを組み合わせて読む

- **WHEN** `message.core.getTimeline()` と `user.core.getUsers()` を読む `watch` の後で、user の `register` を呼ぶ
- **THEN** 読む関数が実行し直される

#### Scenario: 実行ごとに依存が変わる

- **WHEN** 1 回目の実行では `user.core.getUsers()` を読み、2 回目の実行からは `message.core.getTimeline()` だけを読む読む関数で、2 回目の実行の後に user の `register` を呼ぶ
- **THEN** 読む関数は実行し直されない

### Requirement: 実行中の変化

読む関数の実行中に、その実行の依存のどれかを `plugins` に含む `changed` が出たら、`watch` はその実行の結果 (と例外) を受け取り手に渡さずに捨て、読む関数を実行し直 SHALL す。
実行中に出た複数の `changed` は、1 回の実行し直しにまとめる。

#### Scenario: 実行中に依存が変わる

- **WHEN** `message.core.getTimeline()` を読んだ後に外から与えた Promise を待つ読む関数で `watch` を呼び、待っている間に message の `post` を呼び、その後で Promise を解決する
- **THEN** 初めの実行の結果は受け取り手に渡されず、`post` の message を含む実行し直しの結果だけが渡される

#### Scenario: 実行中の関わりの無い変化

- **WHEN** 上と同じ読む関数で、待っている間に user の `register` を呼ぶ
- **THEN** 初めの実行の結果がそのまま受け取り手に渡され、実行し直されない

### Requirement: 取り直しの例外

読む関数が例外を投げるか reject したら、`watch` はその例外を例外の受け取り手に渡 SHALL し、取り直しを続ける。
その実行の依存は、例外の前に追跡用の面を通して呼んだ core のプラグインとその推移的な依存先とし、依存に当たる `changed` で実行し直す。

#### Scenario: 例外の後に取り直す

- **WHEN** `message.core.getMessage(id)` を読み、結果が無ければ例外を投げる読む関数で `watch` を呼び、その後でその id の message を `post` で作る
- **THEN** 初めの実行の例外が例外の受け取り手に渡され、`post` の後の実行し直しの結果が結果の受け取り手に渡される

### Requirement: 取り直しを止める

`watch` は、取り直しを止める関数を返 SHALL す。止めた後は、実行中だった読む関数の結果も含めて、受け取り手を呼ばず、`changed` で実行し直さない。
`watch` が `changed` に足したリスナは、止めるときに外す。

#### Scenario: 止めた後の変化

- **WHEN** `watch` の返した関数を呼んで止めた後で、依存に当たる `changed` が出る
- **THEN** 読む関数は実行されず、受け取り手は呼ばれない

#### Scenario: 実行中に止める

- **WHEN** 読む関数の実行中に、止める関数を呼ぶ
- **THEN** その実行の結果は受け取り手に渡されない

### Requirement: 追跡用の面を使える間

追跡用の面は、それを受け取った読む関数の実行が終わるまで (読む関数の返した Promise が決着するまで) だけ使え SHALL る。
終わった後に追跡用の面の core を呼ぶとエラーになる (待ち忘れた読み取りが依存に入らないことを見逃さないため)。

#### Scenario: 待ち忘れた読み取り

- **WHEN** 読む関数が追跡用の面を外に持ち出し、実行が終わった後でその `message.core.getTimeline()` を呼ぶ
- **THEN** エラーになる

### Requirement: 読む関数の中の検索

`watch` の読む関数は、追跡用の面に加えて、検索の関数 `search(tree, page)` (search-executor と同じ引数と結果) を受け取 SHALL る。
読む関数の 1 回の実行で `search` を呼んだら (失敗した検索を含む)、読み込んだすべてのプラグインを、その実行の依存と SHALL する。
`search` を使える間は、追跡用の面と同じである (終わった後に呼ぶとエラーになる)。

#### Scenario: 一致するものが増える

- **WHEN** タグ `a` の検索を読む `watch` の後で、既にある message にタグ `a` を付ける
- **THEN** 読む関数が実行し直され、その message を含む結果が受け取り手に渡される

#### Scenario: 葉に出てこないプラグインの変化

- **WHEN** 条件の無い木の検索を読む `watch` の後で、message を投稿する
- **THEN** 読む関数が実行し直され、その message を含む結果が受け取り手に渡される

#### Scenario: 失敗した検索

- **WHEN** 失敗する検索を読む `watch` が例外を渡した後で、message を投稿する
- **THEN** 読む関数が実行し直される

#### Scenario: 検索しなければ依存は変わらない

- **WHEN** tag の core だけを読む `watch` の後で、message を編集する
- **THEN** 読む関数は実行し直されない

#### Scenario: 実行が終わった後の検索

- **WHEN** 読む関数が `search` を外に持ち出し、実行が終わった後で呼ぶ
- **THEN** エラーになる
