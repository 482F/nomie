## MODIFIED Requirements

### Requirement: プラグインの形

ユーザーのプラグインは、`nomie-plugin.json` と、そこが指す入口のファイルから成 SHALL る。
manifest は `name`・`version` (文字列)・`apiVersion` (1)・`core`・`ui`・`style` (どれもファイル名か null) と、省略できる `builtWith` を持ち、`core` と `ui` の少なくとも 1 つがファイル名である。
ファイル名は空でなく、`/`・`\`・`..` を含まない。`builtWith` は、共有のモジュールの名前から、写しをビルドしたときのその版の文字列への表である (名前と値が文字列でなければ形に合わない。版の書き方は照らし合わせで確かめる)。
形に合わない manifest は、取り込みと読み込みで失敗にする。
core の入口は名前付きの export `plugins` (プラグインの定義の配列) を、ui の入口は名前付きの export `uiPlugins` (UI プラグインの配列) を持つ。`plugins` の定義の名前の 1 つが manifest の `name` と等しい。

#### Scenario: apiVersion が違う

- **WHEN** `apiVersion` が 2 の manifest を読む
- **THEN** 失敗する

#### Scenario: 入口の名前に `..` を含む

- **WHEN** `core` が `../core.js` の manifest を読む
- **THEN** 失敗する

#### Scenario: manifest の名前の定義が無い

- **WHEN** `name` が bookmark で、core の `plugins` に bookmark の定義が無いプラグインを読み込む
- **THEN** 失敗する

#### Scenario: builtWith の知らない名前

- **WHEN** `builtWith` に `@nomie/ui-api` の版を持つ manifest を読む
- **THEN** 読める (その名前は照らさない)

## ADDED Requirements

### Requirement: 共有のモジュールの版の照らし合わせ

写しの入口が版を持つ共有のモジュール (`vue`・`vue-router`) を import するなら、manifest の `builtWith` にそのモジュールの版 B (`x.y.z`。後ろに pre-release と build の部分を付けてよい) があり、nomie のそのモジュールの版 N が B と合わ SHALL なければならない。
合うのは、B の 1 つ目の桁が 0 でなければ 1 つ目の桁が同じで N の 2 つ目の桁が B 以上、0 なら 2 つ目の桁まで同じのとき (3 つ目の桁と pre-release は比べない)。
合わない写しは、評価の前に、B と N (B が無ければ `builtWith` を書くこと、書き方に合わなければその値) を理由にして、取り込みで断り、読み込みで失敗にする。import しないモジュールは照らさない。

#### Scenario: 合う

- **WHEN** nomie の vue が 3.5.47 で、`builtWith` の vue が 3.5.13 の、vue を import する ui を読み込む
- **THEN** 読み込める

#### Scenario: patch だけ新しい Vue でビルドした

- **WHEN** nomie の vue が 3.5.47 で、`builtWith` の vue が 3.5.48 の、vue を import する ui を取り込む
- **THEN** 取り込める

#### Scenario: 新しい Vue でビルドした

- **WHEN** nomie の vue が 3.5.47 で、`builtWith` の vue が 3.6.0 の、vue を import する ui を取り込む
- **THEN** 取り込まず、3.6.0 と 3.5.47 を出して断る

#### Scenario: 大きい版が違う

- **WHEN** nomie の vue が 4.0.0 で、`builtWith` の vue が 3.5.47 の、vue を import する ui を読み込む
- **THEN** 評価せずに失敗する

#### Scenario: builtWith が無い

- **WHEN** `builtWith` の無い manifest で、vue を import する ui を読み込む
- **THEN** 評価せずに失敗し、理由は `builtWith` に vue の版を書くこと

#### Scenario: import しないモジュール

- **WHEN** `builtWith` の無い manifest で、vue を import しない core だけの写しを取り込む
- **THEN** 取り込める

### Requirement: Vue を抱えた ui を断る

ui の入口のテキストが Vue の実体を含む (Vue の内部の名前 `__v_isRef` を含む) なら、評価せずに、取り込みで断り、読み込みで失敗に SHALL する。理由は `vue` を external にすること。

#### Scenario: Vue ごとビルドした ui

- **WHEN** Vue を external にせずにビルドした ui の写しを取り込む
- **THEN** 取り込まず、`vue` を external にすることを理由に断る
