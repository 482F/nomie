# body-schema Specification

## Purpose

operation の body の形を宣言するスキーマ。1 つの宣言から、値の実行時の検査、TypeScript の型、形式を固定するための直列化を導き、
body を JSON で往復できる値に限る。コアの形式 (operation の外枠と c2c のメッセージ) も、コア専用の型を加えて同じスキーマで書く。
実装は tsutil (`@my/util`) にある。

## Requirements

### Requirement: 型の集合

プラグインの body のスキーマは `string` `integer` `real` `boolean` `literal` `nullable` `array` `object` `ref` `lazy` の組み合わせだけで書 SHALL く。
キーの省略、union、任意のキーを持つオブジェクト (map)、任意の JSON を表す型は持たない。値が無いことは `nullable` で表す。
コアの形式のスキーマだけは、これに加えてコア専用の型 `jsonObject` を使う (「コア専用の型」を参照)。

#### Scenario: 型の作り手

- **WHEN** スキーマを書く関数が引数で受け取る型の作り手を列挙する
- **THEN** `string` `integer` `real` `boolean` `literal` `nullable` `array` `object` `ref` `lazy` の 10 個だけがあり、`jsonObject` は無い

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

### Requirement: スカラーの検査

`string` は文字列を、`boolean` は真偽値を、`integer` は安全な整数 (絶対値が 2^53 - 1 以下の整数) を、`real` は有限の数を受け入れ、
それ以外の値を拒否 SHALL する。

#### Scenario: integer に小数

- **WHEN** `integer()` で `1.5` を検査する
- **THEN** 拒否する

#### Scenario: integer に安全でない整数

- **WHEN** `integer()` で `2 ** 53` を検査する
- **THEN** 拒否する

#### Scenario: real に有限でない数

- **WHEN** `real()` で `NaN` と `Infinity` を検査する
- **THEN** どちらも拒否し、`1.5` は受け入れる

#### Scenario: 型の違う値

- **WHEN** `string()` で `1` を検査する
- **THEN** 拒否する

### Requirement: literal の検査

`literal(...候補)` は、候補のいずれかと等しい値だけを受け入れ SHALL る。候補に書けるのは文字列・有限の数・真偽値。

#### Scenario: 候補に無い値

- **WHEN** `literal('red', 'blue')` で `'green'` を検査する
- **THEN** 拒否し、`'red'` は受け入れる

### Requirement: nullable と array の検査

`nullable(t)` は `null` か `t` を満たす値を受け入れ、`array(t)` はすべての要素が `t` を満たす配列を受け入れ SHALL る。
`nullable` は `undefined` を受け入れない。

#### Scenario: nullable に undefined

- **WHEN** `nullable(string())` で `undefined` を検査する
- **THEN** 拒否し、`null` と `'a'` は受け入れる

#### Scenario: array の要素の不一致

- **WHEN** `array(integer())` で `[1, 'a']` を検査する
- **THEN** 拒否する

### Requirement: object のキーの過不足

`object({...})` は、宣言したキーをすべて持ち、それ以外のキーを持たないオブジェクトだけを受け入れ SHALL る。
値が `nullable` のキーも省略できない。配列と `null` はオブジェクトとして受け入れない。

#### Scenario: キーの不足

- **WHEN** `object({ a: string(), b: nullable(string()) })` で `{ a: 'x' }` を検査する
- **THEN** 拒否する

#### Scenario: 余分なキー

- **WHEN** `object({ a: string() })` で `{ a: 'x', c: 1 }` を検査する
- **THEN** 拒否する

### Requirement: ref の型と検査

`ref(column)` は、テーブル定義の列を受け取り、その列の値の型 (列ごとに区別される branded の型) を表 SHALL す。
実行時は列の元の型 (`integer` / `real` / `string` / `boolean`) だけを検査し、参照先の行があるかは検査しない。
それ以外の型の列 (`blob` / `json`) は渡せない。

#### Scenario: ref の型

- **WHEN** 文字列の列 `tags.id` を `ref` に渡したスキーマから型を導く
- **THEN** その位置の型は `tags.id` の値の型で、ただの `string` を代入すると型エラーになる

#### Scenario: ref の実行時の検査

- **WHEN** 文字列の列の `ref` で、どの行にも無い ID の文字列と、数 `1` を検査する
- **THEN** 文字列は受け入れ、数は拒否する

#### Scenario: 渡せない列

- **WHEN** `blob` の列を `ref` に渡す
- **THEN** 型エラーになる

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

### Requirement: lazy の参照の列挙

スキーマとそれを満たす値から、`lazy` の位置にある値をすべて列挙でき SHALL る。`object` / `array` / `nullable` の中にあるものも含む。

#### Scenario: 入れ子の lazy

- **WHEN** `object({ file: lazy(), thumbs: array(lazy()), note: string() })` と `{ file: 'f', thumbs: ['t1', 't2'], note: 'n' }` から列挙する
- **THEN** `'f'` `'t1'` `'t2'` が得られ、`'n'` は含まない

### Requirement: 型の導出

スキーマから値の TypeScript の型を導 SHALL く。型を絞れるのは `literal` と `ref` だけで、
型引数で `string` などを任意の型に絞ることはできない (実行時の検査と型が食い違うため)。

#### Scenario: 導かれる型

- **WHEN** `object({ name: string(), color: nullable(literal('red', 'blue')), tags: array(integer()) })` から型を導く
- **THEN** `{ name: string; color: 'red' | 'blue' | null; tags: number[] }` になる

#### Scenario: 型引数による絞り込み

- **WHEN** `string<'a'>()` のように型引数を書く
- **THEN** 型エラーになる

### Requirement: 検査の失敗の知らせ方

検査が失敗したとき、最初に合わなかった値の位置 (オブジェクトのキーと配列の添字の並び) と、期待した型を知らせ SHALL る。

#### Scenario: 失敗の位置

- **WHEN** `object({ tags: array(string()) })` で `{ tags: ['a', 1] }` を検査する
- **THEN** 位置 `tags[1]` と、期待した型 `string` が知らされる

### Requirement: 直列化

スキーマを、値の形だけを表す JSON に決定的に直列化 SHALL する。型の種類はキー `kind` で表す。
`object` のキーと `literal` の候補は並べ替えて書く。`ref` は列の元の型として、`lazy` は `kind` が `lazy` のものとして書く。

#### Scenario: キーの順序

- **WHEN** キーの順序だけが違う 2 つの `object` のスキーマを直列化する
- **THEN** 同じ結果になる

#### Scenario: ref の直列化

- **WHEN** 文字列の列の `ref` と `string()` を直列化する
- **THEN** 同じ結果になる
