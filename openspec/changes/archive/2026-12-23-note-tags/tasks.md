# Tasks

検証はリポジトリのルートで `pnpm run check`。

## 1. 実装

- [x] 1.1 tag の `addTagByName` (Decision 1) とテスト
- [x] 1.2 `TagChip` に外すボタンを添える引数を足す
- [x] 1.3 note の画面のタグの付け外し (Decision 2) と DOM のテスト
- [x] 1.4 browser-check の note の場面に付け外しを足す

## 2. 仕上げ

- [x] 2.1 `document/backlog.md` (次に作る順の 5 の残り) と `document/architecture.md` を直す
- [x] 2.2 変異テスト (`node test/src/script/mutate.ts --since <着手前のコミット>`)
- [x] 2.3 `pnpm run check` と、変えたファイルの `prettier --check`
