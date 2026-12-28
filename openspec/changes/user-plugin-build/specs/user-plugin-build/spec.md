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

nomie は、手元のフォルダと、GitHub の公開リポジトリかその中のフォルダから、manifest と `src/` の下のファイルを集め SHALL る (`node_modules`・`.git`・`dist` は除く)。500 ファイルか 10 MB を超えたら断る。
GitHub の指定は `<owner>/<repo>[/<フォルダ>][@<ref>]` と `https://github.com/<owner>/<repo>[/tree/<ref>[/<フォルダ>]]`。フォルダを指定したら、そのフォルダをソースの根とし、パスはそのフォルダからの相対にし、上限はそのフォルダの中で数える。
ref が無ければ既定のブランチの、commit の sha を決めてから、その commit の中身を取る。URL の `/tree/` の後ろは、短い ref から順に ref として試し、当たった ref の残りをフォルダとする (ref は `/` を含みうるため)。
フォルダの名前に空白か `@` を含む指定と、`.`・`..`・空の区間を含む指定は断る。指定のフォルダがその commit に無ければ、フォルダの名前を出して断る。集めるときは、ソースの根のフォルダの木の sha (git の tree の sha) も返す。

#### Scenario: GitHub の既定のブランチ

- **WHEN** ref の無い指定で集める
- **THEN** 既定のブランチの commit の、manifest と `src/` の下のファイルだけを取り、その sha を返す

#### Scenario: リポジトリの中のフォルダ

- **WHEN** `<owner>/<repo>/plugins/x@<ref>` で集める
- **THEN** `plugins/x/` の下の manifest と `src/` の下だけを、`plugins/x/` からの相対のパスで取り、`plugins/x` の木の sha を返す。名前の始まりが同じ隣のフォルダ (`plugins/xy`) の中身は取らない

#### Scenario: ref が `/` を含む URL

- **WHEN** `https://github.com/<owner>/<repo>/tree/feature/a/plugins/x` で集め、ブランチ `feature/a` がある
- **THEN** `feature` を試して外れ、`feature/a` を ref、`plugins/x` をフォルダにする

### Requirement: プラグインの画面でソースから作る

プラグインの画面は、ソースのフォルダから作る操作と、GitHub のリポジトリかその中のフォルダから作る操作を持 SHALL つ。作った写しの取り込み元は、ソースのフォルダの名前か、
GitHub の指定 (`<owner>/<repo>[/<フォルダ>][@<ref>]` に揃えたもの) と commit の sha とフォルダの木の sha。画面は、GitHub の写しをフォルダの木の sha で見分けて出す。
取り込み直す操作は、ソースのフォルダならフォルダを選び直し、GitHub なら同じ指定から取り直して作る。GitHub から作り直すとき、フォルダの木の sha が写しの記録と同じなら、
中身を取らず、作らず、写しを変えずに、変わっていないことを出す (同じリポジトリのほかのフォルダだけを変えた commit で、写しを変えない)。前の版に戻すと、取り込み元もその版を取り込んだときのものに戻る (戻した版の木の sha と比べる)。ビルドの道具は初めて作るときにだけ読み込む。

#### Scenario: GitHub から作り直す

- **WHEN** GitHub から作った写しの「GitHub から作り直す」を押し、フォルダの木の sha が変わっている
- **THEN** 同じ指定から取り直して作り、一覧の版と、取り込み元の木の sha と commit が新しいものになる

#### Scenario: ほかのフォルダだけが変わった

- **WHEN** GitHub から作った写しの「GitHub から作り直す」を押し、commit は新しいが、フォルダの木の sha が記録と同じ
- **THEN** ビルドせず、写しの記録 (commit を含む) を変えずに、変わっていないことを出す
