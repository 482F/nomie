# Proposal

## Why

タグは名前を全部打たないと付けられず、検索欄の `#` も同じ。手元にどんなタグがあるかを覚えていないと、綴りの違う別のタグ (`todo` と `to-do`) ができてしまい、タグで探しても漏れる
(backlog の「検索を画面から使うこと」の残り「入力の補完 (`#` の後のタグ)」と、「タグ」の「投稿欄のタグの補完 (手元のタグを名前と表示名で探す)」)。

## What Changes

- tag の core に、入力に合う手元のタグを候補として返す `suggestTags(input, excludedNames, limit)` を足す。
  名前か表示名の前方一致を先、部分一致を後にし、それぞれ付いている record の多い順に並べる。大文字・小文字、全角・半角、ひらがな・カタカナはそろえて比べる。
  入力が空 (`#` だけ) なら、よく使うタグを返す。operation の type・スキーマ・表は変えない
- vueutil に、候補の一覧を持つ 1 行の入力欄 `UiComboBox` を足す (ARIA の combobox。↑↓ で選び、Enter か押して確定、Esc で閉じる。変換中の鍵は扱わない)
- 投稿欄のタグの入力欄、note の画面のタグの入力欄、timeline の検索欄を `UiComboBox` にし、タグの候補を出す
  - 投稿欄と note の画面: 入力欄に打つと候補が出て、選ぶとそのタグを確定する (投稿欄は並びに足し、note は付ける)。並んでいるタグ・付いているタグは候補に出さない
  - 検索欄: 打っている位置 (caret) の語が `#` で始まるときに候補が出て、選ぶとその語を `#名前` と空白に置き換える (検索はまだしない。Enter で検索する)
- client-core の `query-language.ts` に、検索の文字列の caret の位置の `#` の語を見つけ、置き換える関数を足す (字句の分け方と同じ定義で読む)

## Capabilities

### New Capabilities

(なし)

### Modified Capabilities

- `builtin-tag`: タグの候補
- `message-timeline`: 投稿欄のタグと検索欄の補完
- `message-note`: タグの入力欄の補完

## Impact

- `client-core/src/plugin/builtin/tag/index.ts` (core の `suggestTags`)、`client-core/src/query-language.ts` (`findTagTokenAt`・`completeTagToken`)
- vueutil `src/components/combo-box/` (新規。story・ブラウザのテスト・VRT の画像)
- `client-web/src/ui/chat/` (PostForm・SearchBox・TimelineView と候補の composable)、`client-web/src/ui/note/NoteView.vue`
- 形式 (operation の type とスキーマ・表) は変わらない。作り直しは起きない
