## ADDED Requirements

### Requirement: ソースから写しをビルドする

nomie は、ソース (リポジトリの根からのパス → 中身) から、ユーザーのプラグインの写しのファイル (manifest と、manifest の core・ui・style のファイル) をビルド SHALL する。
manifest は `public/nomie-plugin.json` か、無ければ根の `nomie-plugin.json`。core の入口は `src/core.ts` (か `.js`)、ui の入口は `src/ui.ts` (か `.js`)。
Vue の SFC をコンパイルし、SFC の style と CSS の import を manifest の `style` のファイルに集める。ビルドしたファイルは、1 段目の取り込み (照らし合わせ・形式の比べ・置き場所) を通して入れる。

#### Scenario: SFC を持つソースから作る

- **WHEN** scoped の style の SFC を使う ui と、core を持つソースをビルドする
- **THEN** core は本体の共有のモジュールで読めて照らし合わせを通り、ui は UI プラグインを持ち、style のファイルに SFC の id の属性の付いた規則が入る

### Requirement: ビルドの import の解決

ビルドは、相対のパスと nomie の共有のモジュール (`@nomie/plugin-api`・`@nomie/ui-api`・`vue`・`vue-router`) だけを解決し、共有のモジュールは写しに入れ SHALL ない。
ほかの指定子、根の外、ソースに無いファイル、文法の誤りは、理由を付けて断る。

#### Scenario: npm のパッケージ

- **WHEN** core が `lodash` を import するソースをビルドする
- **THEN** 相対のパスと共有のモジュールだけを解決することを理由に断る

### Requirement: ソースを集める

nomie は、手元のフォルダと GitHub の公開リポジトリから、manifest と `src/` の下のファイルを集め SHALL る (`node_modules`・`.git`・`dist` は除く)。500 ファイルか 10 MB を超えたら断る。
GitHub の指定は `<owner>/<repo>`・`<owner>/<repo>@<ref>`・`https://github.com/<owner>/<repo>[/tree/<ref>]`。ref が無ければ既定のブランチの、commit の sha を決めてから、その commit の中身を取る。

#### Scenario: GitHub の既定のブランチ

- **WHEN** ref の無い指定で集める
- **THEN** 既定のブランチの commit の、manifest と `src/` の下のファイルだけを取り、その sha を返す

### Requirement: プラグインの画面でソースから作る

プラグインの画面は、ソースのフォルダから作る操作と、GitHub のリポジトリから作る操作を持 SHALL つ。作った写しの取り込み元は、ソースのフォルダの名前か、GitHub の指定と commit の sha。
取り込み直す操作は、ソースのフォルダならフォルダを選び直し、GitHub なら同じ指定から取り直して作る。ビルドの道具は初めて作るときにだけ読み込む。

#### Scenario: GitHub から作り直す

- **WHEN** GitHub から作った写しの「GitHub から作り直す」を押す
- **THEN** 同じ指定から取り直して作り、一覧の版が新しいものになる
