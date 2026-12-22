# Tasks

検証はリポジトリのルートで `pnpm run check`。1 つのファイルだけなら `pnpm --filter @nomie/test exec vitest run <ファイル>`。

## 0. 前提を確かめる

- [x] 0.1 200 個の条件の最も広い形と最も深い形の SQL (`buildSearchSql`) が、node:sqlite と sqlite-wasm の両方で通ることを確かめる。
      通らなければ、上限を下げて design の Decision 5 を直してから進む。
      結果 (2026-12-22、葉はどれも `hasTag`): 広い形は 900 個、かつ・またはを交互に入れ子にした形は 700 個まで両方のエンジンで通り、深い形の 900 個は両方で `Recursion limit` で失敗した

## 1. 実装

- [x] 1.1 `client-core/src/query-language.ts` に `parseQuery`・`formatQuery`・`toSearchTree` を置く (Decision 1〜5)。
      確かめ: `test/src/client-core/query-language.spec.ts` に spec のシナリオをすべて足し、エラーの理由ごとに 1 件以上のテストを置く
- [x] 1.2 往復のテスト: 種を固定した乱数の条件 (記号・全角・空白・`or`・`and`・`not`・`\`・`＂`・`“`・`#` を含む値と入れ子) で `parseQuery(formatQuery(q))` が `q` に等しい。URL の query を通した値でも比べる
- [x] 1.3 今の URL の `q` (`client-web/src/ui/chat/ui.ts` の `messagesQuery`) が `@type:messages` の条件として読めることをテストで固定する

## 2. 仕上げ

- [x] 2.1 `node test/src/script/mutate.ts --since <着手前のコミット>` を分けて走らせ、生き残りにテストを足すか理由を書く。
      結果 (2026-12-22): 182 件。`query-language.ts` を使うのは `query-language.spec.ts` だけなので、その spec だけを走らせた。残った 4 件は結果の変わらないもの:
      終わりの位置の比較の `<=` を `<` にする 1 件 (終わりでは空の文字列を見て、続く分岐が同じ所に落ちる)、解析の外の例外を投げ直す 2 件 (届かない防御)、
      `@名前` 以外を表で引くか確かめる 1 件 (語は表に無い)
- [x] 2.2 `document/architecture.md` に検索の文字列の節を足し (判断・理由・考え直す条件・守る仕組み)、`document/backlog.md` の [5] と `CLAUDE.md` の構成を直す。
      backlog の「本文の検索」に、語を使えるようにする前に決めること (囲まずに書ける文字、先頭の `ー`、記号だけの語 `|`・`&`、かぎ括弧、語の途中の `#`、語の数の上限) を書く
- [x] 2.3 `pnpm run check` と、変えたファイルの `prettier --check` を通す
