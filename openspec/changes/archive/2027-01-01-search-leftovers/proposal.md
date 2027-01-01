# Proposal

## Why

本文の検索 (change `text-search`) で残した 3 つを仕上げる (backlog の [5])。

- 除外: 検索の文字列は先頭の `-` を後のために空けてあり (`#a -#b` はエラー)、実行器の木に否定が無い
- 強調: timeline の結果の本文で、語の一致した箇所が分からない
- 短い語: 3 文字に満たない語は全文索引で引けず、全件を 2000 行ずつ区切って読む (10 万件で 1 語 30〜60 ms。投稿は止めないが、検索そのものが遅い)

## What Changes

- 検索の文字列: 条件 (タグ・`@名前:値`・語・囲んだ語・括弧) の直前の `-` (と、それに見える文字・全角の `－`) を除外にする。`-#a` は、`#a` に一致しないレコード
- 実行器の木に否定 (`{ not: 木 }`) を足す。否定は、検索の対象のレコードのうち子に一致しないもの
- 1〜2 文字の語を、全文索引の語彙の表 (tsutil の change `full-text-short-values`) から引く。1 回の検索で語彙から読む出現を合わせて 5000 までにし、超える分の語は今までどおり区切って読む
- timeline の message の本文で、検索の語 (除外の中の語を除く) の一致した箇所を強調する。一致した箇所を求める関数は client-core に、強調して描く部品は vueutil に置く

## Capabilities

### New Capabilities

なし

### Modified Capabilities

- `query-language`: 除外の書き方、否定の条件、強調する語の一覧
- `search-executor`: 木の否定、短い値の部分一致を語彙の表で引くこと
- `builtin-text`: 一致した箇所を求める関数
- `message-timeline`: 本文の強調

## Impact

- コード: `client-core/src/query-language.ts`・`search.ts`・`text-highlight.ts` (新)、`client-web/src/ui/chat/`、vueutil の `components/highlighted-text/` (新)
- tsutil: change `full-text-short-values` (全文索引の形が変わる)
- 保存したデータ: 提供者 `text` の表の定義 (全文索引の DDL) が変わるので、既存のワークスペースは開いたときに `text` と、`text` を宣言したプラグイン (message、ユーザプラグインの music) を 1 回作り直す (「テーブルは作り直す」。移行は書かない)
- URL に残る文字列: `-` で始まる条件が通るようになる (今までエラー)。エラーだった文字列の意味を足すだけで、通っていた文字列の意味は変わらない
