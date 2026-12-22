# Tasks

検証はリポジトリのルートで `pnpm run check`。1 つのファイルだけなら `pnpm --filter @nomie/test exec vitest run <ファイル>`。

## 1. 実装

- [x] 1.1 `client-core/src/query-language.ts` に `'` の囲み、囲まない語の読み方 (Decision 2)、`countQueryWords`・`queryWordWarningThreshold` を足す。
      確かめ: `test/src/client-core/query-language.spec.ts` に spec のシナリオを足し、乱数の往復の文字に `'`・`＇`・`ー`・`ｰ`・`「」『` を足す
- [x] 1.2 `client-web/src/ui/chat/query-label.ts` の文言を `'` と新しい書き方に合わせる (`timeline.dom.spec.ts` の期待値も)

## 2. 仕上げ

- [x] 2.1 `document/architecture.md` の「検索の文字列」と `document/backlog.md` の [5] を直す
- [x] 2.2 `pnpm run check` と、変えたファイルの `prettier --check` を通す
