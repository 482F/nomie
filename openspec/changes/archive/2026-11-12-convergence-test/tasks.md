# Tasks

## 1. fixture と決定的な生成

- [x] 1.1 `test/src/helper/convergence.ts` に、fixture の定義 (`defineFixture(pluginDefs, run)`)、端末 (design の 2。固定の actorId、`setUser`、公開面)、`sync()`、
      決定的な生成 (design の 3。`crypto.randomUUID`・`crypto.getRandomValues`・`Math.random` の差し替え、偽の時計と operator ごとの 1 ms、`finally` で戻す) を作り、
      fixture を実行して確かめる operation の集合を返す関数を書く。
      `test/src/helper/convergence.spec.ts` に specs/convergence-test の「並行な操作」「user の切り替え」「2 回の実行」「fixture の外」のテストを足し、
      `pnpm exec vitest run src/helper/convergence.spec.ts` (`test` で実行) で通ることを確かめる
- [x] 1.2 検査の入口 `checkConvergence(name, fixture, options)` と違反の型・`describeViolation` を作り、fixture を 2 回実行して違えば `nondeterministic` を返す。
      fixture の定義に主役のプラグインが無ければ例外にする。
      helper の spec に「差し替えない乱数を使う」(operation の関数で node の `crypto.randomBytes` を使うプラグインを spec の中に定義) のテストを足して通す

## 2. 届ける順と比べ方

- [x] 2.1 design の 4 の順 (`replay`、`reverse`、`random(seed=S)#i` を既定 8 通り、`a`、`b`) で新しい端末に受信させ、design の 5 の状態と dump を `replay` と比べて
      `unapplied`・`statusMismatch`・`tableMismatch` を返す (`retryUnapplied` は呼ばない。broken のエラーは `broken` の event から取る)。
      seed と回数を `CONVERGENCE_SEED` / `CONVERGENCE_ROUNDS` で変えられるようにする。
      helper の spec に「参照先の未着に普通の例外を投げる」(`unapplied` で broken、エラー付き)、「consume で乱数を使う」(`tableMismatch`)、「同じ seed」、「seed を変える」(順の名前に seed と番号) のテストを足して通す
- [x] 2.2 design の 6 のプラグインごとの replay (`replay:<プラグイン>`) を足す。
      helper の spec に「consume で他のプラグインのテーブルを読む」(tag に依存し `tags` を生の SQL で読むプラグイン。`replay:<プラグイン>` だけで waiting の `unapplied`) のテストを足して通す
- [x] 2.3 `test/src/helper/plugin.ts` の item の core に、名前から item の ID を引く関数を足す。helper の spec に item と label の fixture を書き、
      「テスト用のプラグイン」(固定ファイルなしで違反が無い) のテストを足して通す。`test/src/client-core/plugin-runtime.spec.ts` など item を使う既存のテストも通ることを確かめる

## 3. 収束の固定ファイル

- [x] 3.1 design の 7 の固定ファイル (`format` の版とテーブル定義のハッシュ、主役のプラグインの operation と状態、`rows`) の作成・読み込み・比較・書き込み (prettier で整形) を作り、
      規則の表のとおりに `missingSnapshot`・`changedConsume`・`outdatedSnapshot` を返し、`options.snapshot.update` のときだけ書く (収束の違反があるときと `changedConsume` のときは書かない)。
      固定ファイルのディレクトリの名前をビルトインの一覧と比べて `unknownSnapshot` を返す関数を足す。
      helper の spec に、版・consume の書く値・テーブルの列を引数で変えられる小さなプラグインと一時ディレクトリで、
      「版もテーブルも変えずに consume を変える」(更新でも書かない)、「版を上げて consume を変える」、「fixture を変える」、「テーブルに列を足す」、「固定ファイルの無いプラグイン」、「一覧から消えたプラグイン」のテストを足して通す

## 4. ビルトインのプラグイン

- [x] 4.1 `test/src/client-core/plugin/builtin/fixture/tag.ts` に design の 9 の tag の fixture を書き、`fixture/index.ts` に `builtinFixtures` (`satisfies` で `builtinPluginDefs` の名前ごと) を置く。
      `test/src/client-core/plugin/builtin/convergence.spec.ts` に、一覧の名前ごとの検査 (`UPDATE_FORMAT=1` で更新)、fixture が一覧の名前ごとにあること、`unknownSnapshot` が無いことのテストを書く。
      `UPDATE_FORMAT=1 pnpm run test` で `client-core/src/plugin/builtin/tag/convergence.json` を作り、更新なしの `pnpm run test` で通ることを確かめる。
      specs の「tag の固定ファイル」(tag の 3 つの type の operation と、`tags`・`tag_records`・元が tag の `searchable_records` の行) のテストを足して通す。
      `builtinFixtures` から `tag` を一時的に外すと `pnpm run type-check` が失敗することを確かめる (戻す)
- [x] 4.2 `test/src/client-core/plugin/builtin/tag.spec.ts` の「同じ組の付け外しは、届く順によらず同じ tagRecords に収束する」を消し、使わなくなった import を消す。
      `pnpm exec vitest run src/client-core/plugin/builtin/tag.spec.ts` で残りが通ることを確かめる

## 5. 文書

- [x] 5.1 `document/backlog.md` の [2] の 5 を済みにし (作ったものの要約と change 名 `convergence-test`)、[2] が全部済んだことが分かる形にする。
      `document/architecture.md` の「収束のテスト」の状態を実装済みに (helper、fixture、固定ファイルの場所と規則)、「テーブルは作り直す」の前提の確かめ方、
      「consume の失敗の扱い」の waiting の誤用の見つけ方、「プラグインは信頼するコードとし、規約は仕組みで守る」と「プラグインの 3 つの面」の持ち出しの検出を、今の形に合わせる。
      CLAUDE.md の test の説明に、収束のテストの helper・fixture の置き場所・固定ファイルと更新用の実行を足す。
      `grep -rn '収束のテスト' document CLAUDE.md` で、未実装のままの記述が残っていないことを確かめる

## 6. 仕上げ

- [x] 6.1 nomie で `pnpm run check` が通ることを確かめ (type-check は `pnpm exec tsc --build --force` でも確かめる)、変更したファイルを `pnpm exec prettier --check` で確かめる。
      `CONVERGENCE_SEED` を別の値にして `pnpm exec vitest run src/client-core/plugin/builtin/convergence.spec.ts` (`test` で実行) を何度か実行し、違反が出ないことを確かめる

## Workflow follow-up

- ユーザーの確認のあとで `openspec-archive-change` で specs に反映し (新しくできた spec は `prettier --write`)、コミットする。
  nomie.dev のサブモジュールの参照を更新する
