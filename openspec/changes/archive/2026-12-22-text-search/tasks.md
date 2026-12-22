# Tasks

検証はリポジトリのルートで `pnpm run check`。1 つのファイルだけなら `pnpm --filter @nomie/test exec vitest run <ファイル>`。

## 0. 前提を確かめる

- [x] 0.1 tsutil の change `full-text-index` を実装し、tsutil の `check:all` を通す (この change はそれに依る)
- [x] 0.2 作り直しの速さを測る: message の operation 1000 件 (edit を含む) のワークスペースを、message の形式を変えて開き直す時間を、全文索引を足す前と後で (node:sqlite と、client-web の browser-check の OPFS)。
      design の「ユーザーが判断する点」の 3 の数を直す

## 1. 実装

- [x] 1.1 提供者 `text` (Decision 1) と `builtinIndexDefs` への登録、形式の固定ファイル
- [x] 1.2 実行器の `contains` (Decision 2)。`checkQueries` が `string` でない列の `contains` を拒むことをテストで確かめる
- [x] 1.3 nomie の `dropTables` を tsutil の `dropTable` に替える (Decision 4)。確かめ: 記録にあって今の定義に無い、全文索引を持つ表を作り直しで捨てた後に、仮想表が残らない。
      `db-format.spec.ts` の表の名前の検査に、全文索引の仮想表と影の表の名前を加える。`openStatementGatedConnection` で `recursive_triggers` を有効にする
- [x] 1.4 表示する版の規則を `fetchShownVersions` に移し、`toViews` が使う (Decision 3)。message の consume が `text` に書く。形式の固定ファイルと収束のテストを直す
- [x] 1.5 `toSearchTree` の語 (Decision 5) と、timeline の警告 (Decision 6。`countQueryWords` と閾値を、短い語を数える形に替える)
- [x] 1.6 遅い要素を区切って集める実行 (Decision 7)。`search` の `AbortSignal`、watch の打ち切り、境の `cancelSearch`。
      確かめ: 遅い検索の途中に投稿の operator が区切り 1 つ分の待ちで終わる、区切りの間の変化で集め直す、打ち切った検索は集めるのをやめる

## 2. 確かめ

- [x] 2.1 spec のシナリオのテスト (builtin-text・search-executor・builtin-message・query-language・message-timeline)
- [x] 2.2 作り直しのテスト: 本文の索引を持たない形式で作ったワークスペースを開き直すと、既存の message が語で引ける
- [x] 2.3 語の検索のテストを sqlite-wasm (tsutil の `openSqliteWasmInThisThread`) でも走らせる
- [x] 2.4 `search-bench.ts` に語を足し、node:sqlite と sqlite-wasm で数と計画を取り、backlog [5] に書く
- [x] 2.5 browser-check に語の検索の場面を足す

## 3. 仕上げ

- [ ] 3.1 変異テスト (`node test/src/script/mutate.ts --since <着手前のコミット>`)
- [x] 3.2 `document/architecture.md` (検索の実行器・本文の索引) と `document/backlog.md` の [5]、`CLAUDE.md` の構成を直す
- [x] 3.3 `pnpm run check` と、変えたファイルの `prettier --check` を通す
