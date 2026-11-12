# Spec Delta

## MODIFIED Requirements

### Requirement: 型の集合

プラグインの body のスキーマは `string` `integer` `real` `boolean` `literal` `nullable` `array` `object` `ref` `lazy` の組み合わせだけで書 SHALL く。
キーの省略、union、任意のキーを持つオブジェクト (map)、任意の JSON を表す型は持たない。値が無いことは `nullable` で表す。
コアの形式のスキーマだけは、これに加えてコア専用の型 `jsonObject` を使う (「コア専用の型」を参照)。

#### Scenario: 型の作り手

- **WHEN** スキーマを書く関数が引数で受け取る型の作り手を列挙する
- **THEN** `string` `integer` `real` `boolean` `literal` `nullable` `array` `object` `ref` `lazy` の 10 個だけがあり、`jsonObject` は無い

## ADDED Requirements

### Requirement: コア専用の型

`jsonObject()` は、JSON の値 (null、真偽値、有限の数、文字列と、それらだけからなる配列とオブジェクト) だけからなるオブジェクトを表 SHALL す。
検査は、値が配列でないオブジェクトで、入れ子の値がすべて JSON の値であることだけを確かめ、キーの名前と値の形は問わない。
直列化は `{"kind":"jsonObject"}` で、`lazy` の列挙は中に入らない。
プラグインの body のスキーマに含めると、プラグインの `define()` がエラーになる。

#### Scenario: jsonObject の検査

- **WHEN** `jsonObject()` で `{ a: [1, { b: null }] }`、`[1]`、`null`、`{ a: new Uint8Array(1) }` を検査する
- **THEN** 1 つ目だけを受け入れ、残りは拒否する

#### Scenario: プラグインの body での使用

- **WHEN** body のスキーマに `jsonObject()` を含むプラグインの `define()` を呼ぶ
- **THEN** エラーになる
