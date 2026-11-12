# Design

## Context

- 動機は proposal.md の Why。要件は specs/plugin の差分
- 今の `definePlugin({ dependencies, definer })` は、プラグインごとに injectable を作り、`pluginManager.registerPlugin` で scope に登録してから
  `getPlugins` で解決する。`definer` は依存先の完全な `Plugin` (consume を含む) とリポジトリのインスタンスを受け取り、
  consumer・operation・core・query がそれを closure で共有する
- リポジトリは `RepositoryDef` (injectable + sql の initter)。`sqlStoreI` 全体を受け取り、`createInternal` の中で `table.init()` を呼ぶ。
  テスト用の item プラグインは生 SQL (`CREATE TABLE` / `INSERT`) で書いている
- sqlStore (`@my/util/sql-store`) は 1 つの接続で、ログの書き手 (`writer.transaction`) のトランザクションの中で consumer がそのまま書く。
  consume は `operationLog.exclusive` で直列化されている
- tsutil と pinipi は変えない (proposal の Impact)

## Goals / Non-Goals

**Goals:**

- 定義を素のデータにし、読み込み (依存の解決、テーブルの作成、各部分の関数の呼び出し) を pluginManager に集める
- 各部分が受け取るものを、型と実行時の両方で、specs の「各部分が受け取るもの」に限る
- 書く手段を、自分の `.table` への、consume の間の `saveAll` / `delete` に限る

**Non-Goals:**

- 派生データの書き口、`defineIndex`、searchable と tag の振る舞いの変更 (change 2)。tag は今のまま searchable の operation を出す
- allow、consume の結果の 4 分類、`applied` の event (change 3)。runtime 面に allow の場所は作らない
- ワークスペースを開くハンドル ([4])。公開面は今の `pluginRuntime.expose` で渡す
- SQLite の authorizer、テーブル名の接頭辞 (proposal の未決事項の決め方)
- operation の形式・ログ・同期の変更。body のスキーマとテーブル定義は変わらないので、`format.json` もログも変わらない。
  冪等性、順序 (Lamport と tie-break)、競合の解決、未導入プラグインの扱いは今のまま (consume を呼ぶ runtime の経路を変えない)

## Decisions

### 1. 定義の形

```ts
export const tagPluginDef = definePlugin()
  .name('tag')
  .dependencies({ searchable: searchablePluginDef })
  .table(table)
  .repository({
    read: ({ store }) => ({
      fetchTagByName: (name: string) =>
        store.table(table.tags).select`WHERE name = ${name}`.then((r) => r[0]),
    }),
    write: ({ store, read }) => ({
      saveTags: (tags: Tag[]) => store.table(table.tags).saveAll(tags),
    }),
  })
  .schema(({ string, ref }) => ({ saveTag: { version: 1, body: { ... } } }))
  .consumer(({ repo }) => ({
    async saveTag(_meta, { tagId, name, color }) { await repo.saveTags([...]) },
  }))
  .operation(({ repo, plugins }) => ({
    async saveTag(name: string, color: string) {
      return [{ tagId, name, color }, ...(await plugins.searchable.operation.saveRecord(...))]
    },
  }))
  .core(({ repo, plugins }) => ({ getTagByName: (name: string) => repo.fetchTagByName(name) }))
  .query(({ repo }) => ({ ... }))
  .define()
```

- builder の入口は `definePlugin()`。`createDefiner` と `definePlugin({ dependencies, definer })` は無くす
  - 比べた案: `createDefiner()` の名前を残す。定義を返す関数が 1 つになるので、文書で使っている `definePlugin` の名前に寄せる
- 書く順: `name` / `dependencies` / `table` → `repository` → `schema` → `consumer` / `operation` / `core` / `query`。
  後の部分の引数の型は前に書いたものから導く (「補完が効き、同じ内容を 2 度書かない」)。
  `repository` の書く側の store の型は `table` から導くので、`table` の前に書くと何も書けない型になる。
  `consumer` / `operation` は今と同じく `schema` の後でしか書けない
- `define()` は検査 (schema の正規化、type の過不足、必須の要素) をすべて済ませた素のデータを返す。
  データは name、dependencies (依存先の定義)、table、正規化した schema、repository と各部分の関数を持つ。
  エラーは読み込み時ではなく `define()` の時点 (モジュールの評価時) に出る
- 各部分の関数と repository の関数は同期で返す。テーブルの作成は pluginManager が行うので、非同期の初期化の要る場所が無くなる
  - 比べた案: Promisable を許す。要る例が無く、読み込みの順と失敗の扱いが増えるので、要るようになってから足す
- 理由: 定義が injectable でなくなるので、別のパッケージで定義したときに injectable の内部の Symbol がずれる問題が定義の側からは消える
  (`pluginManagerI` 自体が二重になる可能性は残る。tasks で動かして確かめる)

### 2. 読み込み (pluginManager)

- `pluginManagerI` は `sqlStoreI` に依存する (init の順は今と同じく sqlStore が先)。`registerPlugin` と `getRepositories` は無くす
- `getPlugins(defs)` は、定義をキーにした Map で読み込み中・読み込み済みの Promise を持ち、依存先から深さ優先で読み込む。
  同じ定義はいつも同じインスタンスになる。読み込み中の定義に戻ってきたら (循環) エラーにする
- 1 つの定義の読み込み:
  1. 依存先を読み込み、依存先面だけを取り出したオブジェクトを作る (完全な形を渡さない)
  2. `table` の各定義のテーブルを作る (`CREATE TABLE IF NOT EXISTS`。今の `store.table(def).init()`)
  3. 読む側・書く側の store を作り、`read`、`write` の順に呼ぶ。consumer に渡す `repo` は両者を合わせたもので、キーが重なればエラー
  4. consumer・operation・core・query の関数を呼び、runtime 面と依存先面を合わせた「読み込んだプラグイン」を作る
- 名前の重なりの検査は今と同じ (1 回の `getPlugins` で 1 つでも重なれば、名前の表に何も加えない)。
  検査は読み込みの後で行うので、重なったときも、テーブルは作られる (今もリポジトリの init は走る)
- 「読み込んだプラグイン」は、name、schema、consume、query、operation、core、table を平らに持つ (client-core の内部の型)。
  面は、ここから取り出したオブジェクトとして渡す
  - 依存先面: `{ operation, core, table }`
  - 公開面 (`expose`): `{ operator, core, table }`。operator は operation の結果を runtime の `operate` に渡す
  - runtime 面: `getPluginByName` が返すもの。runtime は name / schema / consume を使う
  - 比べた案: `getPlugins` が `{ runtime, dependency }` を返す。テストが operation を作るたびに 1 段深くなるだけで、守るものが増えないので平らにする
    (アプリには `expose` の結果しか渡らず、pluginManager は client-core の外に出さない)

### 3. 読む側と書く側の store

client-core に、sqlStore を包む 2 つの store を作る (tsutil は変えない)。

- 読む側: `table(def)` は `{ select }` だけを返す。どのテーブル定義も受け付ける (依存先のテーブルを読むため)。
  `sql` は `{ fetch }` だけを返し、`fetch` の前に文を検査する
  - 検査: 先頭の空白とコメントを除いた最初の語が `SELECT`、または `WITH` で、文に `INSERT` `UPDATE` `DELETE` `REPLACE` の語 (単語の境界で) を含まないこと。
    値は template の placeholder で渡るので、文字列の値に紛れた語では誤検出しない
  - 理由: `INSERT ... RETURNING` や `WITH ... DELETE` を `fetch` で書けてしまう穴を、開発中の誤りとして捕まえる。
    プラグインは信頼するコードなので、迂回 (`PRAGMA` を含む巧妙な文など) まで防ぐことは目指さない
  - 比べた案: 検査しない (型では防げない) / SQLite の authorizer (Non-Goals) / `EXPLAIN` で文の種類を確かめる (node-sqlite と sqlite-wasm で差があり、往復が増える)
- 書く側: `table(def)` は `{ saveAll, delete }` だけを返す
  - 型: 引数を、そのプラグインの `table` の値の和に限る
  - 実行時: `table` の値と同じオブジェクトでなければエラー。名前ではなく同一性で比べる (同じ名前の別の定義を通さない)
  - 有効な期間: 読み込んだプラグインごとに「consume 中」の印を持ち、runtime 面の `consume` が consumer を呼ぶ間だけ立てる (finally で下ろす)。
    印が立っていなければ `saveAll` / `delete` はエラー。consume は `operationLog.exclusive` で直列化されているので、印は 1 つのプラグインに 1 本でよい
  - 生 SQL (`sql` / `execute`) は持たない。LWW のような比較は、読む側で読んでから `saveAll` する
  - 比べた案: 書く関数を consume ごとに作り直して渡す。consumer の関数を operation ごとに呼び直すことになり、定義の形 (関数を返す関数) と合わないので、印で守る

### 4. runtime と公開面

- runtime の `consume` / `withVersion` は、`getPluginByName` が返す読み込んだプラグインの name / schema / consume を使い、経路は変えない
- `expose(plugins)` は、`getPlugins` の結果から `{ operator, core, table }` だけを作って返す。型 `ExposedPlugins` も、読み込んだプラグインの型から導く
- テストの `consume` ヘルパー (runtime を通さず consume を直接呼ぶ) は、読み込んだプラグインの `consume` を呼ぶ。
  書く側の印は `consume` 自体が立てるので、ヘルパーからも書ける

### 5. ビルトインとテスト用のプラグイン

- tag / searchable の `repository/` ディレクトリ (injectable の interface と sql の initter) を、定義の中の `repository` に移して消す。
  振る舞い (tag が searchable の operation を出すこと、`Date.now()` を body に入れること) は change 2 まで変えない
- テスト用の item プラグインは、生 SQL を `.table` (`createTableDef`。note の `itemId` は `references` で item を参照) と書く側の store に書き直す。
  FK の違反で note の consume が失敗する振る舞いは保つ (plugin-runtime の再試行のテストが使う)
- format-lock の検査は、定義のデータ (schema と table) から直接読めるので、プラグインを読み込まずに済む

### 6. 補完のテスト

`definer.completion.spec.ts` に、specs の「定義と公開面の補完」で足した場所を加え、既存の場所 (`.consumer({ `) を新しい形 (`.consumer(() => ({ `) に直す。
判定は今と同じく「期待する候補が含まれる」。読む側の `repo.` と依存先面の `plugins.searchable.` は、出てはいけない候補 (`write` の関数、`consume`) が無いことも確かめる。

## Risks / Trade-offs

- [書く関数の持ち出し] consumer が書く関数をわざと持ち出し、別の consume の間に呼ぶと書けてしまう (印は consume 中のプラグインごとなので、自分の consume の間に限られるが、時間的に重なれば通る)
  → 「わざと持ち出すことは防げない」は architecture の前提。収束のテスト (change 5) で見つかる
- [読む側の検査の誤検出] `WITH` の文に `update` という名前の列などがあると、読み取りでもエラーになる
  → 単語の境界で判定する (`updated_at` は通る)。困る例が出たら検査を緩めるか、列名を変える
- [読む側からの依存先でないテーブルの読み取り] 読む側の `select` はどのテーブル定義も受け付けるので、依存先でないプラグインのテーブルも読める
  → 「変更の通知」の漏れの検出 ([3]) で扱う。この change では防がない
- [破壊的な API の変更] 定義の形、`getPlugins` の結果、`registerPlugin` の削除で、プラグインを使うすべてのテストと client-web が変わる
  → 外部の利用者はいない。1 つの change でまとめて書き換え、`pnpm run check` を通す
- [`pluginManagerI` の二重化] 別のパッケージ (別のバンドル) から client-core を import すると、`pluginManagerI` の injectable が 2 つになるかもしれない
  → 定義は素のデータなので、定義の側は影響を受けない。tasks で、client-core の外で定義したプラグインを client-web のビルドで読み込んで確かめ、
  問題が残れば backlog に書く

## Migration Plan

- データの移行は無い (テーブル定義、body のスキーマ、ログは変わらない)。client-web はメモリ上の DB なので、作り直しも要らない
- ロールバックは、この change のコミットを戻すだけ
