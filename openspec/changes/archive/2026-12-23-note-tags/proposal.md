# Proposal

## Why

投稿した後の message にタグを付け外しする画面が無い (backlog の「次に作る順」の 5 の残り「投稿の後のタグの付け外し (core に口が要る)」)。
タグは投稿欄でしか付けられず、付け忘れたタグを足すことも、付けたタグを外すこともできない。タグで探す検索 (`#a`) を使うほど、付け直せないことが目立つ。

## What Changes

- tag に、公開面の operator を順に呼んで名前でタグを付ける関数 `addTagByName(tag, tagInput, recordId)` を足す (手元に無い名前のタグは作り、最初の表示名を出してから付ける。
  投稿の `attachTagByName` の、公開面から呼ぶ版)。operation の type は増えない
- note の画面で、付いているタグに外すボタン (×) を添え、押すとすぐ外す (tag の `detach`)。タグの入力欄で Enter を押すと、そのタグをすぐ付ける。
  どちらも保存のボタンを待たない (本文の編集とは別に、1 回の操作が 1 つの operator)。ログインしていない間と、削除済みの message では、付け外しの操作を出さない

## Capabilities

### New Capabilities

(なし)

### Modified Capabilities

- `builtin-tag`: 公開面から名前でタグを付ける関数
- `message-note`: 1 件の画面でのタグの付け外し

## Impact

- `client-core/src/plugin/builtin/tag/attach-by-name.ts` (`addTagByName`)
- `client-web/src/ui/note/` (タグの付け外し)、`client-web/src/ui/chat/TagChip.vue` (外すボタンを添えられるように)
- 形式 (operation の type とスキーマ・表) は変わらない。作り直しは起きない
