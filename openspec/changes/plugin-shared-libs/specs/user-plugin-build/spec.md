## MODIFIED Requirements

### Requirement: ソースから写しをビルドする

nomie は、ソース (リポジトリの根からのパス → 中身) から、ユーザーのプラグインの写しのファイル (manifest と、manifest の core・ui・style のファイル) をビルド SHALL する。
manifest は `public/nomie-plugin.json` か、無ければ根の `nomie-plugin.json`。core の入口は `src/core.ts` (か `.js`)、ui の入口は `src/ui.ts` (か `.js`)。
Vue の SFC を nomie の vue と同じ版のコンパイラでコンパイルし、SFC の style と CSS の import を manifest の `style` のファイルに集める。写しの manifest の `builtWith` は、ソースの値でなく nomie の `vue`・`vue-router` の版にする。
ビルドしたファイルは、1 段目の取り込み (照らし合わせ・形式の比べ・置き場所) を通して入れる。

#### Scenario: SFC を持つソースから作る

- **WHEN** scoped の style の SFC を使う ui と、core を持つソースをビルドする
- **THEN** core は本体の共有のモジュールで読めて照らし合わせを通り、ui は UI プラグインを持ち、style のファイルに SFC の id の属性の付いた規則が入る

#### Scenario: ソースの builtWith

- **WHEN** manifest の `builtWith` の vue が 9.0.0 のソースをビルドする
- **THEN** 写しの manifest の `builtWith` の vue は nomie の vue の版になる

### Requirement: ビルドの import の解決

ビルドは、相対のパスと nomie の共有のモジュール (`@nomie/plugin-api`・`@nomie/ui-api`・`vue`・`vue-router`) と `@mdi/js` だけを解決し、共有のモジュールは写しに入れ SHALL ない。
`@mdi/js` は nomie が持つ `@mdi/js` で解決し、写しには import した名前のアイコンだけを入れる。`@mdi/js` の中身は、初めてそれを解決するビルドのときにだけ読み込む。
写しに入った `@mdi/js` のバイト数が 64 KB を超えるビルドは、アイコンを名前付きで import することを理由に断る。
ほかの指定子 (`@mdi/js/mdi.js` などの subpath を含む)、根の外、ソースに無いファイル、文法の誤りは、理由を付けて断る。

#### Scenario: npm のパッケージ

- **WHEN** core が `lodash` を import するソースをビルドする
- **THEN** 相対のパスと共有のモジュールと `@mdi/js` だけを解決することを理由に断る

#### Scenario: アイコンを名前付きで import する

- **WHEN** ui が `@mdi/js` から 2 つのアイコンを名前付きで import するソースをビルドする
- **THEN** ui の写しは `@mdi/js` を import せず、その 2 つの path を持ち、ほかのアイコンを持たない

#### Scenario: アイコンをすべて import する

- **WHEN** ui が `import * as icons from '@mdi/js'` で名前から引くソースをビルドする
- **THEN** 名前付きで import することを理由に断る

#### Scenario: アイコンを使わない

- **WHEN** `@mdi/js` を import しないソースをビルドする
- **THEN** `@mdi/js` の中身を読み込まない
