# Proposal

## Why

今のプラグインは、依存元のプラグインに完全な形 (consume を含む) が渡り、consumer・operation・core・query が同じ plugins と repositories を closure で共有している。
そのため「consume で他のプラグインを呼ばない」「書けるのは consume だけ」を型でも実行時にも守れない。
リポジトリは export された injectable で、どのプラグインも依存に並べられ、sqlStore 全体を受け取るので他のプラグインのテーブルも書ける。
派生データの書き口 (change 2)、consume の結果の 4 分類と allow (change 3) は、この面の分け方の上に作るので、先に面を分ける。

backlog の [2]「プラグインの面と派生データの書き口」のうち、最初の change にあたる。
[2] は次の 5 つの change に分けて、この順に作る (2026-11-10 の explore でユーザーと決めた)。

1. プラグインの面 (この change)
2. 派生データの書き口: `defineIndex`、searchable を operation なしに、tag の修正、持ち主をまたぐ FK の禁止
3. consume の結果: 4 分類と再試行、allow と `can.<type>`、`applied` の event
4. tag の付け外し
5. 収束のテスト

この change の後も、tag は依存先面の operation で searchable の operation を出せるので、change 2 まで今の振る舞いのまま動く。

## What Changes

- **BREAKING** プラグインの定義を素のデータにする。`definePlugin({ dependencies, definer })` を builder (`definePlugin().name(...)...define()`) に置き換え、
  `define()` は DI の injectable ではなく、依存先の定義を持つデータを返す。`createDefiner` は無くなる
- **BREAKING** 各部分 (consumer / operation / core / query) を、受け取るものを引数にとる関数にする
  (`.consumer(({ repo }) => ({ ... }))`)。受け取るもの:
  - consumer: 自分のリポジトリ (読み書き)
  - operation: 自分のリポジトリ (読み取り) + 依存先面
  - core: 自分のリポジトリ (読み取り) + 依存先面
  - query: 自分のリポジトリ (読み取り)
- **BREAKING** リポジトリをプラグインの定義の中に置き (`.repository({ read, write })`)、`RepositoryDef` と、リポジトリの injectable を無くす。
  他のプラグインからリポジトリを要求できなくなる
- 読む側の store は select と生 SQL の fetch だけを持ち、書くメソッドを持たない。生 SQL の fetch は読み取りの文であることを軽く検査する
- 書く側の store は、そのプラグインの `.table` に宣言した定義だけを受け付け (定義オブジェクトの同一性で検査)、consume の間だけ有効にする。
  生 SQL の `execute` は持たない
- `.table` に宣言したテーブルは pluginManager が作る (リポジトリが `init` を呼ばない)
- **BREAKING** プラグインを 3 つの面に分ける
  - runtime 面: name、type ごとの版とスキーマ、consume、query
  - 依存先面: operation (Operation[] を返すだけ)、core、table
  - 公開面 (`pluginRuntime.expose`): operator (記録して consume する)、core、table
- **BREAKING** pluginManager の `registerPlugin` / `getRepositories` を無くし、`getPlugins(defs)` が依存先を定義からたどって読み込む。
  `getPlugins` の結果は、プラグインごとの runtime 面と依存先面になる
- 補完のテストに、面を分けた後の場所を足す
- 他のパッケージで定義したプラグインを読み込めることを動かして確かめる

### backlog [2] の未決事項の決め方

- operation を持たない searchable や全文検索を「プラグインの一種」とするか「索引の提供者」とするか:
  「索引の提供者」という別の種類 (`defineIndex`) にし、`openspec/specs/plugin` の「operation は必須」は変えない。作るのは change 2
- 書けるのは consume だけであることの実行時の検査: 足す。リポジトリを read と write に分け、渡す store の作りで守る (この change)。
  書く手段が直列化された consume の中にしか無くなり、並行した書き込みが consume のトランザクションに紛れ込む穴が塞がる
- SQLite の authorizer とテーブル名の接頭辞: [2] ではやらない。後から足せる ([3] の「変更の通知」の漏れの検出のときに再検討する)
- 他のパッケージから import したとき injectable の Symbol が異なって動かないかもしれない件: 定義を素のデータにし、この change の実装時に動かして確かめる

## Capabilities

### New Capabilities

なし

### Modified Capabilities

- `plugin`: 定義の構成 (リポジトリと依存先を定義の中に持つ、各部分が引数をとる関数)、読む側と書く側の store、3 つの面、登録と取得、補完の場所
- `builtin-tag`: タグの作成を、依存先面の `operation.saveTag` と公開面の `operator.saveTag` に分けて書く (振る舞いは変えない)
- `builtin-searchable`: 検索対象の登録を、依存先面の `operation.saveRecord` として書く (振る舞いは変えない)

## Impact

- `client-core/src/plugin/definer/index.ts`、`plugin/type.ts`、`plugin-manager.ts`、`plugin-runtime.ts`
- `client-core/src/plugin/builtin/tag/`、`builtin/searchable/` (リポジトリの injectable を定義の中に移す)
- `client-web/src/usable.ts` (`registerPlugin` を呼ばない)
- `test/src/helper/client-core.ts`、`helper/c2c.ts`、`helper/plugin.ts` (テスト用のプラグインを `.table` と書く側の store で書き直す)、
  `helper/format-lock.ts`、プラグインを使う spec 全般
- tsutil (`@my/util/sql-store`) と pinipi は変えない。読む側・書く側の store は client-core で sqlStore を包んで作る
- 形式の固定ファイル (`format.json`) は変わらない (テーブル定義と body のスキーマは同じ)
