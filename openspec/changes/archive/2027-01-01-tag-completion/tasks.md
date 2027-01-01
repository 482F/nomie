# Tasks

検証はリポジトリのルートで `pnpm run check`。vueutil は `pnpm run check` と `pnpm run test:browser`。

## 1. client-core

- [x] 1.1 tag の core の `suggestTags` (Decision 1) とテスト。1 万個のタグ・10 万の組で 1 回の時間を測る (node:sqlite)
- [x] 1.2 `query-language.ts` の `findTagTokenAt`・`completeTagToken` (Decision 3) とテスト

## 2. vueutil

- [x] 2.1 `UiComboBox` (Decision 2)、story、ブラウザのテスト、VRT の画像

## 3. client-web

- [x] 3.1 `useTagSuggestions` とテスト
- [x] 3.2 投稿欄・note・検索欄に補完を入れ、DOM のテスト
- [x] 3.3 browser-check に補完の場面を足す

## 4. 仕上げ

- [x] 4.1 `document/backlog.md` と `document/architecture.md` を直す
- [x] 4.2 変異テスト (`pnpm run mutate --since <着手前のコミット>`。関係するテストだけ)
- [x] 4.3 `pnpm run check`、変えたファイルの `prettier --check`、browser-check
