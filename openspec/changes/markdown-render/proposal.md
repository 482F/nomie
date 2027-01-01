## Why

投稿の本文は文字のまま出している (timeline と 1 件の画面。改行だけを保つ)。見出し・箇条書き・リンク・コードを書いても、記号のまま見える。
ユーザーの依頼 (2027-01-01): 本文を Markdown として描く。本文は、同期した ally の端末が書いたものも描くので、本文の中の HTML やスクリプトで、画面に要素や処理を差し込めないようにする。

## What Changes

- 本文の描き方を 1 つ決める (新しい capability `message-body`): CommonMark と GFM の表・打ち消し線。1 つの改行も改行として描く。
  本文の中の HTML は文字のまま出す。リンクは `http:`・`https:`・`mailto:` だけで、新しいタブで開く。画像は読み込まず、画像の URL へのリンクにする
- timeline の各件と、1 件の画面の閲覧の本文を、その描き方で描く。1 件の画面の編集の欄と、競合をまとめるときに横に出す本文は、文字のまま
- 描く部品は vueutil (`@my/vue`) の `UiMarkdown` に置く (nomie の概念を持たない画面の部品は vueutil、の決まり)。解析に markdown-it を使う (vueutil の依存)

## Capabilities

### New Capabilities

- `message-body`: message の本文の描き方 (Markdown の書き方、HTML・リンク・画像の扱い)

### Modified Capabilities

- `message-timeline`: 各件の本文を `message-body` の描き方で描く
- `message-note`: 閲覧の本文を `message-body` の描き方で描く (「Markdown として描かず」を外す)。編集と競合のまとめは文字のまま

## Impact

- client-web: `src/ui/chat/TimelineItem.vue`、`src/ui/note/NoteView.vue`
- vueutil: `src/components/markdown/` (`UiMarkdown.vue`、`render-markdown.ts`、story・テスト・VRT)、依存に markdown-it
- 保存した本文・operation・検索は変えない (表示だけ)。検索は今までどおり書いたままの本文 (記号やリンクの URL を含む) で引く
