# Tasks

## 1. 読む側と書く側の store

- [x] 1.1 client-core に、sqlStore を包む読む側の store (`table(def).select`、検査付きの `sql().fetch`) を作る。
      `test/src/client-core/plugin/` に spec を置き、`SELECT` / `WITH ... SELECT` が通ること、`INSERT ... RETURNING` と `WITH ... DELETE` がエラーでテーブルが変わらないこと、
      `updated_at` の列名で誤検出しないこと、書くメソッドが型に無いこと (`// @ts-expect-error`) を確かめる (`pnpm run test` が通る)
- [x] 1.2 書く側の store (`table(def)` が `{ saveAll, delete }` だけを返し、宣言したテーブル定義の同一性と「consume 中」の印を検査する) を作る。
      同じ spec で、宣言に無い定義 (同じ名前の別の定義を含む) がエラーになること、印の無いときの書き込みがエラーでテーブルが変わらないこと、
      `table` の引数の型が宣言したテーブルに限られること (`// @ts-expect-error`) を確かめる (`pnpm run test` が通る)

## 2. 定義・読み込み・面 (破壊的な変更をまとめて行う)

この群の途中では type-check が通らない。2.7 で全体を通す。

- [x] 2.1 `client-core/src/plugin/definer/index.ts` を builder `definePlugin()` に書き換える (`dependencies` / `table` / `repository` と、引数をとる関数としての各部分。
      `define()` は検査済みの素のデータを返す)。`createDefiner`、`definePlugin({ dependencies, definer })`、`RepositoryDef` を消す。
      完了の確認は 2.7 の `definer.spec.ts`
- [x] 2.2 `client-core/src/plugin/type.ts` に、読み込んだプラグイン・依存先面・公開面の型を置き、`Plugin` を置き換える。完了の確認は 2.7 の type-check
- [x] 2.3 `client-core/src/plugin-manager.ts` を、`sqlStoreI` に依存し、`getPlugins(defs)` が依存先をたどって読み込む形 (テーブルの作成、
      store と repository の用意、`repo` のキーの重なりの検査、各部分の関数の呼び出し、名前の重なりの検査) にする。`registerPlugin` と `getRepositories` を消す。
      完了の確認は 2.7 の `plugin-manager.spec.ts`
- [x] 2.4 `client-core/src/plugin-runtime.ts` の `expose` を、読み込んだプラグインから公開面 `{ operator, core, table }` だけを作る形にする。
      完了の確認は 2.7 の `plugin-runtime.spec.ts`
- [x] 2.5 tag と searchable を新しい定義の形に書き換え、`repository/` ディレクトリを消す (振る舞いは変えない。tag は今のまま searchable の operation を出す)。
      `pnpm run test` の format-lock の検査が固定ファイルを変えずに通ることで、テーブル定義と body のスキーマが変わっていないことを確かめる
- [x] 2.6 テストの helper (`helper/client-core.ts`、`helper/c2c.ts`、`helper/format-lock.ts`) と client-web (`client-web/src/usable.ts`、`App.vue`) を新しい API に合わせ、
      テスト用のプラグイン (`helper/plugin.ts`) を `.table` と書く側の store で書き直す (note の FK の違反で consume が失敗する振る舞いは保つ)。
      完了の確認は 2.7 の `plugin-runtime.spec.ts` の再試行のテスト
- [x] 2.7 既存の spec (`definer.spec.ts`、`plugin-manager.spec.ts`、`plugin-runtime.spec.ts`、`operation-log.spec.ts`、`operation-sync.spec.ts`、`builtin/tag.spec.ts` ほか) を新しい API に合わせ、
      specs の差分のシナリオのテストを足す: 定義の時点のエラー、受け取るものの型、依存先の operation を混ぜる、依存先の読み込み、公開面に consume が無い、
      consumer は他のプラグインを受け取らない、読む側だけを受け取る、依存先のテーブルを読む、他のプラグインのテーブル、consume の外での書き込み、
      consume の中での書き込み、読み込み直後の読み取り。`pnpm run check` が通る
- [x] 2.8 `openspec/specs` の差分にあわせて、`CLAUDE.md` の構成 (`plugin/definer/`、`plugin-manager.ts`、テスト用のプラグインの説明) を更新する。
      記述が実際のファイルと合うことを `command ls client-core/src/plugin/builtin/tag` などで確かめる

## 3. 補完のテスト

- [x] 3.1 `test/src/client-core/plugin/definer.completion.spec.ts` の既存の場所を新しい形に直し、specs の「定義と公開面の補完」で足した場所
      (各部分が受け取るもの、読む側のリポジトリ、依存先面、リポジトリの store) を加える。出てはいけない候補 (`write` の関数、`consume`) が無いことも確かめる。
      `pnpm run test` が通る

## 4. 他のパッケージで定義したプラグイン

- [x] 4.1 client-core の外 (client-web) で定義したテスト用のプラグインを読み込み、operator と core が動くことを確かめる。
      `pnpm --filter @nomie/client-web run build` が通り、`pnpm --filter @nomie/client-web run dev` の画面で operator を呼んで core で読めることを確かめる。
      問題 (`pluginManagerI` の二重化など) が残れば、再現の手順を `document/backlog.md` に書く。確かめたら、テスト用のプラグインは消す

## 5. 文書

- [x] 5.1 `document/backlog.md` の [2] を、5 つの change (プラグインの面 / 派生データの書き口 / consume の結果 / tag の付け外し / 収束のテスト) と、
      explore で決めた未決事項の結論に書き直し、この change で済んだもの (面、各部分の関数、リポジトリ、読み書きを分けたリポジトリ、補完のテストの場所、
      書けるのは consume だけの実行時の検査、他のパッケージからの import の確認) を消す。差分を読み、[2] の未決事項がすべて結論か残りの change に移っていることを確かめる
- [x] 5.2 `document/architecture.md` の「プラグインは信頼するコードとし、規約は仕組みで守る」「プラグインの 3 つの面」「補完が効き、同じ内容を 2 度書かない」の
      「状態」と、書けるのは consume だけの検査の記述 (読み書きを分けたリポジトリと store の作りで守る) を更新する。
      `grep -n '\[2\]' document/architecture.md` で、残った [2] の参照が change 2〜5 の範囲のものだけであることを確かめる

## Workflow follow-up

- ユーザーの確認後、`openspec-archive-change` で specs に反映し、コミットする
- 次は change 2 (派生データの書き口) を `openspec-propose` で起票する
