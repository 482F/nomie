# operation-permission Specification

## Purpose

operation を出したユーザがその operation を出してよいか (許可) を、プラグインが operation の type ごとに判定する。
拒否された operation は受信側では状態を変えずに適用済みとし、手元では記録せず、画面は同じ判定から操作できるかを知る。

## Requirements

### Requirement: allow の定義

プラグインは builder の `.allow(({ repo }) => ({ <type>: ({ user }, body) => boolean | Promise<boolean> }))` で、operation の type ごとに許可の判定を書け SHALL る。
`.allow` は `.schema` の後でだけ書け、キーは schema の type の一部で、どの type も書かなくてよい。書かない type の operation は許可する。
判定の関数は第 1 引数に operation の付帯情報の `user` だけを持つオブジェクト、第 2 引数に body を受け取る。body の型は schema から決まる。
`repo` は自分のリポジトリの読む関数だけを持つ。

#### Scenario: allow を書かない type

- **WHEN** `addItem` にだけ allow を書いたプラグインの、`addNote` の operation を受信する
- **THEN** `addNote` は許可として扱われ、consume される

#### Scenario: schema に無い type

- **WHEN** `.allow` の戻り値に schema に無い type のキーを書く
- **THEN** 型エラーになり、型の検査を迂回しても `define()` がエラーになる

#### Scenario: 受け取るものの型

- **WHEN** allow の関数の第 1 引数から `id` や `lamport` を、`repo` から `repository` の `write` で定義した関数を参照する
- **THEN** 型エラーになり、実行時にも undefined である

#### Scenario: body の型

- **WHEN** body のスキーマが `{ itemId: string() }` の type の allow で、第 2 引数の `itemId` を参照する
- **THEN** 型の注釈を書かずに `string` 型が付く

### Requirement: consume の前の許可の判定

受信した operation (再試行を含む) は、body の検査を通ったあと consumer を呼ぶ前に、その type の allow を、operation の付帯情報の `user` と body で評価 SHALL する。
評価は consume と同じトランザクションの中で行う。偽ならその operation の consumer を呼ばずに ignored とし (operation-log の「受信した operation の適用」)、失敗の通知はしない。

#### Scenario: 拒否された受信

- **WHEN** 作った user と違う user の `addNote` を拒否する allow を持つプラグインで、別の user が出した `addNote` の operation を受信する
- **THEN** consumer は呼ばれず、テーブルは変わらず、その operation はログで ignored になり、失敗の通知も適用の通知も出ない

#### Scenario: 許可された受信

- **WHEN** 同じプラグインで、item を作った user が出した `addNote` の operation を受信する
- **THEN** consume され、その operation はログで applied になる

#### Scenario: 判定に要る record が未着

- **WHEN** allow が参照する item がまだ無いので allow が `WaitingError` を投げる operation を受信し、そのあとで item の operation を受信する
- **THEN** 初めは waiting として未適用に残り、item の適用の後の再試行で allow が評価し直され、許可なら applied、拒否なら ignored になる

### Requirement: 手元の operator の拒否

公開面の `operator` は、生成した operation を記録して consume するトランザクションの中で、各 operation の consumer を呼ぶ前に、その type の allow を、
記録に付けた `user` (operator を呼んだ時点のログイン中のユーザ。ログインの `register` では、ログインする handle) で評価 SHALL する。混ざった他のプラグインの operation も含めて 1 つでも偽なら、記録と consume をすべてロールバックし、
拒否であることが分かるエラーで reject する。何も配布せず、適用の通知も出さない。

#### Scenario: 拒否された operator

- **WHEN** 現在のユーザが、allow で拒否される operation を出す `operator` を呼ぶ
- **THEN** `operator` は拒否であることが分かるエラーで reject し、ログにもテーブルにも何も残らない

#### Scenario: 混ざった operation の拒否

- **WHEN** 先頭の operation は許可され、混ざった依存先のプラグインの operation が拒否される `operator` を呼ぶ
- **THEN** `operator` は reject し、先頭の operation による変更もテーブルに残らず、どちらもログに記録されない

### Requirement: 操作できるかの判定

公開面は、`operator` と同じ type ごとに `can.<type>(...operator の引数)` を持 SHALL つ。
`can` は operation の関数で operation を生成し、生成したすべての operation (混ざった他のプラグインの分を含む) について、
その type の allow を、現在のユーザと body で、今の DB の状態に対して評価する。全部が許可なら真、1 つでも偽なら偽で resolve する。
allow が `WaitingError` を投げたら偽とする。記録も consume もせず、テーブルもログも変えない。
operation の関数か allow が `WaitingError` 以外の例外を投げたら reject する。

#### Scenario: 許可される操作

- **WHEN** 現在のユーザが作った item について `can.addNote(itemId, 'text')` を呼ぶ
- **THEN** 真になり、ログとテーブルは変わらない

#### Scenario: 拒否される操作

- **WHEN** 他のユーザが作った item について `can.addNote(itemId, 'text')` を呼ぶ
- **THEN** 偽になる

#### Scenario: 混ざった operation

- **WHEN** 依存先のプラグインの operation を混ぜて返す operator について、混ざった operation だけが拒否される引数で `can` を呼ぶ
- **THEN** 偽になる

#### Scenario: 判定に要る record が無い

- **WHEN** allow が参照する item が無いので `WaitingError` を投げる引数で `can` を呼ぶ
- **THEN** 偽になる

#### Scenario: 引数の型

- **WHEN** `can.addNote` に operator の `addNote` と違う型の引数を渡す
- **THEN** 型エラーになる

### Requirement: allow が読んでよいもの

allow の結果は届く順によら SHALL ない。そのため、allow が読んでよいのは、operation の付帯情報の `user` と body と、自分のリポジトリのうち、一度書いたら変わらない事実 (message の投稿者など) だけとする。
その事実を書く consumer は、同じ事実を書く operation が 2 つあれば、ログの順 (`lamport`, `id`) で前のものを残す。
前のものが、後のものを consume した後で届いたら、`RebuildRequiredError` を投げてプラグインを作り直す (table-rebuild の「実行時の作り直し」)。
事実がまだ無ければ、allow は `WaitingError` を投げてよい。
この規則を守っているかを確かめる型や実行時の検査は無い。ビルトインのプラグインとテスト用の item の収束のテストの fixture は、allow が読む事実を書く operation の重なりを含む。
ビルトインでないプラグインは、収束のテストに同じ重なりを書かなければ確かめられない。

#### Scenario: 投稿者の書き換え

- **WHEN** 同じ messageId の `post` を、ログの順で後の mallory、mallory の `delete`、ログの順で前の bob の順に受信した端末と、ログの順に受信した端末がある
- **THEN** どちらの端末でも、投稿者は bob で、mallory の `delete` は ignored である
