## MODIFIED Requirements

### Requirement: lazy の検査

`lazy()` は、ログの外に置く大きい中身 (blob) への参照を表 SHALL す。スキーマの検査は、値が文字列であることだけを確かめる。

参照の書式は、`b1-` に小文字の 16 進 64 桁を続けたものとする (`blob-store` の「blob の番号」)。
手元の operator が作った operation の body の `lazy` の値がこの書式でなければ、記録せずに reject する。受信した operation では、書式が違っても失敗にしない。

#### Scenario: lazy の値

- **WHEN** `lazy()` で `'any-string'` と `1` を検査する
- **THEN** 前者は受け入れられ、後者は受け入れられない

#### Scenario: 手元の operation の書式の違う参照

- **WHEN** operator が、`lazy` の値が `'any-string'` の body を返す
- **THEN** operator は reject し、ログにもテーブルにも何も残らない

#### Scenario: 受信した operation の書式の違う参照

- **WHEN** `lazy` の値が `'b2-x'` の operation を受信する
- **THEN** operation は適用され、その参照は取り寄せの対象にならない

### Requirement: コア専用の型

`jsonObject()` は、JSON の値 (null、真偽値、有限の数、文字列と、それらだけからなる配列とオブジェクト) だけからなるオブジェクトを表 SHALL す。
検査は、値が配列でないオブジェクトで、入れ子の値がすべて JSON の値であることだけを確かめ、キーの名前と値の形は問わない。
直列化は `{"kind":"jsonObject"}` で、`lazy` の列挙は中に入らない。
`bytes()` は、`Uint8Array` を表す。直列化は `{"kind":"bytes"}` で、中身を取り寄せる応答 (blob-sync) だけに使う。
どちらも、プラグインの body のスキーマに含めると、プラグインの `define()` がエラーになる。

#### Scenario: jsonObject の検査

- **WHEN** `jsonObject()` で `{ a: [1, { b: null }] }`、`[1]`、`null`、`{ a: new Uint8Array(1) }` を検査する
- **THEN** 1 つ目だけを受け入れ、残りは拒否する

#### Scenario: プラグインの body での使用

- **WHEN** body のスキーマに `jsonObject()` を含むプラグインと、`bytes()` を含むプラグインの `define()` を呼ぶ
- **THEN** どちらもエラーになる

#### Scenario: bytes の検査

- **WHEN** `bytes()` で `new Uint8Array(1)`、`[1]`、`'AA=='` を検査する
- **THEN** 1 つ目だけを受け入れ、残りは拒否する
