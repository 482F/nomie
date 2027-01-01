# Tasks

## 1. 短い語の索引

- [x] 1.1 tsutil の change `full-text-short-values` を実装する (別のリポジトリ)
- [x] 1.2 `planContains` を 1 か所に置き (Decision 3)、準備で短い値の出現を合計の上限まで数える (Decision 4)。試験: 語彙で引く・出現の多い値は区切る・合計の上限・末尾と短い本文・既存の「全文索引のある列とない列」。`SQL_RUST=1` でも走らせる
- [x] 1.3 text の形式の固定ファイルを更新する。既存の DB が開くと作り直されることを db-format の試験で確かめる
- [x] 1.4 search-bench で 1〜2 文字の語を node:sqlite と sqlite-wasm で測り、backlog に書く

## 2. 除外

- [x] 2.1 `query-language.ts` に除外の字句と `{ not }` を足す (Decision 1)。試験: 書き方の例・エラー・往復・上限の深さ
- [x] 2.2 実行器の木の not (Decision 2)。試験: タグ・語・and/or の中・解決できない葉・NULL の副問い合わせ

## 3. 強調

- [x] 3.1 `highlightWords` と `findHighlightRanges` (Decision 5)。試験: 全角半角・カナ・濁点のかたまり・空白の連なり・重なり・絵文字
- [x] 3.2 vueutil の `UiHighlightedText` (story・テスト・VRT)
- [x] 3.3 timeline の件で強調する (Decision 6)。DOM の試験

## 4. 検証と記録

- [x] 4.1 `pnpm run check`、browser-check (検索の場面)、変異テスト (関係するテスト)
- [ ] 4.3 moto g24 での作り直しと短い語の検索の計測をユーザーに提案する (行うのはユーザーの返事の後)
- [x] 4.2 architecture.md (検索の文字列・検索の実行器・本文の索引) と backlog の [5] を更新する
