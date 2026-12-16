# Tasks

検証のコマンドは、リポジトリのルートで実行する。テストは `pnpm --filter @nomie/test exec vitest run <ファイル>`、全体は `pnpm run check`。
tsutil の change `table-indexes` (`setIndexes`、`columnValueToSql`) を先に入れる。

## 1. 形と索引を測ってから決める

- [x] 1.1 `client-core/src/search.ts` に、木を 1 つの SQL と値の配列にする関数 (Decision 2。形を決めるのはこの関数だけ) を置き、
      `test/src/script/search-bench.ts` を、この関数で組んだ SQL を測る形に変える (候補の手書きの SQL は、比べるために残すものだけにする)。
      design の索引で、node:sqlite と sqlite-wasm の両方で `--plans` を付けて回し、design の表の数と計画を確かめる。
      合わなければ、索引を変える前に止めて報告する
- [x] 1.2 searchable の表の定義に (`createdAt`, `id`, `source`) と (`type`, `createdAt`, `id`, `source`) の索引を足し、`createdAt` を `notNull` にする。
      `client-core/src/plugin/builtin/tag/table.ts` の `tagRecords` に (`tagId`, `recordId`) の索引を足す (Decision 6)。
      `UPDATE_FORMAT=1` で `format.json` を書き直し、差分が索引の文と `NOT NULL` だけであることを確かめる。
      確かめ: format-lock のテストが通る。既存のワークスペースを開くと作り直すことを、db-format のテストの形で確かめる (今のテストで足りれば足さない)

## 2. 実行器

- [x] 2.1 `client-core/src/plugin/type.ts` の Queries から `joins` を除き、`Column` を tsutil の `ColumnDef` にし、配列の要素が和であることをコメントに書く (Decision 3、5)
- [x] 2.2 `client-core/src/search.ts` に、条件の木の型 (Decision 1)、葉を Queries に解決する関数 (自身の持つ関数の名前だけを引き、解決できない葉を集める。Decision 4、5)、
      Queries の列を検査する関数 (Decision 5) を置く
- [x] 2.3 `client-core/src/plugin-runtime.ts` の `query(queryString)` を `search(tree, page)` に置き換え、葉の解決と SQL の実行を 1 つの `exclusive` の中で行う (Decision 7)。
      読める範囲は `plugin-manager` が query に渡すものと同じ求め方を使う (求め方を 2 か所に書かない)
- [x] 2.4 searchable の `query` に `type(typeName)` を足す

## 3. テスト

- [x] 3.1 `test/src/client-core/search.spec.ts` に、spec の scenario (組み合わせ・or・別の source の同じ ID・空の木・一致の無い葉・外したタグ・続きを読む・同じ作成時刻・解決できない葉・
      関数でない名前・列の検査・関数の投げる例外・葉の関数の間に適用が挟まらない) のテストを足す。tag の `hasTag` を実際に引いて確かめる (真偽値の変換を含む)
- [x] 3.2 searchable の `type` の条件の形のテストを足す
- [x] 3.3 `node test/src/script/mutate.ts --since <この change の前のコミット>` を走らせ、残った変異にテストを足すか、残す理由を書く
      結果 (2026-12-16、`--since 07faba3`。search.ts はテストを足してから `client-core/src/search.ts` の全体で走らせ直した):
      plugin-manager 6 件・表の定義 2 件は生き残り無し。Queries の中の and / or、in / not in と空の集合、in の値が配列でないこと、NUL を含む列の名前のテストが無かったので、
      `search.spec.ts` に 5 件足した。空の集合の `in` を特別に扱う分岐は、SQLite が `x IN ()` を同じ意味で受け付けるので消した。残した生き残りは結果の変わらないもの:
      plugin-runtime の `return await` を `return` にする 2 件、葉を引く口の `||` を `&&` にする 1 件 (持ち主と読める範囲は同じ読み込みで決まり、片方だけ無いことは起きない)、
      search.ts の条件の無い木で WHERE を省く分岐 (省かなくても `WHERE (1)` で同じ結果)、読める表が無いときのエラーの文言、結果の行の型の確かめ (自分の SELECT の NOT NULL の文字列の列で、外れない)

## 4. 文書

- [x] 4.1 `document/backlog.md` の [5] から、実行器を済んだ項目にし、query の言語・本文の索引・結果の取り直しを残る項目として書き直す。
      索引が効くことを守る仕組みは無いので、形や索引を変えるときに `search-bench.ts` を両方のエンジンで回す手順を書く
- [x] 4.2 `document/architecture.md` の検索の節を、実行器の形 (条件の木、外側の表の条件式と集合、解決できない葉) に合わせ、横断検索の k-way merge の鍵を (createdAt, id, source) にする
- [x] 4.3 `pnpm run check` を通し、変えたファイルに `prettier --check` を通す
